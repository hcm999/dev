/* 链上数据访问层：Blockscout 公共 API（免密钥 / 支持跨域） */
(function (global) {
  'use strict';
  var FT = global.FT = global.FT || {};
  var U = FT.util;

  var CHAINS = {
    eth:      { id: 'eth',      name: 'Ethereum',     symbol: 'ETH',  type: 'blockscout', etherscanId: 1,     base: 'https://eth.blockscout.com',        explorer: 'https://etherscan.io' },
    base:     { id: 'base',     name: 'Base',         symbol: 'ETH',  type: 'blockscout', base: 'https://base.blockscout.com',       explorer: 'https://base.blockscout.com' },
    arbitrum: { id: 'arbitrum', name: 'Arbitrum',     symbol: 'ETH',  type: 'blockscout', etherscanId: 42161, base: 'https://arbitrum.blockscout.com',   explorer: 'https://arbiscan.io' },
    optimism: { id: 'optimism', name: 'Optimism',     symbol: 'ETH',  type: 'blockscout', base: 'https://optimism.blockscout.com',   explorer: 'https://optimism.blockscout.com' },
    polygon:  { id: 'polygon',  name: 'Polygon',      symbol: 'POL',  type: 'blockscout', etherscanId: 137,   base: 'https://polygon.blockscout.com',    explorer: 'https://polygonscan.com' },
    gnosis:   { id: 'gnosis',   name: 'Gnosis',       symbol: 'xDAI', type: 'blockscout', base: 'https://gnosis.blockscout.com',     explorer: 'https://gnosis.blockscout.com' },
    zksync:   { id: 'zksync',   name: 'zkSync',       symbol: 'ETH',  type: 'blockscout', base: 'https://zksync.blockscout.com',     explorer: 'https://zksync.blockscout.com' }
  };
  // BSC 走公共 RPC，单独配置（有 3 层括号嵌套，放后面避免干扰 blockscout 风格）
  CHAINS.bsc = {
    id: 'bsc', name: 'BNB Smart Chain', symbol: 'BNB', type: 'rpc', explorer: 'https://bscscan.com',
    // PublicNode 两个节点免 Key 支持 eth_getLogs，且 CORS 开启；
    // 其他公共 RPC（Ankr 免费档 / 1RPC / Binance 官方）均不支持或限流
    rpcEndpoints: [
      // PublicNode：免 Key、额度大，可回溯约 30 天（约 600 万块），单次最多 10000 块
      'https://bsc-rpc.publicnode.com',
      'https://bsc.publicnode.com',
      // NodeReal 公共端点：支持更早的归档数据，但公共配额很小，仅作兜底
      'https://bsc-mainnet.nodereal.io/v1/48d1ec0c2e3a4ee0ae14fec02e54d52c'
    ],
    // NodeReal 索引接口：一次请求返回地址的全部代币转账（免扫块、带时间戳、支持全历史）
    indexer: 'https://bsc-mainnet.nodereal.io/v1/48d1ec0c2e3a4ee0ae14fec02e54d52c',
    // 稳定币映射，key 必须全部小写。
    // 每个地址都已用 eth_call(symbol/decimals) 在链上逐个校验通过，请勿凭猜测修改。
    stablecoins: {
      '0x55d398326f99059ff775485246999027b3197955': { symbol: 'USDT',  name: 'Tether USD',       decimals: 18 },
      '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': { symbol: 'USDC',  name: 'USD Coin',         decimals: 18 },
      '0xe9e7cea3dedca5984780bafc599bd69add087d56': { symbol: 'BUSD',  name: 'Binance USD',      decimals: 18 },
      '0x61a10e8556bed032ea176330e7f17d6a12a10000': { symbol: 'UUSD',  name: 'Unity USD',        decimals: 18 },
      '0x1730d85745e1d9da6b61cef5d101f3adf99f7e5c': { symbol: 'USD1',  name: 'World Liberty USD', decimals: 9 },
      '0x40af3827f39d0eacbf4a168f8d4ee67c121d11c9': { symbol: 'TUSD',  name: 'TrueUSD',          decimals: 18 },
      '0xd17479997f34dd9156deef8f95a52d81d265be9c': { symbol: 'USDD',  name: 'USDD',             decimals: 18 },
      '0xc5f0f7b66764f6ec8c8dff7ba683102295e16409': { symbol: 'FDUSD', name: 'First Digital USD', decimals: 18 },
      '0x1af3f329e8be154074d8769d1ffa4ee058b1dbc3': { symbol: 'DAI',   name: 'Dai Stablecoin',   decimals: 18 },
      '0x90c97f71e18723b0cf0dfa30ee176ab653e89f40': { symbol: 'FRAX',  name: 'Frax',             decimals: 18 }
    }
  };

  var MIN_GAP = 110;          // 请求最小间隔，避免触发限流
  var lastRequestAt = 0;

  function buildUrl(chain, path, params) {
    var url = chain.base + path;
    if (params) {
      var qs = Object.keys(params)
        .filter(function (k) { return params[k] !== undefined && params[k] !== null && params[k] !== ''; })
        .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); })
        .join('&');
      if (qs) url += (url.indexOf('?') > -1 ? '&' : '?') + qs;
    }
    return url;
  }

  function waitTurn() {
    var now = Date.now();
    var gap = MIN_GAP - (now - lastRequestAt);
    lastRequestAt = Math.max(now, lastRequestAt + MIN_GAP);
    return gap > 0 ? U.sleep(gap + Math.random() * 40) : Promise.resolve();
  }

  async function request(chain, path, params, signal) {
    var url = buildUrl(chain, path, params);
    var attempt = 0;
    while (true) {
      if (signal && signal.cancelled) throw new Error('已取消');
      await waitTurn();
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, 20000);
      try {
        var resp = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
        clearTimeout(timer);
        if (resp.status === 429) {
          if (attempt++ < 2) { await U.sleep(800 * attempt); continue; }
          throw new Error('请求过于频繁（429），请降低追踪层数后重试');
        }
        if (resp.status === 404) return null;
        if (!resp.ok) {
          if (resp.status >= 500 && attempt++ < 2) { await U.sleep(500 * attempt); continue; }
          throw new Error('接口返回 ' + resp.status);
        }
        return await resp.json();
      } catch (err) {
        clearTimeout(timer);
        if (err && err.name === 'AbortError') {
          if (signal && signal.cancelled) throw new Error('已取消');
          if (attempt++ < 2) continue;
          throw new Error('请求超时');
        }
        if (attempt++ < 2) { await U.sleep(400 * attempt); continue; }
        throw err;
      }
    }
  }

  /* 获取链上原生币价格（用于金额换算） */
  async function fetchCoinPrice(chain) {
    try {
      var data = await request(chain, '/api/v2/stats');
      return data && data.coin_price ? Number(data.coin_price) : 0;
    } catch (e) { return 0; }
  }

  /* 解析输入：地址或 ENS / 标签 */
  async function resolveAddress(chain, input) {
    // RPC 类型链（如 BSC）走独立实现
    if (chain.type === 'rpc') return FT.bscApi.resolveAddress(chain, input);
    var q = String(input || '').trim();
    if (U.isAddress(q)) return q;
    if (!q) throw new Error('请输入地址');
    var data = await request(chain, '/api/v2/search', { q: q });
    var items = (data && data.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].address_hash) return items[i].address_hash;
    }
    throw new Error('未找到匹配的地址：' + q);
  }

  function toHuman(raw, decimals) {
    if (raw == null || raw === '') return 0;
    var d = Number(decimals);
    if (!isFinite(d)) d = 18;
    try {
      var v = Number(raw) / Math.pow(10, d);
      return isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }

  function isSpamToken(token) {
    if (!token) return true;
    if (token.reputation && token.reputation !== 'ok') return true;
    var holders = token.holders_count != null ? Number(token.holders_count) : null;
    if (holders !== null && isFinite(holders) && holders < 40) return true;
    return false;
  }

  function metaOf(obj) {
    if (!obj || !obj.hash) return null;
    var tags = [];
    (obj.public_tags || []).forEach(function (t) { if (t && t.name) tags.push(t.name); });
    if (obj.metadata && obj.metadata.tags) {
      obj.metadata.tags.forEach(function (t) {
        if (t && t.name && tags.indexOf(t.name) === -1) tags.push(t.name);
      });
    }
    return {
      name: obj.name || null,
      ens: obj.ens_domain_name || null,
      isContract: !!obj.is_contract,
      isScam: !!obj.is_scam,
      tags: tags
    };
  }

  function normNative(item) {
    if (!item || !item.from || !item.to) return null;
    var val = toHuman(item.value, 18);
    if (!val) return null;
    return {
      kind: 'native',
      assetId: 'native',
      symbol: null,
      decimals: 18,
      value: val,
      from: item.from.hash,
      to: item.to.hash,
      hash: item.hash,
      logIndex: null,
      ts: item.timestamp ? Date.parse(item.timestamp) : 0,
      status: item.status,
      fromMeta: metaOf(item.from),
      toMeta: metaOf(item.to)
    };
  }

  function normToken(item) {
    if (!item || !item.from || !item.to || !item.total || !item.token) return null;
    if (isSpamToken(item.token)) return null;
    var token = item.token;
    var val = toHuman(item.total.value, token.decimals);
    if (!val) return null;
    var sym = token.symbol || U.shortAddr(token.address_hash, 4, 4);
    return {
      kind: 'token',
      assetId: (token.address_hash || sym).toLowerCase(),
      symbol: sym,
      decimals: Number(token.decimals || 18),
      value: val,
      from: item.from.hash,
      to: item.to.hash,
      hash: item.transaction_hash || item.tx_hash || '',
      logIndex: item.log_index != null ? item.log_index : null,
      ts: item.timestamp ? Date.parse(item.timestamp) : 0,
      status: 'ok',
      fromMeta: metaOf(item.from),
      toMeta: metaOf(item.to)
    };
  }

  function dedupe(list) {
    var seen = Object.create(null), out = [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t) continue;
      var key = (t.hash || '') + '|' + t.assetId + '|' + t.from + '|' + t.to + '|' + t.value;
      if (seen[key]) continue;
      seen[key] = 1;
      out.push(t);
    }
    return out;
  }

  /* ---------------- Etherscan V2（ETH / Arbitrum / Polygon，需免费 key） ---------------- */
  var ETHERSCAN_KEY = 'XD9STJAJN2H9P97IJ2Z4IX1H8YN6Y9BIJN';
  var ETHERSCAN_BASE = 'https://api.etherscan.io/v2/api';

  async function etherscanCall(chain, params, signal) {
    if (signal && signal.cancelled) throw new Error('已取消');
    var qs = Object.keys(params).map(function (k) {
      return k + '=' + encodeURIComponent(params[k]);
    }).join('&');
    var url = ETHERSCAN_BASE + '?chainid=' + chain.etherscanId + '&' + qs + '&apikey=' + ETHERSCAN_KEY;
    var resp = await fetch(url);
    var j = await resp.json();
    if (!j || String(j.status) === '0') {
      var msg = (j && j.result) || 'Etherscan 请求失败';
      if (/No transactions found|No records found/i.test(msg)) return [];
      throw new Error(msg);
    }
    return j.result || [];
  }

  /** tokentx 一次返回该地址全部代币转账（含双向），上限 1000 笔，服务端已按时间倒序 */
  async function fetchTransfersEtherscan(chain, addr, direction, cfg, signal) {
    var rows = await etherscanCall(chain, {
      module: 'account',
      action: 'tokentx',
      address: addr,
      page: 1,
      offset: 1000,
      sort: 'desc'
    }, signal);

    var lower = String(addr).toLowerCase();
    var cutoff = cfg.days > 0 ? Date.now() - cfg.days * 86400000 : 0;
    var limit = cfg.limit || 30;
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var t = rows[i];
      var from = String(t.from || '').toLowerCase();
      var to = String(t.to || '').toLowerCase();
      if (direction === 'from' ? from !== lower : to !== lower) continue;
      var ts = Number(t.timeStamp || 0) * 1000;
      if (cutoff && ts && ts < cutoff) break;      // 已倒序，可以直接结束
      var dec = Number(t.tokenDecimal || 18);
      var val = toHuman(t.value, dec);
      if (!val) continue;
      out.push({
        kind: 'token',
        assetId: String(t.contractAddress || '').toLowerCase(),
        symbol: t.tokenSymbol || U.shortAddr(t.contractAddress, 4, 4),
        decimals: dec,
        value: val,
        from: from,
        to: to,
        hash: t.hash || '',
        logIndex: t.logIndex != null ? Number(t.logIndex) : null,
        ts: ts,
        status: 'ok',
        fromMeta: null,
        toMeta: null
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * 抓取某地址在指定方向上的转账
   * direction: 'from' | 'to'
   */
  async function fetchTransfers(chain, addr, direction, cfg, signal) {
    // RPC 类型链（如 BSC）走独立实现
    if (chain.type === 'rpc') return dedupe(await FT.bscApi.fetchTransfers(chain, addr, direction, cfg, signal));
    // 有 Etherscan 免费 key 的链，优先用官方接口（更快、无 CORS 限流）
    if (chain.etherscanId && ETHERSCAN_KEY) {
      try {
        return dedupe(await fetchTransfersEtherscan(chain, addr, direction, cfg, signal));
      } catch (e) {
        console.warn(chain.name + ' Etherscan 接口失败，回退 Blockscout：' + e.message);
      }
    }
    var pages = Math.max(1, Math.min(3, cfg.pages || 1));
    var basePathTx = '/api/v2/addresses/' + addr + '/transactions';
    var basePathToken = '/api/v2/addresses/' + addr + '/token-transfers';
    var params = { filter: direction };
    var results = [];

    // 逐页串行翻页（下一页参数依赖上一页返回）
    var txParams = Object.assign({}, params);
    for (var i = 0; i < pages; i++) {
      var data = await request(chain, basePathTx, txParams, signal);
      if (!data || !data.items) break;
      (data.items || []).forEach(function (it) {
        results.push(normNative(it));
      });
      if (!data.next_page_params) break;
      txParams = Object.assign({}, params, data.next_page_params);
    }

    if (cfg.includeTokens) {
      var tokenParams = Object.assign({}, { filter: direction, type: 'ERC-20' });
      for (var j = 0; j < pages; j++) {
        var tdata = await request(chain, basePathToken, tokenParams, signal);
        if (!tdata || !tdata.items) break;
        (tdata.items || []).forEach(function (it) {
          results.push(normToken(it));
        });
        if (!tdata.next_page_params) break;
        tokenParams = Object.assign({}, { filter: direction, type: 'ERC-20' }, tdata.next_page_params);
      }
    }

    return dedupe(results);
  }

  /* 获取地址基础信息（标签、合约标识） */
  async function fetchAddressInfo(chain, addr, signal) {
    if (chain.type === 'rpc') return null;
    try {
      var data = await request(chain, '/api/v2/addresses/' + addr, null, signal);
      if (!data) return null;
      var tags = [];
      (data.public_tags || []).forEach(function (t) { if (t && t.name) tags.push(t.name); });
      (data.private_tags || []).forEach(function (t) { if (t && t.name) tags.push(t.name); });
      (data.metadata && data.metadata.tags ? data.metadata.tags : []).forEach(function (t) {
        if (t && t.name && tags.indexOf(t.name) === -1) tags.push(t.name);
      });
      return {
        addr: addr,
        name: data.name || null,
        ens: data.ens_domain_name || null,
        isContract: !!data.is_contract,
        isScam: !!data.is_scam,
        tags: tags,
        balance: data.coin_balance ? toHuman(data.coin_balance, 18) : 0
      };
    } catch (e) { return null; }
  }

  FT.api = {
    CHAINS: CHAINS,
    request: request,
    fetchCoinPrice: fetchCoinPrice,
    resolveAddress: resolveAddress,
    fetchTransfers: fetchTransfers,
    fetchAddressInfo: fetchAddressInfo
  };
})(window);
