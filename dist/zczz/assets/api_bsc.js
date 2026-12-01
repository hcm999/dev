/* BNB Smart Chain 数据访问层：公共 RPC + eth_getLogs（免密钥 / 支持跨域）
 * 说明：BSC 官方 BscScan/Etherscan V2 免费 API 均不支持 BSC，
 * 因此用公共 RPC（PublicNode / Ankr / Binance 官方 / 1RPC）扫 ERC-20 Transfer 事件。
 * 这恰好覆盖了 USDT / USDC / UUSD / BUSD 等稳定币场景。
 */
(function (global) {
  'use strict';
  var FT = global.FT = global.FT || {};
  var U = FT.util;

  // ERC-20 Transfer(from, to, value) 的 event signature keccak256
  var TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

  // 地址转 32 字节 hex（前面补 24 个 0）
  function padAddrHex(addr) {
    var a = String(addr || '').toLowerCase().replace(/^0x/, '');
    return '0x' + a.padStart(64, '0');
  }

  function hexToNum(hex) {
    if (!hex) return 0;
    hex = hex.replace(/^0x/, '');
    if (!hex) return 0;
    // JS Number 安全范围约 53 位；稳定币 decimals 通常 18，大数先截断再转
    try { return Number(BigInt('0x' + hex)); }
    catch (e) { return 0; }
  }

  function toHuman(raw, decimals) {
    if (raw == null || raw === '') return 0;
    var d = Number(decimals || 18);
    if (!isFinite(d)) d = 18;
    try {
      var v = Number(BigInt(raw)) / Math.pow(10, d);
      return isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }

  var MIN_GAP = 60;
  var lastRequestAt = 0;
  function waitTurn() {
    var now = Date.now();
    var gap = MIN_GAP - (now - lastRequestAt);
    lastRequestAt = Math.max(now, lastRequestAt + MIN_GAP);
    return gap > 0 ? U.sleep(gap + Math.random() * 30) : Promise.resolve();
  }

  /** RPC POST，带多节点轮询 / 超时 / 重试
   *  失败后自动换下一个 endpoint，避免某个坏掉的节点被重复访问。
   */
  var endpointCursor = 0;   // 下次从哪个 endpoint 开始
  async function rpcCall(chain, method, params, signal, retries) {
    var endpoints = chain.rpcEndpoints;
    retries = retries == null ? 5 : retries;
    var lastErr = null;
    for (var i = 0; i < retries; i++) {
      if (signal && signal.cancelled) throw new Error('已取消');
      await waitTurn();
      // 轮询：从上次游标开始，失败则顺下一个
      var ep = endpoints[(endpointCursor + i) % endpoints.length];
      var body = JSON.stringify({ jsonrpc: '2.0', method: method, params: params || [], id: Date.now() });
      try {
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, 20000);
        var resp = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: body,
          signal: controller.signal
        });
        clearTimeout(timer);
        if (!resp.ok) { lastErr = new Error('HTTP ' + resp.status); continue; }
        var data = await resp.json();
        if (data.error) {
          lastErr = new Error(data.error.message || 'RPC error ' + (data.error.code || ''));
          // eth_getLogs 区块范围过大 → 让上层拆分
          if (data.error.code === -32001 || data.error.message && /query was interrupted|exceeds max block/i.test(data.error.message)) {
            throw new Error('RANGE_TOO_LARGE');
          }
          continue;
        }
        // 成功 → 游标往后移 1，下次从头开始
        endpointCursor = (endpointCursor + i + 1) % endpoints.length;
        return data.result;
      } catch (err) {
        if (err.message === 'RANGE_TOO_LARGE') throw err;
        if (err.name === 'AbortError') lastErr = new Error('RPC timeout');
        else lastErr = err;
      }
    }
    throw lastErr || new Error('BSC RPC 调用失败');
  }

  function hexBlock(n) { return '0x' + Math.max(0, Math.floor(n)).toString(16); }

  async function blockNumber(chain, signal) {
    var h = await rpcCall(chain, 'eth_blockNumber', [], signal);
    return Number(h);
  }

  var bpdCache = { at: 0, value: 0 };
  /** 估算每天出块数。BSC 出块间隔经历过 3s → 1.5s → 0.75s → 0.45s，不能写死 */
  async function blocksPerDay(chain, signal) {
    var now = Date.now();
    if (bpdCache.value && now - bpdCache.at < 10 * 60 * 1000) return bpdCache.value;
    try {
      var head = await rpcCall(chain, 'eth_getBlockByNumber', [hexBlock(await blockNumber(chain, signal)), false], signal);
      var old = await rpcCall(chain, 'eth_getBlockByNumber', [hexBlock(Number(head.number) - 50000), false], signal);
      if (old && head && head.timestamp && old.timestamp) {
        var span = Number(head.timestamp) - Number(old.timestamp);
        if (span > 0) {
          var v = Math.round(86400 * 50000 / span);
          if (v > 1000 && v < 3000000) { bpdCache = { at: now, value: v }; return v; }
        }
      }
    } catch (e) { /* 回退到默认值 */ }
    return bpdCache.value || 192000;
  }

  /** 查单个分片；范围过大时对半拆分 */
  async function getLogsChunk(chain, topics, fromBlock, toBlock, signal, contract) {
    if (signal && signal.cancelled) throw new Error('已取消');
    var params = {
      fromBlock: hexBlock(fromBlock),
      toBlock: hexBlock(toBlock),
      topics: topics
    };
    if (contract) params.address = contract;
    try {
      return await rpcCall(chain, 'eth_getLogs', [params], signal);
    } catch (err) {
      var tooBig = err.message === 'RANGE_TOO_LARGE' || /too many|range|10000/i.test(err.message);
      if (tooBig && toBlock - fromBlock > 100) {
        var mid = Math.floor((fromBlock + toBlock) / 2);
        var a = await getLogsChunk(chain, topics, fromBlock, mid, signal, contract);
        var b = await getLogsChunk(chain, topics, mid + 1, toBlock, signal, contract);
        return (a || []).concat(b || []);
      }
      throw err;
    }
  }

  /**
   * 并发扫描 [fromBlock, toBlock]，每片 safeChunk 块
   *  contract: 单个地址或地址数组（公共 RPC 要求 eth_getLogs 必须带 address）
   *  errs: 收集失败分片；返回 { total, failed }
   */
  async function getLogsInRange(chain, topics, fromBlock, toBlock, safeChunk, signal, out, contract, errs) {
    if (toBlock < fromBlock) return { total: 0, failed: 0 };
    var ranges = [];
    for (var cur = fromBlock; cur <= toBlock; cur += safeChunk) {
      ranges.push([cur, Math.min(cur + safeChunk - 1, toBlock)]);
    }
    var pool = U.createPool(4, signal);
    var failed = 0;
    await Promise.all(ranges.map(function (r) {
      return pool(async function () {
        if (signal && signal.cancelled) return;
        try {
          var logs = await getLogsChunk(chain, topics, r[0], r[1], signal, contract);
          (logs || []).forEach(function (l) { out.push(l); });
        } catch (e) {
          failed++;
          if (errs) errs.push(e); else throw e;
        }
      });
    }));
    return { total: ranges.length, failed: failed };
  }

  /** 过滤 Transfer 事件 topic[0]，避免把 Approve 等误读为 Transfer */
  function isTransferLog(log) {
    return log && Array.isArray(log.topics) && log.topics.length >= 3 &&
      log.topics[0].toLowerCase() === TRANSFER_TOPIC.toLowerCase();
  }

  function parseAddrFromTopic(t) {
    if (!t) return '';
    return '0x' + t.replace(/^0x/, '').slice(24); // topics 前 24 字节是 0
  }

  function parseTransferLog(log) {
    if (!isTransferLog(log)) return null;
    var from = parseAddrFromTopic(log.topics[1]);
    var to = parseAddrFromTopic(log.topics[2]);
    var value = hexToNum(log.data);
    return {
      contract: log.address,
      from: from,
      to: to,
      value: value,          // 原始 uint256 数值（BigInt→Number）
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: Number(log.blockNumber),
      blockHash: log.blockHash
    };
  }

  function txTimestamp(tx, chain, blockCache) {
    if (!tx || !tx.blockNumber) return null;
    var bn = Number(tx.blockNumber);
    if (blockCache[bn]) return blockCache[bn].timestamp;
    return null;
  }

  /**
   * 批量拿 block 时间戳，放到 blockCache
   * 只抓已用到的 block（从 logs 中收集），避免全量扫
   */
  async function enrichBlockTimestamps(chain, logs, signal) {
    var blockNums = Object.create(null);
    logs.forEach(function (l) { if (l.blockNumber != null) blockNums[l.blockNumber] = 1; });
    var cache = {};
    var nums = Object.keys(blockNums).map(Number).sort(function (a, b) { return a - b; });

    // 最多并发 3 个（公共 RPC 限流）
    var pool = U.createPool(3, signal);
    await Promise.all(nums.slice(0, 500).map(function (bn) {
      return pool(async function () {
        if (signal && signal.cancelled) return;
        try {
          var block = await rpcCall(chain, 'eth_getBlockByNumber', [hexBlock(bn), false], signal);
          if (block) cache[bn] = { timestamp: Number(block.timestamp) * 1000 };
        } catch (e) { /* ignore */ }
      });
    }));
    return cache;
  }

  /**
   * 主入口：给定地址 + 方向，返回标准 transfer 列表（与 blockscout 格式一致）
   * @param direction: 'from'（我是转出方）或 'to'（我是转入方）
   */
  /** 备用方案：eth_getLogs 扫块（公共节点只能回溯约 1 天） */
  async function scanTransfers(chain, addr, direction, cfg, signal) {
    addr = String(addr || '').trim().toLowerCase();
    var now = Date.now();
    var currentBlock = await blockNumber(chain, signal);

    var days = cfg.days && cfg.days > 0 ? cfg.days : 30; // BSC 默认回查 30 天
    // 免费公共节点只能回溯约 30 天（约 600 万块），更早的数据需要付费归档节点
    if (days > 30) days = 30;
    // 出块间隔随升级变化（当前约 0.45 秒 ≈ 19 万块/天），必须动态估算
    var lookbackBlocks = Math.floor(days * await blocksPerDay(chain, signal));
    var fromBlock = Math.max(0, currentBlock - lookbackBlocks);
    var toBlock = currentBlock;

    // 构造 topics
    // 所有稳定币：BSC 的 top 稳定币合约列表
    var scKeys = Object.keys(chain.stablecoins);
    // 用户勾选的币种；未选（或全选）时使用全部白名单
    var allContractAddresses = (cfg.tokens && cfg.tokens.length)
      ? cfg.tokens.map(function (t) { return String(t).toLowerCase(); })
      : scKeys.slice();
    var topics = [TRANSFER_TOPIC];
    if (direction === 'from') {
      topics.push(padAddrHex(addr));      // topics[1] = from
      topics.push(null);                  // topics[2] = to (any)
    } else {
      topics.push(null);                  // topics[1] = from (any)
      topics.push(padAddrHex(addr));      // topics[2] = to
    }

    // address 传数组，一次请求即可覆盖全部白名单合约；PublicNode 单次上限 10000 块
    var results = [];
    var out = [];
    var errs = [];
    var stat = await getLogsInRange(chain, topics.slice(), fromBlock, toBlock, 10000, signal, out, allContractAddresses, errs);
    if (stat.total && stat.failed === stat.total) {
      throw new Error('BSC 节点查询失败：' + (errs[0] ? errs[0].message : '网络异常') + '，请稍后重试');
    }
    if (stat.failed) {
      console.warn('BSC 有 ' + stat.failed + '/' + stat.total + ' 个区块段查询失败，结果可能不完整');
    }
    out.forEach(function (log) {
      var parsed = parseTransferLog(log);
      if (parsed) results.push(parsed);
    });

    // 过滤：只保留 contract 在白名单内的
    var whitelist = Object.create(null);
    allContractAddresses.forEach(function (c) { whitelist[c] = 1; });
    results = results.filter(function (r) { return whitelist[r.contract.toLowerCase()]; });

    // 按块号 + logIndex 排序，取最新的 N 笔
    results.sort(function (a, b) {
      if (b.blockNumber !== a.blockNumber) return b.blockNumber - a.blockNumber;
      return Number(b.logIndex || 0) - Number(a.logIndex || 0);
    });
    // 按币种分别截断，避免高频币把其它币种的记录挤掉
    var perTokenCount = Object.create(null);
    var capped = [];
    var limitPerToken = cfg.limit || 30;
    results.forEach(function (r) {
      var k = r.contract.toLowerCase();
      perTokenCount[k] = (perTokenCount[k] || 0) + 1;
      if (perTokenCount[k] <= limitPerToken) capped.push(r);
    });
    results = capped;

    // 补充时间戳
    var blockCache = await enrichBlockTimestamps(chain, results, signal);

    // 转为和 blockscout 一致的 transfer 格式
    return results.map(function (r) {
      var sc = chain.stablecoins[r.contract.toLowerCase()] || { symbol: 'UNKNOWN', decimals: 18 };
      var human = toHuman(r.value, sc.decimals);
      return {
        kind: 'token',
        assetId: r.contract.toLowerCase(),
        symbol: sc.symbol,
        decimals: Number(sc.decimals),
        value: human,
        from: r.from,
        to: r.to,
        hash: r.txHash,
        logIndex: Number(r.logIndex || 0),
        ts: (blockCache[r.blockNumber] && blockCache[r.blockNumber].timestamp) || 0,
        status: 'ok',
        fromMeta: null,
        toMeta: null
      };
    }).filter(function (t) { return t.value > 0; });
  }

  /* ---------------- 索引接口（首选：免扫块，支持全历史） ---------------- */

  // 索引接口做缓存 + 轻量限速 + 额度受限时退避重试
  var IDX_GAP = 120;
  var idxLastAt = 0;
  var idxCache = Object.create(null);

  async function indexerCall(chain, method, params, signal) {
    if (signal && signal.cancelled) throw new Error('已取消');
    var url = chain.indexer;
    if (!url) throw new Error('未配置 BSC 索引接口');
    var key = method + ':' + JSON.stringify(params);
    if (idxCache[key]) return idxCache[key];

    var lastErr = null;
    for (var attempt = 0; attempt < 4; attempt++) {
      if (signal && signal.cancelled) throw new Error('已取消');
      var gap = IDX_GAP - (Date.now() - idxLastAt);
      if (gap > 0) await U.sleep(gap);
      idxLastAt = Date.now();

      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, 20000);
      try {
        var resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', method: method, params: params, id: Date.now() }),
          signal: controller.signal
        });
        clearTimeout(timer);
        var data = await resp.json();
        if (data && data.error) {
          var msg = data.error.message || '索引接口错误';
          if (/usage limit|rate|too many|exceed/i.test(msg)) {
            lastErr = new Error('索引接口额度受限');
            await U.sleep(5000 * (attempt + 1));
            continue;
          }
          throw new Error(msg);
        }
        idxCache[key] = data && data.result;
        return data && data.result;
      } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') { lastErr = new Error('索引接口超时'); continue; }
        if (/额度受限/.test(err.message)) { lastErr = err; continue; }
        throw err;
      }
    }
    throw lastErr || new Error('索引接口额度已用尽，请稍后重试');
  }

  /** 用 nr_getAssetTransfers 拉取地址的 ERC-20 转账（全历史 + 服务端过滤） */
  async function fetchTransfersIndexed(chain, addr, direction, cfg, signal) {
    var tokens = (cfg.tokens && cfg.tokens.length ? cfg.tokens : Object.keys(chain.stablecoins))
      .map(function (t) { return String(t).toLowerCase(); });
    var tokenSet = Object.create(null);
    tokens.forEach(function (t) { tokenSet[t] = 1; });

    var cutoff = cfg.days > 0 ? Date.now() - cfg.days * 86400000 : 0;
    var perLimit = cfg.limit || 30;
    var counts = Object.create(null);
    var out = [];
    var pageKey = null;
    var pages = 0;
    var MAX_PAGES = 15;          // 每页实际约 10 条，最多取 150 笔

    while (pages < MAX_PAGES) {
      if (signal && signal.cancelled) throw new Error('已取消');
      // 注意：contractAddresses 传多个地址时服务端会返回空，因此不传，改为本地按白名单过滤
      var p = {
        category: ['20'],
        size: 50,
        withMetadata: true,
        order: 'desc'            // 从新到旧（ascendingOrder 参数会被忽略）
      };
      if (pageKey) p.pageKey = pageKey; else p.page = 1;
      if (direction === 'from') p.fromAddress = addr; else p.toAddress = addr;

      var res = await indexerCall(chain, 'nr_getAssetTransfers', [p], signal);
      var list = (res && res.transfers) || [];
      if (!list.length) break;

      var reachedOld = false;
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        var ts = Number(t.blockTimeStamp || 0) * 1000;
        if (cutoff && ts && ts < cutoff) { reachedOld = true; break; }
        var contract = String(t.contractAddress || '').toLowerCase();
        if (!tokenSet[contract]) continue;
        var sc = chain.stablecoins[contract];
        if (!sc) continue;
        counts[contract] = (counts[contract] || 0) + 1;
        if (counts[contract] > perLimit) continue;
        out.push({
          kind: 'token',
          assetId: contract,
          symbol: sc.symbol,
          decimals: Number(sc.decimals),
          value: toHuman(t.value, sc.decimals),
          from: String(t.from || '').toLowerCase(),
          to: String(t.to || '').toLowerCase(),
          hash: t.hash,
          logIndex: null,
          ts: ts,
          status: Number(t.receiptsStatus) === 1 ? 'ok' : 'fail',
          fromMeta: null,
          toMeta: null
        });
      }

      pages++;
      pageKey = res.pageKey;
      if (!pageKey || reachedOld) break;
      var allCapped = tokens.every(function (c) { return (counts[c] || 0) >= perLimit; });
      if (allCapped) break;
    }
    return out;
  }

  /**
   * 主入口：优先走索引接口；失败时回退到 getLogs 扫块（公共节点仅能回溯约 1 天）
   */
  async function fetchTransfers(chain, addr, direction, cfg, signal) {
    addr = String(addr || '').trim().toLowerCase();
    if (chain.indexer) {
      try {
        return await fetchTransfersIndexed(chain, addr, direction, cfg, signal);
      } catch (e) {
        if (signal && signal.cancelled) throw e;
        console.warn('BSC 索引接口不可用，回退到区块扫描：' + e.message);
        var fb = Object.assign({}, cfg, { days: Math.min(cfg.days || 1, 1) });
        var fbList = await scanTransfers(chain, addr, direction, fb, signal);
        // 扫描也拿不到数据时直接报错，避免把"额度用尽"显示成"没有记录"
        if (!fbList.length) throw new Error('BSC 数据源暂不可用：' + e.message);
        return fbList;
      }
    }
    return await scanTransfers(chain, addr, direction, cfg, signal);
  }

  async function resolveAddress(chain, input) {
    var q = String(input || '').trim().toLowerCase();
    if (/^0x[0-9a-f]{40}$/.test(q)) return q;
    throw new Error('BSC 未配置标签搜索 API，请直接输入 0x 地址');
  }

  FT.bscApi = {
    fetchTransfers: fetchTransfers,
    resolveAddress: resolveAddress,
    rpcCall: rpcCall,
    blockNumber: blockNumber
  };
})(window);
