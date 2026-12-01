/* 应用编排：抓取追踪、交互、导出 */
(function (global) {
  'use strict';
  var FT = global.FT;
  var U = FT.util, api = FT.api, model = FT.model, panels = FT.panels;

  var state = {
    graph: null,
    chainKey: 'eth',
    cfg: null,
    running: false,
    cancelled: false,
    direction: 'both',
    price: 0,
    timer: null
  };

  var renderer = null;

  /* ---------------- 初始化 ---------------- */
  function init() {
    renderer = FT.render.create(U.$('#graph'), {
      onSelect: function (node) { selectNode(node); },
      onHover: function (node, pos) { panels.showTooltip(node, pos, state.graph); },
      onHoverMove: function (node, pos) { panels.showTooltip(node, pos, state.graph); },
      onExpand: function (node) { expandNode(node); }
    });

    panels.init({
      getGraph: function () { return state.graph; },
      select: selectNode,
      focusCluster: focusCluster,
      focusPair: focusPair,
      focusEdge: focusEdge,
      expand: expandNode,
      reroot: reroot
    });

    bindForm();
    bindToolbar();
    U.$('#detailClose').onclick = clearSelection;
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        clearSelection();
        U.show(U.$('#helpModal'), false);
        U.show(U.$('#exportMenu'), false);
      }
    });
  }

  function bindForm() {
    U.$$('.seg-btn', U.$('#direction')).forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.direction = btn.dataset.val;
        U.$$('.seg-btn', U.$('#direction')).forEach(function (b) { b.classList.toggle('active', b === btn); });
      });
    });

    U.$$('.chip[data-addr]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        U.$('#address').value = chip.dataset.addr;
        U.$('#address').focus();
      });
    });

    U.$('#pasteBtn').addEventListener('click', async function () {
      try {
        var text = await navigator.clipboard.readText();
        if (text) U.$('#address').value = text.trim();
      } catch (e) {
        U.$('#address').focus();
      }
    });

    U.$('#chain').addEventListener('change', function () {
      var cfg = readConfig();
      var chain = api.CHAINS[cfg.chainKey];
      U.$('#valueUnit').textContent = chain.symbol;
      var isRpc = chain.type === 'rpc';
      // BSC 等 RPC 类型链默认只扫代币，因此强制 includeTokens
      if (isRpc) {
        U.$('#includeTokens').checked = true;
        U.$('#includeTokens').disabled = true;
        U.show(U.$('#chainHint'), true);
        U.$('#chainHint').textContent = 'BSC 通过索引接口抓取稳定币 Transfer，免 API Key，支持完整历史。可在下方勾选要追踪的币种。';
        // 默认 BSC 回查 7 天
        var days = U.$('#days');
        if (days.value === '0') days.value = '7';
      } else {
        U.$('#includeTokens').disabled = false;
        U.show(U.$('#chainHint'), false);
      }
      renderTokenChips(chain);
    });

    U.$('#queryForm').addEventListener('submit', function (e) {
      e.preventDefault();
      run();
    });

    U.$('#demoBtn').addEventListener('click', loadDemo);
    U.$('#cancelBtn').addEventListener('click', cancelRun);
    U.$('#loadingCancel').addEventListener('click', cancelRun);

    var tokenAll = U.$('#tokenAll');
    var tokenNone = U.$('#tokenNone');
    if (tokenAll) tokenAll.addEventListener('click', function () { toggleAllTokens(true); });
    if (tokenNone) tokenNone.addEventListener('click', function () { toggleAllTokens(false); });
  }

  function bindToolbar() {
    U.$('#fitBtn').onclick = function () { renderer.fit(); };
    U.$('#relayoutBtn').onclick = function () {
      renderer.relayout();
      setStatus('已重新计算布局');
    };
    U.$('#zoomIn').onclick = function () { renderer.zoomBy(1.25); };
    U.$('#zoomOut').onclick = function () { renderer.zoomBy(0.8); };
    U.$('#zoomReset').onclick = function () { renderer.fit(); };

    U.$('#pathBtn').onclick = runPathQuery;
    U.$('#pathClear').onclick = function () {
      renderer.setPath(null);
      renderer.setHighlight(null);
      U.show(U.$('#pathClear'), false);
      U.$('#pathFrom').value = ''; U.$('#pathTo').value = '';
      setStatus('已清除路径高亮');
    };
    U.$('#pathTo').addEventListener('keydown', function (e) { if (e.key === 'Enter') runPathQuery(); });

    U.$('#exportBtn').onclick = function (e) {
      e.stopPropagation();
      U.show(U.$('#exportMenu'), U.$('#exportMenu').hidden);
    };
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.menu-wrap')) U.show(U.$('#exportMenu'), false);
    });
    U.$$('#exportMenu button').forEach(function (btn) {
      btn.onclick = function () {
        U.show(U.$('#exportMenu'), false);
        doExport(btn.dataset.export);
      };
    });

    U.$('#helpBtn').onclick = function () { U.show(U.$('#helpModal'), true); };
    U.$('#helpClose').onclick = function () { U.show(U.$('#helpModal'), false); };
    U.$('#helpModal').addEventListener('click', function (e) {
      if (e.target.id === 'helpModal') U.show(U.$('#helpModal'), false);
    });
  }

  /* ---------------- 配置与运行 ---------------- */
  function readConfig() {
    return {
      chainKey: U.$('#chain').value,
      input: U.$('#address').value.trim(),
      direction: state.direction,
      depth: Number(U.$('#depth').value),
      pages: Number(U.$('#pages').value),
      minValue: Math.max(0, Number(U.$('#minValue').value) || 0),
      days: Number(U.$('#days').value),
      limit: Number(U.$('#limit').value),
      maxNodes: Number(U.$('#maxNodes').value),
      includeTokens: U.$('#includeTokens').checked,
      tokens: readSelectedTokens()
    };
  }

  /* ---------------- 币种选择（仅 RPC 类型链，如 BSC） ---------------- */
  function renderTokenChips(chain) {
    var box = U.$('#tokenChips');
    var field = U.$('#tokenField');
    if (!box || !field) return;
    if (!chain || chain.type !== 'rpc' || !chain.stablecoins) {
      U.show(field, false);
      return;
    }
    box.innerHTML = '';
    Object.keys(chain.stablecoins).forEach(function (addr) {
      var sc = chain.stablecoins[addr];
      var btn = U.el('button', 'chip active', sc.symbol);
      btn.type = 'button';
      btn.dataset.addr = addr;
      btn.title = sc.name + ' · ' + addr;
      btn.onclick = function () {
        btn.classList.toggle('active');
        updateTokenCount();
      };
      box.appendChild(btn);
    });
    U.show(field, true);
    updateTokenCount();
  }

  function toggleAllTokens(on) {
    U.$$('#tokenChips .chip').forEach(function (b) { b.classList.toggle('active', on); });
    updateTokenCount();
  }

  function updateTokenCount() {
    var all = U.$$('#tokenChips .chip');
    var label = U.$('#tokenCount');
    if (!label) return;
    var on = all.filter(function (b) { return b.classList.contains('active'); }).length;
    label.textContent = on === all.length ? '全部（' + all.length + '）' : on + ' / ' + all.length;
  }

  function readSelectedTokens() {
    var field = U.$('#tokenField');
    if (!field || field.hidden) return null;
    var out = U.$$('#tokenChips .chip').filter(function (b) {
      return b.classList.contains('active');
    }).map(function (b) { return b.dataset.addr; });
    return out.length ? out : null;
  }

  /* 代币按币种分组各取前 N，避免某个高频币把其它币种记录挤掉 */
  function pickTopPerSymbol(list, n) {
    var groups = Object.create(null);
    list.filter(function (t) { return t.kind !== 'native'; }).forEach(function (t) {
      var k = String(t.symbol || 'TOKEN').toUpperCase();
      if (!groups[k]) groups[k] = [];
      groups[k].push(t);
    });
    var out = [];
    Object.keys(groups).forEach(function (k) {
      out = out.concat(groups[k]
        .sort(function (a, b) { return b.value - a.value; })
        .slice(0, Math.max(6, Math.round(n / 2))));
    });
    return out;
  }

  async function run() {
    if (state.running) return;
    var cfg = readConfig();
    if (!cfg.input) {
      setStatus('请先输入要追踪的钱包地址');
      U.$('#address').focus();
      return;
    }
    var chain = api.CHAINS[cfg.chainKey];
    var root;
    setRunning(true);
    setStatus('正在解析地址…');
    try {
      root = await api.resolveAddress(chain, cfg.input);
    } catch (err) {
      setStatus(err.message || '地址解析失败');
      setRunning(false);
      return;
    }

    state.cfg = cfg;
    state.chainKey = cfg.chainKey;
    state.cancelled = false;
    var graph = model.createGraph({ chain: cfg.chainKey, symbol: chain.symbol, root: root, price: 0 });
    var rootNode = model.ensureNode(graph, root, 0, {});
    rootNode.root = true;
    state.graph = graph;
    U.show(U.$('#emptyState'), false);
    U.show(U.$('#legend'), true);
    U.show(U.$('#hudNetwork'), true);
    U.$('#hudNetworkText').textContent = chain.name + ' · ' + chain.symbol;
    U.$('#stageTitle').textContent = '资金关系图谱';
    U.$('#stageSub').textContent = U.shortAddr(root, 8, 6) + ' · 追踪中';
    panels.clearLog();
    panels.log('开始追踪 ' + root + '（' + chain.name + '，' + cfg.depth + ' 层）');

    showLoading(true, '正在追踪资金流向…');
    updateProgress(0.02, '读取链上转账数据…');
    var pricePromise = api.fetchCoinPrice(chain);
    var infoPromise = api.fetchAddressInfo(chain, root);

    try {
      await crawl(graph, cfg, chain);
      var info = await infoPromise;
      if (info) {
        rootNode.label = rootNode.label || info.name || info.ens;
        rootNode.ens = rootNode.ens || info.ens;
        rootNode.tags = info.tags || rootNode.tags;
        rootNode.isContract = rootNode.isContract || info.isContract;
      }
      graph.price = await pricePromise;
      model.analyze(graph);
      renderer.setGraph(graph);
      refreshUI(graph);
      var s = graph.analysis.stats;
      panels.log('追踪完成：' + s.nodes + ' 个地址 / ' + s.edges + ' 条关系 / ' + U.compact(s.nativeVolume) + ' ' + graph.symbol);
      U.$('#stageSub').textContent = s.nodes + ' 个地址 · ' + s.clusters + ' 个关联集群 · 最大 ' + s.maxDepth + ' 层';
      setStatus('');
    } catch (err) {
      if (err && err.message === '已取消') {
        panels.log('追踪已停止，展示已获取的部分数据', true);
        if (graph.nodeList.length) {
          graph.price = await pricePromise;
          model.analyze(graph);
          renderer.setGraph(graph);
          refreshUI(graph);
        }
      } else {
        panels.log('追踪中断：' + (err.message || err), true);
        setStatus('追踪中断：' + (err.message || err));
      }
    } finally {
      showLoading(false);
      setRunning(false);
      state.running = false;
    }
  }

  function cancelRun() {
    if (!state.running) return;
    state.cancelled = true;
    if (state.signal) state.signal.cancelled = true;
    updateProgress(1, '正在停止…');
  }

  function setRunning(on) {
    state.running = on;
    var btn = U.$('#runBtn');
    btn.classList.toggle('loading', on);
    btn.disabled = on;
    btn.querySelector('.btn-label').textContent = on ? '追踪中…' : '开始追踪';
    U.show(U.$('#cancelBtn'), on);
  }

  /* 核心：分层广度追踪 */
  async function crawl(graph, cfg, chain) {
    var signal = { cancelled: false };
    state.signal = signal;
    var cutoff = cfg.days > 0 ? Date.now() - cfg.days * 86400000 : 0;
    var pool = U.createPool(3, signal);
    var visited = Object.create(null);
    visited[graph.root.toLowerCase()] = 1;
    var frontier = [{ addr: graph.root, depth: 0 }];
    var scanned = 0;
    var totalLayers = cfg.depth;
    var seenTx = Object.create(null);
    function txKey(t) {
      return (t.hash || '') + '|' + t.assetId + '|' + t.from.toLowerCase() + '>' + t.to.toLowerCase() + '|' + (t.logIndex != null ? t.logIndex : '') + '|' + t.ts;
    }

    for (var d = 0; d < cfg.depth; d++) {
      var layer = frontier.filter(function (x) { return x.depth === d; });
      if (!layer.length) break;
      var doneInLayer = 0;

      await Promise.all(layer.map(function (item) {
        return pool(async function () {
          var dirs = cfg.direction === 'both' ? ['from', 'to'] : [cfg.direction === 'out' ? 'from' : 'to'];
          var transfers = [];
          for (var i = 0; i < dirs.length; i++) {
            var list = await api.fetchTransfers(chain, item.addr, dirs[i], cfg, signal);
            transfers = transfers.concat(list);
          }
          scanned++;
          doneInLayer++;
          var frac = totalLayers ? (d + doneInLayer / layer.length) / totalLayers : 1;
          updateProgress(Math.min(0.97, 0.04 + frac * 0.9),
            '第 ' + (d + 1) + '/' + cfg.depth + ' 层 · 已扫描 ' + scanned + ' 个地址 · 当前 ' + U.shortAddr(item.addr));

          var relevant = transfers.filter(function (t) {
            if (!t || !t.from || !t.to) return false;
            if (cfg.direction === 'out' && !U.sameAddr(t.from, item.addr)) return false;
            if (cfg.direction === 'in' && !U.sameAddr(t.to, item.addr)) return false;
            if (cutoff && t.ts && t.ts < cutoff) return false;
            if (t.kind === 'native' && t.value < cfg.minValue) return false;
            return true;
          });
          // 原生币按金额取前 N；代币按币种分组各取前 N，避免高频币挤掉其它币
          var nNative = relevant.filter(function (t) { return t.kind === 'native'; })
            .sort(function (a, b) { return b.value - a.value; }).slice(0, cfg.limit);
          relevant = nNative.concat(pickTopPerSymbol(relevant, cfg.limit));

          var nextDepth = item.depth + 1;
          relevant.forEach(function (t) {
            var tk = txKey(t);
            if (seenTx[tk]) return;
            seenTx[tk] = 1;
            var otherAddr = U.sameAddr(t.from, item.addr) ? t.to : t.from;
            if (!otherAddr || /^0x0{40}$/i.test(otherAddr)) return;
            var existing = model.getNode(graph, otherAddr);
            if (!existing && graph.nodeList.length >= cfg.maxNodes) {
              graph.truncated = true;
              return;
            }
            if (!existing) {
              var meta = U.sameAddr(t.from, item.addr) ? t.toMeta : t.fromMeta;
              existing = model.ensureNode(graph, otherAddr, nextDepth, meta);
              if (existing.x === 0 && existing.y === 0) {
                var parent = graph.nodes[item.addr.toLowerCase()];
                existing.x = (parent ? parent.x : 0) + (Math.random() - 0.5) * 120;
                existing.y = (parent ? parent.y : 0) + (Math.random() - 0.5) * 120;
              }
              if (nextDepth <= cfg.depth && !visited[existing.key]) {
                visited[existing.key] = 1;
                frontier.push({ addr: existing.addr, depth: nextDepth });
              }
            }
            model.addTransfer(graph, t);
          });
        });
      }));
      if (signal.cancelled) throw new Error('已取消');
    }
    graph.scanned = scanned;
    updateProgress(0.99, '正在分析关联关系…');
  }

  /* ---------------- 交互 ---------------- */
  function refreshUI(graph) {
    panels.setStats(graph);
    panels.renderTabs(graph);
    if (state.selected) {
      var n = model.getNode(graph, state.selected.addr);
      if (n) panels.showDetail(n, graph);
    }
  }

  function selectNode(node) {
    if (!node) return clearSelection();
    state.selected = node;
    renderer.select(node.key);
    panels.showDetail(node, state.graph);
  }

  function clearSelection() {
    state.selected = null;
    renderer.select(null);
    renderer.setHighlight(null);
    panels.hideDetail();
  }

  function focusCluster(id) {
    var g = state.graph;
    if (!g || !g.analysis) return;
    if (state.focusCluster === id) {
      state.focusCluster = null;
      renderer.setHighlight(null);
      return;
    }
    state.focusCluster = id;
    var cluster = g.analysis.clusters[id];
    if (!cluster) return;
    renderer.setHighlight({ clusters: null, nodes: null, edges: null, cluster: id });
    var hub = cluster.hub;
    renderer.centerOn(hub.key);
    panels.log('高亮集群 #' + (id + 1) + '，共 ' + cluster.size + ' 个地址', false);
  }

  function focusPair(p) {
    var g = state.graph;
    if (!g) return;
    var keys = [p.a.key, p.b.key];
    var nodeSet = new Set(keys);
    var edgeSet = new Set();
    g.edgeList.forEach(function (e) {
      if (keys.indexOf(e.fromKey) > -1 || keys.indexOf(e.toKey) > -1) edgeSet.add(e.key);
    });
    renderer.setHighlight({ nodes: nodeSet, edges: edgeSet, cluster: null });
    renderer.centerOn(p.a.key);
    selectNode(p.a);
  }

  function focusEdge(e) {
    var g = state.graph;
    if (!g) return;
    var nodes = new Set([e.fromKey, e.toKey]);
    var edges = new Set([e.key]);
    renderer.setHighlight({ nodes: nodes, edges: edges, cluster: null });
    var target = g.nodes[e.fromKey];
    if (target) selectNode(target);
  }

  async function expandNode(node) {
    var g = state.graph;
    if (!g || state.running) return;
    var cfg = state.cfg || readConfig();
    var chain = api.CHAINS[g.chain];
    setRunning(true);
    showLoading(true, '正在展开 ' + U.shortAddr(node.addr));
    updateProgress(0.3, '读取该地址的链上转账…');
    try {
      var dirs = cfg.direction === 'both' ? ['from', 'to'] : [cfg.direction === 'out' ? 'from' : 'to'];
      var transfers = [];
      for (var i = 0; i < dirs.length; i++) {
        transfers = transfers.concat(await api.fetchTransfers(chain, node.addr, dirs[i], cfg, { cancelled: false }));
      }
      var cutoff = cfg.days > 0 ? Date.now() - cfg.days * 86400000 : 0;
      var relevant = transfers.filter(function (t) {
        if (cfg.direction === 'out' && !U.sameAddr(t.from, node.addr)) return false;
        if (cfg.direction === 'in' && !U.sameAddr(t.to, node.addr)) return false;
        if (cutoff && t.ts && t.ts < cutoff) return false;
        if (t.kind === 'native' && t.value < cfg.minValue) return false;
        return true;
      });
      var nNative = relevant.filter(function (t) { return t.kind === 'native'; })
        .sort(function (a, b) { return b.value - a.value; }).slice(0, cfg.limit);
      relevant = nNative.concat(pickTopPerSymbol(relevant, cfg.limit));

      var added = 0;
      var seen = Object.create(null);
      relevant.forEach(function (t) {
        var tk = (t.hash || '') + '|' + t.assetId + '|' + t.from.toLowerCase() + '>' + t.to.toLowerCase() + '|' + (t.logIndex != null ? t.logIndex : '') + '|' + t.ts;
        if (seen[tk]) return;
        seen[tk] = 1;
        var otherAddr = U.sameAddr(t.from, node.addr) ? t.to : t.from;
        if (!otherAddr) return;
        var existing = model.getNode(g, otherAddr);
        if (!existing) {
          if (g.nodeList.length >= cfg.maxNodes) { g.truncated = true; return; }
          existing = model.ensureNode(g, otherAddr, node.depth + 1, U.sameAddr(t.from, node.addr) ? t.toMeta : t.fromMeta);
          existing.x = node.x + (Math.random() - 0.5) * 160;
          existing.y = node.y + (Math.random() - 0.5) * 160;
          added++;
        }
        model.addTransfer(g, t);
      });
      model.analyze(g);
      renderer.setGraph(g, { keepView: true });
      refreshUI(g);
      selectNode(model.getNode(g, node.addr) || node);
      panels.log('展开 ' + U.shortAddr(node.addr) + '：新增 ' + added + ' 个地址');
      setStatus('已展开该地址，新增 ' + added + ' 个关联地址');
    } catch (err) {
      panels.log('展开失败：' + (err.message || err), true);
      setStatus('展开失败：' + (err.message || err));
    } finally {
      showLoading(false);
      setRunning(false);
    }
  }

  function reroot(node) {
    if (!node) return;
    U.$('#address').value = node.addr;
    run();
  }

  /* ---------------- 路径查询 ---------------- */
  function runPathQuery() {
    var g = state.graph;
    if (!g) return setStatus('请先运行一次追踪');
    var from = U.$('#pathFrom').value.trim();
    var to = U.$('#pathTo').value.trim();
    if (!from || !to) return setStatus('请输入起点和终点地址');
    var path = model.findPath(g, from, to);
    if (!path) {
      setStatus('图谱中未找到这两个地址之间的连通路径');
      renderer.setPath(null);
      U.show(U.$('#pathClear'), false);
      return;
    }
    renderer.setPath(path);
    renderer.setHighlight({
      nodes: new Set(path.nodes.map(function (n) { return n.key; })),
      edges: new Set(path.edges.map(function (e) { return e.key; })),
      cluster: null
    });
    U.show(U.$('#pathClear'), true);
    var hops = path.nodes.length - 1;
    var total = path.edges.filter(function (e) { return e.native; }).reduce(function (s, e) { return s + e.value; }, 0);
    setStatus('找到 ' + hops + ' 跳' + (path.directed ? '有向' : '无向') + '路径，涉及 ' + total.toFixed(0) + ' 余 ETH 级流量');
    panels.log('路径查询：' + path.nodes.map(function (n) { return U.shortAddr(n.addr, 4, 4); }).join(' → '));
  }

  /* ---------------- 导出 ---------------- */
  function doExport(type) {
    var g = state.graph;
    if (!g || !g.nodeList.length) return setStatus('暂无可导出的数据');
    if (type === 'json') {
      var data = {
        meta: { chain: g.chain, symbol: g.symbol, root: g.root, generatedAt: new Date().toISOString(), stats: g.analysis.stats },
        nodes: g.nodeList.map(function (n) {
          return {
            address: n.addr, label: n.label || n.ens || null, depth: n.depth,
            isContract: n.isContract, tags: n.tags,
            inValue: n.inVal, outValue: n.outVal, inCount: n.inCount, outCount: n.outCount,
            roles: Object.keys(n.badges)
          };
        }),
        edges: g.edgeList.map(function (e) {
          return {
            from: e.from, to: e.to, asset: e.native ? g.symbol : e.symbol,
            value: e.value, count: e.count, lastTimestamp: e.last ? new Date(e.last).toISOString() : null,
            txHashes: e.hashes
          };
        })
      };
      U.download('fund-trace-' + g.root.slice(0, 10) + '.json', JSON.stringify(data, null, 2), 'application/json');
    } else if (type === 'csv') {
      var rows = [['from', 'to', 'asset', 'value', 'tx_count', 'last_time']];
      g.edgeList.forEach(function (e) {
        rows.push([e.from, e.to, e.native ? g.symbol : e.symbol, e.value, e.count, e.last ? new Date(e.last).toISOString() : '']);
      });
      var csv = '\ufeff' + rows.map(function (r) { return r.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(','); }).join('\n');
      U.download('fund-trace-' + g.root.slice(0, 10) + '.csv', csv, 'text/csv');
    } else if (type === 'png') {
      renderer.fit();
      setTimeout(function () {
        var a = document.createElement('a');
        a.href = renderer.screenshot();
        a.download = 'fund-graph-' + g.root.slice(0, 10) + '.png';
        a.click();
      }, 350);
    }
    setStatus('已导出 ' + type.toUpperCase() + ' 文件');
  }

  /* ---------------- 加载状态 ---------------- */
  function showLoading(on, title) {
    U.show(U.$('#loading'), on);
    if (title) U.$('#loadingTitle').textContent = title;
    if (!on) updateProgress(0, '');
  }
  function updateProgress(frac, text) {
    U.$('#progressBar').style.width = Math.round(frac * 100) + '%';
    if (text != null) U.$('#loadingMeta').textContent = text;
  }
  function setStatus(text) {
    U.$('#stageSub').textContent = text || '';
    if (state.timer) clearTimeout(state.timer);
    if (text) {
      state.timer = setTimeout(function () {
        if (state.graph && state.graph.analysis) {
          var s = state.graph.analysis.stats;
          U.$('#stageSub').textContent = s.nodes + ' 个地址 · ' + s.clusters + ' 个关联集群 · 最大 ' + s.maxDepth + ' 层';
        }
      }, 7000);
    }
  }

  /* ---------------- 示例数据 ---------------- */
  function loadDemo() {
    var chain = api.CHAINS.eth;
    var addr = function (n) { return '0x' + String(n).padStart(4, '0').repeat(10); };
    var g = model.createGraph({ chain: 'eth', symbol: 'ETH', root: addr(1), price: 3000 });
    var root = model.ensureNode(g, addr(1), 0, { name: '归集总钱包' });
    root.root = true;

    var labels = {
      2: '分发钱包 A', 3: '分发钱包 B', 4: '分发钱包 C', 5: '分发钱包 D', 6: '分发钱包 E',
      7: '中转 1', 8: '中转 2', 9: '中转 3', 10: '中转 4',
      11: '归集子钱包 1', 12: '归集子钱包 2', 13: '归集子钱包 3', 14: '归集子钱包 4',
      15: '二级中转 1', 16: '二级中转 2', 17: '二级中转 3',
      18: '最终归集地址', 19: '充值地址 1', 20: '充值地址 2', 21: '充值地址 3'
    };
    Object.keys(labels).forEach(function (k) {
      model.ensureNode(g, addr(Number(k)), 1, { name: labels[k] });
    });

    var now = Date.now();
    var i = 0;
    function link(from, to, value, kind) {
      i++;
      model.addTransfer(g, {
        kind: kind || 'native', assetId: kind === 'token' ? 'usdt' : 'native',
        symbol: kind === 'token' ? 'USDT' : null, decimals: kind === 'token' ? 6 : 18,
        value: value, from: addr(from), to: addr(to),
        hash: '0xdemo' + String(i).padStart(10, '0'), ts: now - i * 3600000
      });
    }

    // 分发：总钱包 → 5 个分发钱包 → 中转 → 最终归集
    link(1, 2, 42.5); link(1, 3, 31.2); link(1, 4, 18.8); link(1, 5, 12.4); link(1, 6, 7.1);
    link(2, 7, 20.1); link(2, 8, 12.6); link(2, 9, 8.3);
    link(3, 10, 15.5); link(3, 7, 6.2); link(3, 8, 4.1);
    link(4, 9, 9.9); link(4, 10, 5.2);
    link(7, 15, 14.0); link(7, 16, 6.0);
    link(8, 16, 9.5); link(8, 17, 3.1);
    link(9, 17, 11.7); link(10, 15, 8.2);
    link(15, 18, 10.3); link(16, 18, 7.7); link(17, 18, 6.4);
    link(5, 18, 4.4); link(6, 18, 2.9);

    // 归集：多个充值地址 / 子钱包 → 总钱包，含代币
    link(19, 1, 3.2); link(20, 1, 5.8); link(21, 1, 2.1);
    link(11, 1, 6.5); link(12, 1, 4.2); link(13, 1, 3.3); link(14, 1, 2.7);
    link(19, 1, 120000, 'token'); link(20, 1, 86000, 'token'); link(21, 1, 54000, 'token');
    link(18, 1, 9.1);

    // 回流
    link(18, 2, 1.6);

    state.graph = g;
    state.cfg = readConfig();
    state.selected = null;
    U.$('#address').value = addr(1);
    U.show(U.$('#emptyState'), false);
    U.show(U.$('#legend'), true);
    U.show(U.$('#hudNetwork'), true);
    U.$('#hudNetworkText').textContent = 'Ethereum · ETH（示例数据）';
    U.$('#stageTitle').textContent = '资金关系图谱（示例）';
    model.analyze(g);
    renderer.setGraph(g);
    refreshUI(g);
    panels.setStats(g);
    panels.log('已加载示例数据：5 条分发链路 + 3 个归集来源 + 1 条回流');
    panels.log('示例可直接体验：点击节点看详情、左侧集群高亮、路径查询（0x0002… → 0x0012…）');
    U.$('#pathFrom').value = addr(2);
    U.$('#pathTo').value = addr(18);
    var s = g.analysis.stats;
    U.$('#stageSub').textContent = s.nodes + ' 个地址 · ' + s.clusters + ' 个关联集群 · 示例数据';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
