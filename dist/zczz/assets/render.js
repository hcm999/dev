/* 图谱渲染：力导向布局 + Canvas 绘制 + 交互 */
(function (global) {
  'use strict';
  var FT = global.FT = global.FT || {};
  var U = FT.util;

  var COLORS = {
    root: '#f5a524',
    fanout: '#ff8a4c',
    fanin: '#4dabf7',
    transit: '#b197fc',
    normal: '#7a869c',
    token: '#4dabf7',
    native: '#f5a524',
    text: '#e8edf6',
    muted: '#8b95a7'
  };

  function Renderer(canvas, handlers) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.handlers = handlers || {};
    this.g = null;
    this.dpr = Math.min(global.devicePixelRatio || 1, 2);
    this.view = { x: 0, y: 0, k: 1 };
    this.sim = { alpha: 0, ticks: 0 };
    this.highlight = { nodes: null, edges: null, cluster: null };
    this.selectedKey = null;
    this.hoverKey = null;
    this.path = null;
    this.drag = null;
    this.pointer = { x: 0, y: 0 };
    this.dirty = true;
    this._bind();
    this._resize();
    this._loop();
  }

  Renderer.prototype._bind = function () {
    var self = this;
    var canvas = this.canvas;
    var wrap = canvas.parentElement;

    if (global.ResizeObserver) {
      new ResizeObserver(function () { self._resize(); }).observe(wrap);
    } else {
      global.addEventListener('resize', function () { self._resize(); });
    }

    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      self.userMoved = true;
      var rect = canvas.getBoundingClientRect();
      var mx = e.clientX - rect.left, my = e.clientY - rect.top;
      var factor = Math.exp(-e.deltaY * 0.0015);
      self._zoomAt(mx, my, factor);
    }, { passive: false });

    canvas.addEventListener('pointerdown', function (e) {
      canvas.setPointerCapture(e.pointerId);
      var p = self._toWorld(e);
      var node = self._hit(p.x, p.y);
      self.pointerDownAt = { x: e.clientX, y: e.clientY, moved: false };
      if (node) {
        self.drag = { type: 'node', node: node };
        node.pinned = true;
        self.sim.alpha = Math.max(self.sim.alpha, 0.35);
      } else {
        self.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: self.view.x, vy: self.view.y };
        canvas.classList.add('dragging');
      }
      self.selectedKey = node ? node.key : self.selectedKey;
      self.dirty = true;
    });

    canvas.addEventListener('pointermove', function (e) {
      var rect = canvas.getBoundingClientRect();
      self.pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (self.drag) {
        if (self.pointerDownAt) {
          var dist = Math.hypot(e.clientX - self.pointerDownAt.x, e.clientY - self.pointerDownAt.y);
          if (dist > 4) self.pointerDownAt.moved = true;
        }
        if (self.drag.type === 'pan') {
          self.userMoved = true;
          self.view.x = self.drag.vx + (e.clientX - self.drag.sx);
          self.view.y = self.drag.vy + (e.clientY - self.drag.sy);
        } else if (self.drag.type === 'node') {
          var p = self._toWorld(e);
          self.drag.node.x = p.x; self.drag.node.y = p.y;
          self.drag.node.vx = 0; self.drag.node.vy = 0;
          self.sim.alpha = Math.max(self.sim.alpha, 0.25);
        }
        self.dirty = true;
        return;
      }
      var node = self._hitWorld(e);
      var hoverKey = node ? node.key : null;
      if (hoverKey !== self.hoverKey) {
        self.hoverKey = hoverKey;
        self.dirty = true;
        if (self.handlers.onHover) self.handlers.onHover(node, self.pointer);
      } else if (node && self.handlers.onHoverMove) {
        self.handlers.onHoverMove(node, self.pointer);
      }
      canvas.style.cursor = node ? 'pointer' : 'grab';
    });

    canvas.addEventListener('pointerup', function (e) {
      var wasDrag = self.pointerDownAt && self.pointerDownAt.moved;
      if (self.drag) {
        if (self.drag.type === 'node') self.drag.node.pinned = false;
        if (self.drag.type === 'pan') canvas.classList.remove('dragging');
      }
      var node = self._hitWorld(e);
      self.drag = null;
      self.pointerDownAt = null;
      if (!wasDrag) {
        self.selectedKey = node ? node.key : null;
        self.dirty = true;
        if (self.handlers.onSelect) self.handlers.onSelect(node);
      }
      canvas.style.cursor = node ? 'pointer' : 'grab';
    });

    canvas.addEventListener('pointerleave', function () {
      if (self.hoverKey) {
        self.hoverKey = null;
        self.dirty = true;
        if (self.handlers.onHover) self.handlers.onHover(null, null);
      }
    });

    canvas.addEventListener('dblclick', function (e) {
      var node = self._hitWorld(e);
      if (node && self.handlers.onExpand) self.handlers.onExpand(node);
    });
  };

  Renderer.prototype._resize = function () {
    var wrap = this.canvas.parentElement;
    var w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.width = w; this.height = h;
    this.dirty = true;
  };

  Renderer.prototype._toWorld = function (e) {
    var rect = this.canvas.getBoundingClientRect();
    return this._screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
  };

  Renderer.prototype._screenToWorld = function (sx, sy) {
    return {
      x: (sx - this.width / 2 - this.view.x) / this.view.k,
      y: (sy - this.height / 2 - this.view.y) / this.view.k
    };
  };

  Renderer.prototype._hitWorld = function (e) {
    var p = this._toWorld(e);
    return this._hit(p.x, p.y);
  };

  Renderer.prototype._hit = function (x, y) {
    if (!this.g) return null;
    var list = this.g.nodeList;
    var best = null, bestD = Infinity;
    for (var i = list.length - 1; i >= 0; i--) {
      var n = list[i];
      var d = Math.hypot(n.x - x, n.y - y);
      if (d <= n.r + 7 / this.view.k && d < bestD) { bestD = d; best = n; }
    }
    return best;
  };

  Renderer.prototype.setGraph = function (g, opts) {
    var isNew = !this.g || this.g !== g;
    this.g = g;
    this.selectedKey = null;
    this.hoverKey = null;
    this.path = null;
    this.highlight = { nodes: null, edges: null, cluster: null };
    if (isNew) this._layout(g);
    else this._prepare(g);
    this.sim.alpha = 1;
    this.sim.ticks = 0;
    this.autoFit = !(opts && opts.keepView);
    this.userMoved = false;
    this.dirty = true;
    if (!(opts && opts.keepView)) this.fit();
  };

  Renderer.prototype.relayout = function () {
    if (!this.g) return;
    this._layout(this.g, false);
    this.sim.alpha = 1; this.sim.ticks = 0;
    this.fit();
  };

  Renderer.prototype._layout = function (g) {
    var byDepth = Object.create(null);
    g.nodeList.forEach(function (n) { (byDepth[n.depth] = byDepth[n.depth] || []).push(n); });
    var depths = Object.keys(byDepth).map(Number).sort(function (a, b) { return a - b; });
    var center = (depths[depths.length - 1] || 0) / 2;
    depths.forEach(function (d) {
      var list = byDepth[d];
      list.forEach(function (n, i) {
        var angle = (i / Math.max(1, list.length)) * Math.PI * 2 + d * 0.7;
        var spread = list.length > 1 ? 120 + list.length * 12 : 0;
        n.x = (d - center) * 290 + (list.length > 1 ? Math.cos(angle) * 40 : 0);
        n.y = Math.sin(angle) * spread + (Math.random() - 0.5) * 20;
        n.vx = 0; n.vy = 0;
      });
    });
    g.nodeList.forEach(function (n) {
      var vol = Math.max(n.outVal, n.inVal);
      n.weight = vol;
    });
    this._prepare(g, center);
  };

  // 计算半径与层级目标位置（不覆盖已有坐标）
  Renderer.prototype._prepare = function (g, center) {
    if (center == null) {
      var maxD = 0;
      g.nodeList.forEach(function (n) { maxD = Math.max(maxD, n.depth); });
      center = maxD / 2;
    }
    var maxVol = Math.max.apply(null, g.nodeList.map(function (n) {
      return Math.log10(1 + Math.max(n.outVal, n.inVal, 0.0001));
    }).concat([1]));
    g.nodeList.forEach(function (n) {
      var norm = Math.log10(1 + Math.max(n.outVal, n.inVal)) / maxVol;
      n.r = n.root ? 17 : 6.5 + 9 * Math.sqrt(Math.max(0, norm));
      n.targetX = (n.depth - center) * 290;
    });
  };

  Renderer.prototype.fit = function () {
    if (!this.g || !this.g.nodeList.length || !this.width) return;
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    this.g.nodeList.forEach(function (n) {
      minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
    });
    var pad = 70;
    var w = Math.max(maxX - minX, 1), h = Math.max(maxY - minY, 1);
    var k = Math.min((this.width - pad * 2) / w, (this.height - pad * 2) / h);
    k = Math.max(0.2, Math.min(1.4, k));
    this.view.k = k;
    this.view.x = -((minX + maxX) / 2) * k;
    this.view.y = -((minY + maxY) / 2) * k;
    this.dirty = true;
  };

  Renderer.prototype._zoomAt = function (sx, sy, factor) {
    var before = this._screenToWorld(sx, sy);
    this.view.k = Math.max(0.12, Math.min(3.2, this.view.k * factor));
    var after = this._screenToWorld(sx, sy);
    this.view.x += (after.x - before.x) * this.view.k;
    this.view.y += (after.y - before.y) * this.view.k;
    this.dirty = true;
  };

  Renderer.prototype.zoomBy = function (factor) {
    this.userMoved = true;
    this._zoomAt(this.width / 2, this.height / 2, factor);
  };

  Renderer.prototype.select = function (key) {
    this.selectedKey = key || null;
    this.dirty = true;
  };

  Renderer.prototype.setHighlight = function (h) {
    this.highlight = h || { nodes: null, edges: null, cluster: null };
    this.dirty = true;
  };

  Renderer.prototype.setPath = function (path) {
    this.path = path || null;
    this.dirty = true;
  };

  Renderer.prototype.centerOn = function (key) {
    var n = this.g && this.g.nodes[key];
    if (!n) return;
    this.view.x = -n.x * this.view.k;
    this.view.y = -n.y * this.view.k;
    this.dirty = true;
  };

  Renderer.prototype.screenshot = function () {
    return this.canvas.toDataURL('image/png');
  };

  /* ---------- 物理模拟 ---------- */
  Renderer.prototype._tick = function () {
    var g = this.g;
    if (!g) return;
    var nodes = g.nodeList;
    if (!nodes.length) return;
    var alpha = this.sim.alpha;
    if (alpha <= 0.004) return;

    var i, j, a, b, dx, dy, d2, d, f;

    for (i = 0; i < nodes.length; i++) {
      a = nodes[i];
      for (j = i + 1; j < nodes.length; j++) {
        b = nodes[j];
        dx = b.x - a.x; dy = b.y - a.y;
        d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        if (d2 > 360000) continue;
        d = Math.sqrt(d2);
        f = (2000 / d2) * alpha;
        var fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx -= fx; a.vy -= fy;
        b.vx += fx; b.vy += fy;
      }
    }

    var edges = g.edgeList;
    for (i = 0; i < edges.length; i++) {
      var e = edges[i];
      a = g.nodes[e.fromKey]; b = g.nodes[e.toKey];
      if (!a || !b) continue;
      dx = b.x - a.x; dy = b.y - a.y;
      d = Math.sqrt(dx * dx + dy * dy) || 1;
      var target = 130 + (a.r + b.r) * 1.2;
      f = (d - target) * 0.012 * alpha;
      var ux = dx / d, uy = dy / d;
      a.vx += ux * f; a.vy += uy * f;
      b.vx -= ux * f; b.vy -= uy * f;
    }

    for (i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.pinned) { n.vx = 0; n.vy = 0; continue; }
      n.vx += (n.targetX - n.x) * 0.022 * alpha;
      n.vy += -n.y * 0.005 * alpha;
      n.vx *= 0.82; n.vy *= 0.82;
      var sp = Math.hypot(n.vx, n.vy);
      if (sp > 14) { n.vx = n.vx / sp * 14; n.vy = n.vy / sp * 14; }
      n.x += n.vx; n.y += n.vy;
    }

    this.sim.ticks++;
    this.sim.alpha = alpha * (this.sim.ticks > 420 ? 0.9 : 0.985);
    if (this.sim.alpha < 0.02) {
      this.sim.alpha = 0;
      // 布局稳定后自动适配视图，避免节点跑出画面
      if (this.autoFit && !this.userMoved) {
        this.autoFit = false;
        this.fit();
      }
    }
    this.dirty = true;
  };

  /* ---------- 绘制 ---------- */
  Renderer.prototype._loop = function () {
    var self = this;
    function frame() {
      if (self.sim.alpha > 0) self._tick();
      if (self.dirty) { self._draw(); self.dirty = false; }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  };

  Renderer.prototype._nodeColor = function (n) {
    if (n.badges.reflow) return COLORS.transit;
    if (n.badges.fanout) return COLORS.fanout;
    if (n.badges.fanin) return COLORS.fanin;
    return COLORS.normal;
  };

  Renderer.prototype._isDimmed = function (n) {
    if (this.highlight.cluster != null) {
      if (n.cluster !== this.highlight.cluster) return true;
    }
    if (this.highlight.nodes) {
      if (!this.highlight.nodes.has(n.key)) return true;
    }
    if (this.selectedKey) {
      var sel = this.g.nodes[this.selectedKey];
      if (sel && sel.key !== n.key) {
        var nb = this.g.analysis && this.g.analysis.neighbors[sel.key];
        if (!nb || !nb[n.key]) return true;
      }
    }
    return false;
  };

  Renderer.prototype._draw = function () {
    var ctx = this.ctx, g = this.g;
    var W = this.width, H = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0d1219';
    ctx.fillRect(0, 0, W, H);

    if (!g || !g.nodeList.length) return;

    // 网格
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.022)';
    ctx.lineWidth = 1;
    var step = 64 * this.view.k;
    if (step > 18) {
      var ox = (this.view.x + W / 2) % step;
      var oy = (this.view.y + H / 2) % step;
      for (var x = ox; x < W; x += step) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }
      for (var y = oy; y < H; y += step) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }
    }
    ctx.restore();

    ctx.save();
    ctx.translate(W / 2 + this.view.x, H / 2 + this.view.y);
    ctx.scale(this.view.k, this.view.k);

    var self = this;
    var hl = this.highlight;
    var pathEdgeKeys = Object.create(null);
    var pathNodeKeys = Object.create(null);
    if (this.path) {
      this.path.edges.forEach(function (e) { pathEdgeKeys[e.key] = 1; });
      this.path.nodes.forEach(function (n) { pathNodeKeys[n.key] = 1; });
    }

    // 边
    g.edgeList.forEach(function (e) {
      var a = g.nodes[e.fromKey], b = g.nodes[e.toKey];
      if (!a || !b) return;
      var dim = (hl.nodes && !hl.nodes.has(a.key) && !hl.nodes.has(b.key)) ||
        (hl.cluster != null && (a.cluster !== hl.cluster && b.cluster !== hl.cluster));
      var active = pathEdgeKeys[e.key] || (hl.edges && hl.edges.has(e.key));
      var alpha = 1;
      if (dim) alpha = 0.12;
      else if (active) alpha = 1;
      else if (self.selectedKey) alpha = 0.5;
      var width = (0.7 + Math.min(2.6, Math.log10(1 + e.value) * 0.75)) / Math.max(0.65, Math.sqrt(self.view.k));
      if (active) width = Math.max(width, 2.4);

      var color = e.native ? '245,165,36' : '77,171,247';
      ctx.strokeStyle = 'rgba(' + color + ',' + (active ? 0.95 : 0.35 * alpha) + ')';
      ctx.lineWidth = width;

      var dx = b.x - a.x, dy = b.y - a.y;
      var len = Math.hypot(dx, dy) || 1;
      var ux = dx / len, uy = dy / len;
      var sx = a.x + ux * (a.r + 3), sy = a.y + uy * (a.r + 3);
      var ex = b.x - ux * (b.r + 8), ey = b.y - uy * (b.r + 8);
      if (len < a.r + b.r + 14) { ex = b.x - ux * b.r; ey = b.y - uy * b.r; }

      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // 箭头
      if (len > 30) {
        var ah = 6 + Math.min(4, width * 1.4);
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - ux * ah - uy * ah * 0.55, ey - uy * ah + ux * ah * 0.55);
        ctx.lineTo(ex - ux * ah + uy * ah * 0.55, ey - uy * ah - ux * ah * 0.55);
        ctx.closePath();
        ctx.fillStyle = 'rgba(' + color + ',' + (active ? 0.95 : 0.45 * alpha) + ')';
        ctx.fill();
      }
    });

    // 节点
    var t = Date.now() / 1000;
    g.nodeList.forEach(function (n) {
      var dim = self._isDimmed(n);
      var color = n.root ? COLORS.root : self._nodeColor(n);
      var r = n.r;
      var a = dim ? 0.18 : 1;
      ctx.globalAlpha = a;

      if (n.root || n.key === self.hoverKey || n.key === self.selectedKey || pathNodeKeys[n.key]) {
        var pulse = n.root ? 1 + Math.sin(t * 2) * 0.08 : 1;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 1.9 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = hexA(color, n.root ? 0.13 : 0.1);
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      var grad = ctx.createRadialGradient(n.x - r * 0.35, n.y - r * 0.4, r * 0.15, n.x, n.y, r);
      grad.addColorStop(0, lighten(color));
      grad.addColorStop(1, color);
      ctx.fillStyle = dim ? hexA(color, 0.5) : grad;
      ctx.fill();

      if (n.isContract) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 2.6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,' + (dim ? 0.08 : 0.18) + ')';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (n.key === self.selectedKey || pathNodeKeys[n.key] || (hl.cluster != null && n.cluster === hl.cluster)) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = n.key === self.selectedKey ? '#ffffff' : hexA(color, 0.75);
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // 标签
      var showLabel = n.root || n.key === self.selectedKey || n.key === self.hoverKey ||
        n.badges.fanout || n.badges.fanin || n.degree >= 3 || self.view.k > 0.95;
      if (showLabel && !dim) {
        var text = n.label || n.ens || U.shortAddr(n.addr, 6, 4);
        if (text.length > 22) text = text.slice(0, 21) + '…';
        ctx.font = (n.root ? '600 12px ' : '11px ') + 'Inter, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        var ty = n.y + r + 6;
        var tw = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(8,11,17,0.66)';
        ctx.fillRect(n.x - tw / 2 - 4, ty - 1, tw + 8, 15);
        ctx.fillStyle = n.root ? '#ffd08a' : 'rgba(232,237,246,0.9)';
        ctx.fillText(text, n.x, ty);
      }
      ctx.globalAlpha = 1;
    });

    ctx.restore();
  };

  function hexA(hex, alpha) {
    var h = hex.replace('#', '');
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }
  function lighten(hex) {
    var h = hex.replace('#', '');
    var r = Math.min(255, parseInt(h.slice(0, 2), 16) + 34);
    var g = Math.min(255, parseInt(h.slice(2, 4), 16) + 34);
    var b = Math.min(255, parseInt(h.slice(4, 6), 16) + 34);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  FT.render = {
    create: function (canvas, handlers) { return new Renderer(canvas, handlers); }
  };
})(window);
