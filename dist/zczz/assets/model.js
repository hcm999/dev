/* 图模型与关联分析 */
(function (global) {
  'use strict';
  var FT = global.FT = global.FT || {};
  var U = FT.util;

  var CLUSTER_COLORS = ['#f5a524', '#4dabf7', '#35d0a0', '#b197fc', '#ff8a4c', '#59c3d6', '#e879bc', '#9ad34f', '#c9a26a', '#7d8cff'];

  function createGraph(meta) {
    return {
      chain: meta.chain,
      symbol: meta.symbol,
      root: meta.root,
      price: meta.price || 0,
      nodes: Object.create(null),
      nodeList: [],
      edges: Object.create(null),
      edgeList: [],
      maxDepth: 0,
      truncated: false,
      scanned: 0
    };
  }

  function getNode(g, addr) { return g.nodes[String(addr).toLowerCase()] || null; }

  function ensureNode(g, addr, depth, opts) {
    var key = String(addr).toLowerCase();
    var node = g.nodes[key];
    if (node) {
      if (depth != null && depth < node.depth) node.depth = depth;
      if (opts) mergeInfo(node, opts);
      return node;
    }
    node = {
      addr: addr,
      key: key,
      depth: depth || 0,
      root: false,
      label: (opts && (opts.name || opts.ens)) || null,
      ens: (opts && opts.ens) || null,
      tags: (opts && opts.tags) ? opts.tags.slice() : [],
      isContract: !!(opts && opts.isContract),
      isScam: !!(opts && opts.isScam),
      balance: opts && opts.balance ? opts.balance : 0,
      inCount: 0, outCount: 0,
      inVal: 0, outVal: 0,
      tokenIn: 0, tokenOut: 0,
      first: 0, last: 0,
      badges: Object.create(null),
      x: 0, y: 0, vx: 0, vy: 0, r: 8,
      cluster: -1
    };
    g.nodes[key] = node;
    g.nodeList.push(node);
    if (node.depth > g.maxDepth) g.maxDepth = node.depth;
    return node;
  }

  function mergeInfo(node, info) {
    if (!info) return;
    if (info.name && !node.label) node.label = info.name;
    if (info.ens && !node.ens) node.ens = info.ens;
    if (info.tags && info.tags.length) {
      info.tags.forEach(function (t) { if (node.tags.indexOf(t) === -1) node.tags.push(t); });
    }
    if (info.isContract) node.isContract = true;
    if (info.isScam) node.isScam = true;
    if (info.balance) node.balance = info.balance;
  }

  function addTransfer(g, t) {
    if (!t || !t.from || !t.to) return null;
    if (U.sameAddr(t.from, t.to)) return null;
    var from = ensureNode(g, t.from, null);
    var to = ensureNode(g, t.to, null);
    if (t.fromMeta) mergeInfo(from, t.fromMeta);
    if (t.toMeta) mergeInfo(to, t.toMeta);
    var key = from.key + '>' + to.key + '|' + t.assetId;
    var edge = g.edges[key];
    if (!edge) {
      edge = {
        key: key,
        from: from.addr,
        to: to.addr,
        fromKey: from.key,
        toKey: to.key,
        assetId: t.assetId,
        symbol: t.kind === 'native' ? g.symbol : (t.symbol || 'TOKEN'),
        decimals: t.decimals,
        value: 0,
        count: 0,
        hashes: [],
        last: 0,
        native: t.kind === 'native'
      };
      g.edges[key] = edge;
      g.edgeList.push(edge);
    }
    edge.value += t.value;
    edge.count += 1;
    if (t.hash && edge.hashes.indexOf(t.hash) === -1 && edge.hashes.length < 8) edge.hashes.push(t.hash);
    if (t.ts > edge.last) edge.last = t.ts;

    if (t.kind === 'native') {
      from.outVal += t.value; from.outCount += 1;
      to.inVal += t.value; to.inCount += 1;
    } else {
      from.tokenOut += 1; to.tokenIn += 1;
    }
    from.last = Math.max(from.last, t.ts);
    to.last = Math.max(to.last, t.ts);
    if (!from.first || (t.ts && t.ts < from.first)) from.first = t.ts;
    if (!to.first || (t.ts && t.ts < to.first)) to.first = t.ts;
    return edge;
  }

  /* ---------- 关联分析 ---------- */
  function analyze(g) {
    var nodes = g.nodeList;
    var edges = g.edgeList;

    // 邻居与度数
    var neighbors = Object.create(null);
    nodes.forEach(function (n) { neighbors[n.key] = Object.create(null); });
    edges.forEach(function (e) {
      neighbors[e.fromKey][e.toKey] = true;
      neighbors[e.toKey][e.fromKey] = true;
    });

    nodes.forEach(function (n) {
      n.outDeg = 0; n.inDeg = 0;
      n.badges = Object.create(null);
    });
    edges.forEach(function (e) {
      var f = g.nodes[e.fromKey], t = g.nodes[e.toKey];
      if (f) f.outDeg += 1;
      if (t) t.inDeg += 1;
    });

    nodes.forEach(function (n) {
      n.degree = Object.keys(neighbors[n.key]).length;
      if (n.root) n.badges.root = 1;
      if (n.outDeg >= 3) n.badges.fanout = 1;
      if (n.inDeg >= 3) n.badges.fanin = 1;
      if (n.outDeg >= 2 && n.inDeg >= 2) n.badges.middle = 1;
    });

    // 回流检测：DFS 找环
    markCycles(g);

    // 连通集群
    var uf = Object.create(null);
    function find(x) { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; }
    function union(a, b) { var ra = find(a), rb = find(b); if (ra !== rb) uf[ra] = rb; }
    nodes.forEach(function (n) { uf[n.key] = n.key; });
    edges.forEach(function (e) { union(e.fromKey, e.toKey); });

    var groups = Object.create(null);
    nodes.forEach(function (n) {
      var r = find(n.key);
      (groups[r] = groups[r] || []).push(n);
    });

    var clusters = Object.keys(groups).map(function (r) {
      var list = groups[r];
      var volume = 0, degree = 0, hub = list[0];
      list.forEach(function (n) {
        volume += n.outVal;
        if (n.degree > degree) { degree = n.degree; hub = n; }
      });
      return { key: r, nodes: list, volume: volume, hub: hub, size: list.length };
    }).sort(function (a, b) {
      if (b.size !== a.size) return b.size - a.size;
      return b.volume - a.volume;
    });

    clusters.forEach(function (c, i) {
      c.id = i;
      c.color = CLUSTER_COLORS[i % CLUSTER_COLORS.length];
      c.nodes.forEach(function (n) { n.cluster = i; });
    });

    // 疑似关联对：共同邻居数 + Jaccard
    var pairs = [];
    // 通过共同邻居归并
    var byNeighbor = Object.create(null);
    nodes.forEach(function (a) {
      Object.keys(neighbors[a.key]).forEach(function (nk) {
        (byNeighbor[nk] = byNeighbor[nk] || []).push(a.key);
      });
    });
    var pairMap = Object.create(null);
    Object.keys(byNeighbor).forEach(function (nk) {
      var arr = byNeighbor[nk];
      if (arr.length < 2 || arr.length > 14) return;
      for (var i = 0; i < arr.length; i++) {
        for (var j = i + 1; j < arr.length; j++) {
          var k = arr[i] < arr[j] ? arr[i] + '|' + arr[j] : arr[j] + '|' + arr[i];
          if (!pairMap[k]) pairMap[k] = { a: arr[i], b: arr[j], shared: Object.create(null) };
          pairMap[k].shared[nk] = true;
        }
      }
    });
    Object.keys(pairMap).forEach(function (k) {
      var p = pairMap[k];
      var sharedCount = Object.keys(p.shared).length;
      if (sharedCount < 2) return;
      var na = neighbors[p.a], nb = neighbors[p.b];
      var sa = Object.keys(na).length, sb = Object.keys(nb).length;
      var unionSize = sa + sb - sharedCount;
      var jaccard = unionSize > 0 ? sharedCount / unionSize : 0;
      if (jaccard < 0.35) return;
      var A = g.nodes[p.a], B = g.nodes[p.b];
      if (!A || !B) return;
      pairs.push({
        a: A, b: B, sharedCount: sharedCount,
        jaccard: jaccard,
        sharedNodes: Object.keys(p.shared).map(function (x) { return g.nodes[x]; }).filter(Boolean)
      });
    });
    pairs.sort(function (x, y) {
      if (y.jaccard !== x.jaccard) return y.jaccard - x.jaccard;
      return y.sharedCount - x.sharedCount;
    });

    // 统计
    var nativeEdges = edges.filter(function (e) { return e.native; });
    var tokenEdges = edges.filter(function (e) { return !e.native; });
    var totalNative = 0, totalToken = 0;
    nativeEdges.forEach(function (e) { totalNative += e.value; });
    tokenEdges.forEach(function (e) { totalToken += e.value; });
    var stats = {
      nodes: nodes.length,
      edges: edges.length,
      nativeVolume: totalNative,
      tokenVolume: totalToken,
      usdVolume: totalNative * (g.price || 0),
      maxDepth: g.maxDepth,
      hubs: nodes.filter(function (n) { return n.outDeg >= 3; }).length,
      collectors: nodes.filter(function (n) { return n.inDeg >= 3; }).length,
      tokenEdges: tokenEdges.length,
      nativeEdges: nativeEdges.length,
      clusters: clusters.length
    };

    g.analysis = { clusters: clusters, pairs: pairs, stats: stats, neighbors: neighbors };
    return g.analysis;
  }

  function markCycles(g) {
    var WHITE = 0, GRAY = 1, BLACK = 2;
    var color = Object.create(null);
    var onCycle = Object.create(null);
    var adj = Object.create(null);
    g.nodeList.forEach(function (n) { adj[n.key] = []; });
    g.edgeList.forEach(function (e) {
      if (adj[e.fromKey]) adj[e.fromKey].push(e.toKey);
    });

    // 迭代 DFS，记录栈
    g.nodeList.forEach(function (start) {
      if (color[start.key]) return;
      var stack = [{ key: start.key, idx: 0 }];
      var path = [];
      color[start.key] = GRAY;
      path.push(start.key);
      while (stack.length) {
        var top = stack[stack.length - 1];
        var list = adj[top.key] || [];
        if (top.idx < list.length) {
          var nxt = list[top.idx++];
          if (color[nxt] === GRAY) {
            // 找到环：从 path 中 nxt 开始
            var pos = path.indexOf(nxt);
            if (pos > -1) {
              for (var i = pos; i < path.length; i++) onCycle[path[i]] = 1;
            }
          } else if (!color[nxt]) {
            color[nxt] = GRAY;
            path.push(nxt);
            stack.push({ key: nxt, idx: 0 });
          }
        } else {
          color[top.key] = BLACK;
          path.pop();
          stack.pop();
        }
      }
    });

    // 限流：仅当环内节点较少（避免把主链都标为回流）
    Object.keys(onCycle).forEach(function (k) {
      var n = g.nodes[k];
      if (n) n.badges.reflow = 1;
    });
  }

  /* 有向最短路径；无有向路径时退回无向路径 */
  function findPath(g, fromAddr, toAddr) {
    var a = getNode(g, fromAddr), b = getNode(g, toAddr);
    if (!a || !b) return null;
    var adj = Object.create(null), adjU = Object.create(null);
    g.nodeList.forEach(function (n) { adj[n.key] = []; adjU[n.key] = []; });
    g.edgeList.forEach(function (e) {
      adj[e.fromKey].push({ to: e.toKey, edge: e });
      adjU[e.fromKey].push({ to: e.toKey, edge: e });
      adjU[e.toKey].push({ to: e.fromKey, edge: e });
    });

    function bfs(list) {
      var prev = Object.create(null);
      var q = [a.key], seen = Object.create(null);
      seen[a.key] = 1;
      while (q.length) {
        var cur = q.shift();
        if (cur === b.key) break;
        (list[cur] || []).forEach(function (nb) {
          if (seen[nb.to]) return;
          seen[nb.to] = 1;
          prev[nb.to] = { from: cur, edge: nb.edge };
          q.push(nb.to);
        });
      }
      if (!seen[b.key]) return null;
      var nodeKeys = [b.key], edgeList = [], cursor = b.key;
      while (cursor !== a.key) {
        var p = prev[cursor];
        if (!p) return null;
        edgeList.unshift(p.edge);
        cursor = p.from;
        nodeKeys.unshift(cursor);
      }
      return {
        nodes: nodeKeys.map(function (k) { return g.nodes[k]; }).filter(Boolean),
        edges: edgeList
      };
    }

    var res = bfs(adj);
    if (res) { res.directed = true; return res; }
    res = bfs(adjU);
    if (res) { res.directed = false; return res; }
    return null;
  }

  FT.model = {
    createGraph: createGraph,
    ensureNode: ensureNode,
    addTransfer: addTransfer,
    analyze: analyze,
    findPath: findPath,
    getNode: getNode,
    CLUSTER_COLORS: CLUSTER_COLORS
  };
})(window);
