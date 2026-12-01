/* 侧边栏面板 / 详情面板 / 悬浮提示 */
(function (global) {
  'use strict';
  var FT = global.FT = global.FT || {};
  var U = FT.util;
  var model = FT.model;

  var ctx = null;
  var logLines = [];
  var tabBody, tabEmpty, tabsEl, activeTab = 'clusters';

  function init(context) {
    ctx = context;
    tabBody = U.$('#tabBody');
    tabEmpty = U.$('#tabEmpty');
    tabsEl = U.$('#tabs');
    tabsEl.addEventListener('click', function (e) {
      var btn = e.target.closest('.tab');
      if (!btn) return;
      activeTab = btn.dataset.tab;
      U.$$('.tab', tabsEl).forEach(function (t) { t.classList.toggle('active', t === btn); });
      renderTabs(ctx.getGraph());
    });
  }

  function setActiveTab(name) {
    activeTab = name;
    U.$$('.tab', tabsEl).forEach(function (t) { t.classList.toggle('active', t.dataset.tab === name); });
  }

  function setStats(g) {
    var s = g && g.analysis ? g.analysis.stats : null;
    U.$('#statNodes').textContent = s ? s.nodes : '0';
    U.$('#statEdges').textContent = s ? s.edges : '0';
    var vol = s ? (s.nativeVolume || 0) : 0;
    if (!vol && s && s.tokenVolume) vol = s.tokenVolume;
    U.$('#statVolume').textContent = vol ? U.compact(vol) : '0';
    U.$('#statDepth').textContent = s ? s.maxDepth : '0';
    U.$('#statChain').textContent = g ? (FT.api.CHAINS[g.chain] || {}).name || '—' : '—';
    if (!s) {
      U.$('#statSub').textContent = '尚未开始追踪';
      return;
    }
    var parts = [];
    if (s.usdVolume) parts.push('≈ $' + U.compact(s.usdVolume));
    if (!s.nativeVolume && s.tokenVolume) parts.push('代币合计');
    parts.push('分发中心 ' + s.hubs + ' · 归集中心 ' + s.collectors);
    if (s.tokenEdges) parts.push('代币关系 ' + s.tokenEdges);
    if (g.truncated) parts.push('已达地址上限');
    U.$('#statSub').textContent = parts.join(' · ');
  }

  function clearTabEmpty() {
    if (tabEmpty && tabEmpty.parentNode) tabEmpty.parentNode.removeChild(tabEmpty);
    tabEmpty = null;
  }

  function renderTabs(g) {
    if (!g || !g.analysis) return;
    clearTabEmpty();
    tabBody.innerHTML = '';
    if (activeTab === 'clusters') renderClusters(g);
    else if (activeTab === 'pairs') renderPairs(g);
    else if (activeTab === 'edges') renderEdges(g);
    else renderLog();
  }

  function renderClusters(g) {
    var clusters = g.analysis.clusters;
    if (!clusters.length) return tabBody.appendChild(U.el('div', 'empty-tip', '暂无关联集群'));
    clusters.slice(0, 40).forEach(function (c) {
      var item = U.el('div', 'list-item');
      var dot = U.el('i', 'li-dot');
      dot.style.background = c.color;
      var main = U.el('div', 'li-main');
      var title = U.el('div', 'li-title');
      title.appendChild(document.createTextNode('集群 #' + (c.id + 1) + ' · ' + c.size + ' 个地址'));
      var sub = U.el('div', 'li-sub');
      var hubLabel = c.hub.label || c.hub.ens || U.shortAddr(c.hub.addr);
      sub.textContent = '中心 ' + hubLabel + ' · 转出 ' + U.compact(c.volume) + ' ' + g.symbol;
      main.appendChild(title); main.appendChild(sub);
      var val = U.el('div', 'li-val', c.size + '');
      item.appendChild(dot); item.appendChild(main); item.appendChild(val);
      item.addEventListener('click', function () { ctx.focusCluster(c.id); });
      tabBody.appendChild(item);
    });
  }

  function renderPairs(g) {
    var pairs = g.analysis.pairs;
    if (!pairs.length) {
      return tabBody.appendChild(U.el('div', 'empty-tip', '未发现显著的疑似关联地址对。可增大追踪层数或时间范围后再试。'));
    }
    pairs.slice(0, 30).forEach(function (p) {
      var item = U.el('div', 'list-item');
      var dot = U.el('i', 'li-dot');
      dot.style.background = p.jaccard > 0.66 ? '#ff8a4c' : '#4dabf7';
      var main = U.el('div', 'li-main');
      var title = U.el('div', 'li-title mono');
      title.textContent = U.shortAddr(p.a.addr, 6, 4) + ' ↔ ' + U.shortAddr(p.b.addr, 6, 4);
      var sub = U.el('div', 'li-sub');
      sub.textContent = '共同关联 ' + p.sharedCount + ' 个地址 · 相似度 ' + Math.round(p.jaccard * 100) + '%';
      main.appendChild(title); main.appendChild(sub);
      item.appendChild(dot); item.appendChild(main);
      item.addEventListener('click', function () { ctx.focusPair(p); });
      tabBody.appendChild(item);
    });
  }

  function renderEdges(g) {
    var list = g.edgeList.slice().sort(function (a, b) {
      if (a.native !== b.native) return a.native ? -1 : 1;
      return b.value - a.value;
    }).slice(0, 120);
    if (!list.length) return tabBody.appendChild(U.el('div', 'empty-tip', '暂无转账关系'));
    list.forEach(function (e) {
      var row = U.el('div', 'edge-row');
      var path = U.el('div', 'edge-path');
      var a = g.nodes[e.fromKey], b = g.nodes[e.toKey];
      var tag = U.el('em', null, e.native ? '原生' : e.symbol);
      path.appendChild(tag);
      path.appendChild(document.createTextNode((a && (a.label || a.ens) ? a.label || a.ens : U.shortAddr(e.from, 4, 4))));
      path.appendChild(document.createTextNode('→'));
      path.appendChild(document.createTextNode((b && (b.label || b.ens) ? b.label || b.ens : U.shortAddr(e.to, 4, 4))));
      var amt = U.el('div', 'edge-amt');
      amt.textContent = U.compact(e.value) + (e.native ? '' : ' ' + e.symbol);
      var small = U.el('small', null, e.count + ' 笔' + (e.last ? ' · ' + U.timeAgo(e.last) : ''));
      amt.appendChild(small);
      row.appendChild(path); row.appendChild(amt);
      row.addEventListener('click', function () { ctx.focusEdge(e); });
      tabBody.appendChild(row);
    });
  }

  function log(msg, isErr) {
    var line = U.el('div', 'log-line' + (isErr ? ' err' : ''));
    var time = new Date();
    var hh = String(time.getHours()).padStart(2, '0');
    var mm = String(time.getMinutes()).padStart(2, '0');
    var ss = String(time.getSeconds()).padStart(2, '0');
    line.textContent = '[' + hh + ':' + mm + ':' + ss + '] ' + msg;
    logLines.unshift(line);
    if (logLines.length > 80) logLines.pop();
    if (activeTab === 'log') renderLog();
  }

  function renderLog() {
    tabBody.innerHTML = '';
    if (!logLines.length) {
      tabBody.appendChild(U.el('div', 'empty-tip', '暂无事件'));
      return;
    }
    logLines.forEach(function (line) { tabBody.appendChild(line); });
  }

  function clearLog() {
    logLines = [];
    if (activeTab === 'log') renderLog();
  }

  /* ---------- 详情面板 ---------- */
  function showDetail(node, g) {
    if (!node) return hideDetail();
    var detail = U.$('#detail');
    U.show(detail, true);
    U.$('#detailLabel').textContent = node.label || node.ens || (node.root ? '查询起点' : '未标注地址');
    U.$('#detailAddr').textContent = node.addr;

    var tags = U.$('#detailTags');
    tags.innerHTML = '';
    var tagList = [];
    if (node.root) tagList.push({ text: '查询起点', cls: '' });
    if (node.badges.fanout) tagList.push({ text: '分发中心 · 转出 ' + node.outDeg, cls: 'warn' });
    if (node.badges.fanin) tagList.push({ text: '归集中心 · 转入 ' + node.inDeg, cls: 'info' });
    if (node.badges.middle) tagList.push({ text: '中转地址', cls: '' });
    if (node.badges.reflow) tagList.push({ text: '存在资金回流', cls: 'warn' });
    if (node.isContract) tagList.push({ text: '合约地址', cls: '' });
    if (node.isScam) tagList.push({ text: '风险标记', cls: 'warn' });
    node.tags.slice(0, 4).forEach(function (t) { tagList.push({ text: t, cls: '' }); });
    if (!tagList.length) tagList.push({ text: '普通地址', cls: '' });
    tagList.forEach(function (t) {
      var span = U.el('span', 'detail-tag ' + t.cls, t.text);
      tags.appendChild(span);
    });

    var m = U.$('#detailMetrics');
    m.innerHTML = '';
    var metrics = [
      { label: '流入（' + g.symbol + '）', value: U.compact(node.inVal) },
      { label: '流出（' + g.symbol + '）', value: U.compact(node.outVal) },
      { label: '转出对手方', value: String(node.outDeg || 0) },
      { label: '转入对手方', value: String(node.inDeg || 0) },
      { label: '层级', value: '第 ' + node.depth + ' 层' },
      { label: '代币转账', value: String((node.tokenIn || 0) + (node.tokenOut || 0)) }
    ];
    metrics.forEach(function (item) {
      var box = U.el('div', 'detail-metric');
      box.appendChild(U.el('b', null, item.value));
      box.appendChild(U.el('span', null, item.label));
      m.appendChild(box);
    });

    var cp = U.$('#detailCounterparties');
    cp.innerHTML = '';
    var related = g.edgeList.filter(function (e) {
      return e.fromKey === node.key || e.toKey === node.key;
    }).sort(function (a, b) { return (b.native ? 1 : 0) - (a.native ? 1 : 0) || b.value - a.value; }).slice(0, 8);
    if (!related.length) {
      cp.appendChild(U.el('div', 'empty-tip', '暂无对手方'));
    } else {
      related.forEach(function (e) {
        var outgoing = e.fromKey === node.key;
        var otherKey = outgoing ? e.toKey : e.fromKey;
        var other = g.nodes[otherKey];
        if (!other) return;
        var row = U.el('div', 'detail-cp');
        var name = other.label || other.ens || U.shortAddr(other.addr, 8, 6);
        row.appendChild(U.el('span', null, (outgoing ? '→ ' : '← ') + name));
        row.appendChild(U.el('span', null, U.compact(e.value) + (e.native ? '' : ' ' + e.symbol)));
        row.addEventListener('click', function () { ctx.select(other); });
        cp.appendChild(row);
      });
    }

    var explorer = (FT.api.CHAINS[g.chain] || {}).explorer || '#';
    U.$('#detailExplorer').href = explorer + '/address/' + node.addr;
    U.$('#detailExplorer').textContent = '区块浏览器';

    U.$('#detailExpand').onclick = function () { ctx.expand(node); };
    U.$('#detailReroot').onclick = function () { ctx.reroot(node); };
    U.$('#detailCopy').onclick = function () {
      U.copyText(node.addr);
      U.$('#detailCopy').textContent = '已复制';
      setTimeout(function () { U.$('#detailCopy').textContent = '复制地址'; }, 1200);
    };
  }

  function hideDetail() {
    U.show(U.$('#detail'), false);
  }

  /* ---------- 悬浮提示 ---------- */
  function showTooltip(node, pos, g) {
    var tip = U.$('#tooltip');
    if (!node) { tip.hidden = true; return; }
    tip.innerHTML = '';
    var title = U.el('div', 'tt-title', node.label || node.ens || (node.root ? '查询起点' : '地址'));
    var addr = U.el('div', 'tt-addr', node.addr);
    var row = U.el('div', 'tt-row');
    row.innerHTML = '<span>流入 <b>' + U.compact(node.inVal) + '</b> ' + g.symbol + '</span>' +
      '<span>流出 <b>' + U.compact(node.outVal) + '</b></span>' +
      '<span>层级 ' + node.depth + '</span>';
    tip.appendChild(title); tip.appendChild(addr); tip.appendChild(row);

    var badges = [];
    if (node.badges.fanout) badges.push('分发中心');
    if (node.badges.fanin) badges.push('归集中心');
    if (node.badges.reflow) badges.push('资金回流');
    if (node.isContract) badges.push('合约');
    if (node.tags.length) badges.push(node.tags[0]);
    if (badges.length) {
      var b = U.el('div', 'tt-row');
      b.textContent = badges.join(' · ');
      tip.appendChild(b);
    }
    tip.hidden = false;
    var wrapRect = U.$('#canvasWrap').getBoundingClientRect();
    var x = Math.min(pos.x + 16, wrapRect.width - 290);
    var y = Math.min(pos.y + 16, wrapRect.height - 120);
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }

  function hideTooltip() {
    var tip = U.$('#tooltip');
    if (tip) tip.hidden = true;
  }

  FT.panels = {
    init: init, setStats: setStats, renderTabs: renderTabs, setActiveTab: setActiveTab,
    log: log, clearLog: clearLog,
    showDetail: showDetail, hideDetail: hideDetail,
    showTooltip: showTooltip, hideTooltip: hideTooltip
  };
})(window);
