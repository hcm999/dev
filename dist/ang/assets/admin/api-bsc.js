// ============ 管理端链上接口：配置 / ABI / RPC / 合约查询 ============

// ================================================================
// 配置
// ================================================================
const CONFIG = {
    CONTRACT: "0x220cc4a150df778599f39c3de3825ffb3170908b",
    ANG_TOKEN: "0x87ca5fb0656a51a183e238d66fdec33ad64c2095",
    USDT:      "0x55d398326f99059ff775485246999027b3197955",
    LP_PAIR:   "0xc247affb4634629f9478d737f256c1f7c0468164",

    MAX_ADDRESSES: 50000,
    BATCH_SIZE: 20,
    SCAN_CONCURRENCY: 3,
    STORAGE_KEY: 'angStakeData_v1',

    API_BASE: '/api',
    PROJECT_ID: 'ang',
    ADMIN_TOKEN: 'ang-admin-2025-xK9mN2pQ7vL4bR8jH3fT6yW1sA5cD0eZ',
};

const DURATION_2  = 2  * 24 * 3600;
const DURATION_7  = 7  * 24 * 3600;
const DURATION_15 = 15 * 24 * 3600;
const DURATION_30 = 30 * 24 * 3600;

const BSC_NODES = [
    'https://bsc-rpc.publicnode.com',
    'https://bsc-dataseed.bnbchain.org',
    'https://bsc-dataseed1.defibit.io',
    'https://bsc-dataseed1.ninicoin.io',
    'https://bsc-dataseed1.binance.org',
    'https://rpc.ankr.com/bsc',
];

// ================================================================
// 全局状态
// ================================================================
let provider, stakingContract, angTokenContract;
let isQuerying = false, failedAddresses = [];
let queryResults = [], allStakeRecords = [];
let filteredResults = [];
let dailyStartHour = 8;   // 结算口径：8=北京8点(UTC0)，0=北京0点(UTC16)
let trendRange = 15;           // 每日趋势默认 15 天
let expiryRange = 31;          // 未来每日到期默认 30 天
let addressTrendRange = 15;    // 每日地址趋势默认 15 天
let dailyStatsRange = 30;      // 每日统计显示范围：30/90/0=全部
let calendarWallData = new Map();
let calendarCursor = '', calendarSelectedDate = '', calendarToday = '';
let calendarRangeStart = '', calendarRangeEnd = '';
let stats = {
    totalStaked: 0, activeStaked: 0,
    staked15d: 0, staked30d: 0,
    unlock2d: 0, unlock7d: 0, unlock15d: 0,
    unlock2dP: 0, unlock7dP: 0, unlock15dP: 0, unlock30dP: 0,   // ← 新增：本金口径
    lpBalance: 0, lpAngReserve: 0, totalOrders: 0,
    protectionActive: false, protectionRatio: 1,
    historicalHighReserve: 0, triggerReserve: 0,   // 新增
};
let trendChart, unlockChart, expiryChart, addressTrendChart, cashflowChart;

let uploadedMaxId = 0;
let uploadedActiveIds = new Set();
let currentReportText = '';

function formatEther(wei) {
    try { return parseFloat(ethers.formatUnits(wei, 18)).toFixed(2); } catch { return "0.00"; }
}

function sleep(ms) { return new Promise(r=>setTimeout(r,ms)); }

function dedupeAddresses(text) {
    const rawAddrs = text.split('\n').map(l => l.trim()).filter(l => l.startsWith('0x') && l.length === 42);
    const seen = new Set();
    const addresses = [];
    for (const a of rawAddrs) {
        const k = a.toLowerCase();
        if (!seen.has(k)) { seen.add(k); addresses.push(a); }
    }
    return { addresses, raw: rawAddrs, removed: rawAddrs.length - addresses.length };
}

// ================================================================
// ABI
// ================================================================
const STAKING_ABI = [
    "function stakeCount(address user) view returns (uint256)",
    "function orderInfo(address user, uint256 index) view returns (tuple(uint64 orderId, uint40 stakeTime, uint40 unstakeTime, uint160 amount, uint8 periodDays, bool unstaked, bool restaked, bool profitClaimed, bool profitExpired, bool protectionEligible) record, uint256 maturityTime, uint256 totalProfitUSDT, bool canUnstake, bool canRestake, bool restakeExpired, uint256 currentProtectionGrossPayout, uint256 currentUserPrincipalPayout, uint256 currentBackstopPayout)",
    "function totalProfitOf(address user, uint256 index) view returns (uint256)",
    "function staticProfitOf(address user, uint256 index) view returns (uint256)",
    "function pendingUsdtProfitOfOrder(uint256 orderId) view returns (uint256)",
    "function pendingAngProfitOfOrder(uint256 orderId) view returns (uint256)",

    "function nextOrderId() view returns (uint256)",
    "function totalActivePrincipal() view returns (uint256)",
    "function activePrincipalOf(address user) view returns (uint256)",
    "function protectionEligiblePrincipal() view returns (uint256)",

    "function historicalHighReserve() view returns (uint256)",
    "function protectionActive() view returns (bool)",
    "function protectionRatioE18() view returns (uint256)",
    "function protectionRound() view returns (uint256)",
    "function protectionSnapshotReserve() view returns (uint256)",
    "function protectionUnpaidUSDT() view returns (uint256)",
    "function protectionPaidUSDT() view returns (uint256)",
    "function firstProtectionTriggered() view returns (bool)",
    "function firstProtectionCutoffOrderId() view returns (uint256)",
    "function manualBackstopMode() view returns (bool)",

    "function PERIOD_15() view returns (uint8)",
    "function PERIOD_30() view returns (uint8)",
    "function DAILY_RATE_15_BPS() view returns (uint256)",
    "function DAILY_RATE_30_BPS() view returns (uint256)",
    "function ANG() view returns (address)",
    "function USDT() view returns (address)",
"event Staked(address indexed user, uint256 indexed orderId, uint256 indexed index, uint256 amount, uint8 periodDays, uint256 maturityTime)",
"event PrincipalRedeemed(address indexed user, uint256 indexed orderId, uint256 indexed index, uint256 principal, uint256 protectionGrossPayout, uint256 userPrincipalPaid, uint256 backstopPaid, bool protectionRedeem, uint256 protectionRound, uint256 protectionRatioE18, uint256 usedAng)",
"event ProfitClaimed(address indexed user, uint256 indexed orderId, uint256 indexed index, uint256 totalProfitUSDT, uint256 staticProfitUSDTValue, uint256 userUSDT, uint256 userANG, uint256 systemUSDT, uint256 usedAngForUSDT)",
"event ProfitPreparedOnUnstake(address indexed user, uint256 indexed orderId, uint256 userUSDT, uint256 userANG)",
"event OrderProfitExpired(address indexed user, uint256 indexed orderId, uint256 releasedANG)",
"event NodeRewardPaidOnRestake(address indexed user, uint256 indexed orderId, uint256 nodeUSDT)"
];

const ANG_TOKEN_ABI = [
    "function lpUsdtReserve() view returns (uint256)",
    "function lpAngReserve() view returns (uint256)",
    "function balanceOf(address) view returns (uint256)",
    "function decimals() view returns (uint8)",
];

// ================================================================
// 订单解析（ANG 专用）
// ================================================================

function parseOrderInfo(addr, index, res) {
    const r = res.record || res[0];
    const maturityTime = res.maturityTime ?? res[1];
    const totalProfit = res.totalProfitUSDT ?? res[2];
    const canUnstake = res.canUnstake ?? res[3];
    const canRestake = res.canRestake ?? res[4];
    const restakeExpired = res.restakeExpired ?? res[5];
    const gross = res.currentProtectionGrossPayout ?? res[6];
    const userPay = res.currentUserPrincipalPayout ?? res[7];
    const backstop = res.currentBackstopPayout ?? res[8];

    const amount    = parseFloat(ethers.formatUnits(r.amount, 18));
    const totalP    = parseFloat(ethers.formatUnits(totalProfit, 18));
    const staticP   = totalP * 0.4;
    const grossNum  = parseFloat(ethers.formatUnits(gross, 18));
    const userPayNum = parseFloat(ethers.formatUnits(userPay, 18));
    const backstopNum = parseFloat(ethers.formatUnits(backstop, 18));

    const period = Number(r.periodDays);
    const nowSec = Math.floor(Date.now() / 1000);
    const maturitySec = Number(maturityTime);

    let status;
    if (!r.unstaked) {
        status = maturitySec <= nowSec ? 'matured' : 'active';
    } else if (r.restaked) {
        status = 'restaked';
    } else if (r.profitExpired) {
        status = 'expired';
    } else if (r.profitClaimed) {
        status = 'settled';
    } else {
        status = 'redeemed';
    }

    return {
        address: addr.toLowerCase(),
        index,
        orderId: Number(r.orderId),
        amount,
        profit: totalP,
        staticProfit: staticP,
        amountWithProfit: amount + totalP,
        stakeTime: Number(r.stakeTime),
        unstakeTime: Number(r.unstakeTime),
        unlockTime: maturitySec,
        product: period === 15 ? 0 : 1,
        productText: period === 15 ? '15天' : '30天',
        status,
        isActive: status === 'active' || status === 'matured',
        isRedeemed: ['redeemed','restaked','expired','settled'].includes(status),
        isRestaked: status === 'restaked',
        isExpired: status === 'expired',
        canUnstake: Boolean(canUnstake),
        canRestake: Boolean(canRestake),
        restakeExpired: Boolean(restakeExpired),
        protectionEligible: Boolean(r.protectionEligible),
        currentProtectionGrossPayout: grossNum,
        currentUserPrincipalPayout: userPayNum,
        currentBackstopPayout: backstopNum,
        redeemedAt: Number(r.unstakeTime),
        previousOrderId: 0,
        reinvestedToOrderId: 0,
    };
}

async function fetchAddressOrders(addr, p = provider) {
    const c = new ethers.Contract(CONFIG.CONTRACT, STAKING_ABI, p);
    let n = 0;
    try { n = Number(await c.stakeCount(addr)); } catch { return []; }
    if (n === 0) return [];

    const results = await Promise.allSettled(
        Array.from({ length: n }, (_, i) => c.orderInfo(addr, i))
    );
    const records = [];
    for (let i = 0; i < n; i++) {
        const r = results[i];
        if (r.status === 'fulfilled') {
            try { records.push(parseOrderInfo(addr, i, r.value)); } catch(e) { /* skip */ }
        }
    }
    return records;
}

async function queryAddress(address, now, cachedByUser = null) {
    const key = address.toLowerCase();
    const result = { address: key, success: false, orders: [], count: 0 };
    try {
        let orders;
        if (cachedByUser && cachedByUser.has(key)) {
            orders = cachedByUser.get(key);
        } else {
            orders = await fetchAddressOrders(key);
        }
        result.orders = orders;
        result.count = orders.length;
        result.success = true;
    } catch (e) {
        result.error = e.message;
        failedAddresses.push(address);
        addLog(`❌ ${shorten(address)}: ${e.message}`, 'err');
    }
    return result;
}

async function fullQuery() {
    if(isQuerying || !stakingContract) return;
    const text = document.getElementById('addressList').value;
    const { addresses, removed } = dedupeAddresses(text);

    if (addresses.length === 0) {
        alert('⚠️ ANG 合约没有全局订单索引，必须填写地址列表才能查询。\n请从链上导出地址后粘贴到输入框。');
        return;
    }
    if (addresses.length > CONFIG.MAX_ADDRESSES) {
        alert(`地址数超限（上限 ${CONFIG.MAX_ADDRESSES}）`); return;
    }
    if (removed > 0) addLog(`⚠️ 去重 ${removed} 个重复地址`, 'info');

    isQuerying = true;
    failedAddresses = [];
    queryResults = [];
    allStakeRecords = [];

    document.getElementById('progressContainer').style.display = 'block';
    document.getElementById('diagAddressCount').innerText = addresses.length;
    addLog(`🔄 开始查询 ${addresses.length} 个地址（ANG 无全量扫描）...`, 'info');

    const now = Math.floor(Date.now() / 1000);
    let processed = 0;
    const qSeen = new Set(), aSeen = new Set();

    for (let i = 0; i < addresses.length; i += CONFIG.BATCH_SIZE) {
        const batch = addresses.slice(i, i + CONFIG.BATCH_SIZE);
        const results = await Promise.all(batch.map(a => queryAddress(a, now)));

        for (const r of results) {
            if (!r.success) continue;
            for (const o of r.orders) {
                const k = o.address + '_' + o.orderId;
                if (o.isActive && !qSeen.has(k)) { qSeen.add(k); queryResults.push(o); }
                if (!aSeen.has(k)) { aSeen.add(k); allStakeRecords.push(o); }
            }
        }

        processed += batch.length;
        const pct = Math.round(processed / addresses.length * 100);
        document.getElementById('progressFill').style.width = pct + '%';
        document.getElementById('progressText').innerHTML =
            `查询 ${processed}/${addresses.length}，活跃 ${queryResults.length} 条`;
        if (i + CONFIG.BATCH_SIZE < addresses.length) await sleep(80);
    }

    calcStatsFromRecords();
    document.getElementById('diagRecordCount').innerText = queryResults.length;
    addLog(`✅ 完成：活跃 ${queryResults.length} / 历史 ${allStakeRecords.length}`, 'ok');

    document.getElementById('progressFill').style.width = '100%';
    document.getElementById('progressText').innerHTML = `✅ 完成，活跃 ${queryResults.length} 条`;
    document.getElementById('progressText').style.color = '#22c55e';

    await fetchLPBalance();
    renderProtectionPanel();
    updateStats();
    saveToStorage();
    applyFilters();
    updateDailyStats();
    updateAllCharts();
    updateLeaderboard();
    renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();

    setTimeout(() => {
        document.getElementById('progressContainer').style.display = 'none';
        document.getElementById('progressText').style.color = '#3b82f6';
        isQuerying = false;
    }, 2000);
}

// ================================================================
// 事件增量同步（按 logs 扫地址，告别每次下载全量地址）
// ================================================================
const SCAN_CONFIG = {
    BLOCK_CHUNK: 5000,   // getLogs 每次跨度；节点偶尔 502 会自动重试
    BLOCK_KEY: 'angLastSyncedBlock_v1',
    RETRY: 4,
};

function _getSyncBlock() {
    return parseInt(localStorage.getItem(SCAN_CONFIG.BLOCK_KEY) || '0');
}

function _setSyncBlock(n) {
    localStorage.setItem(SCAN_CONFIG.BLOCK_KEY, String(n));
    _refreshSyncBlockDisplay();
}

function _refreshSyncBlockDisplay() {
    const el = document.getElementById('diagSyncBlock');
    if (!el) return;
    const b = _getSyncBlock();
    el.innerText = b > 0 ? String(b) : '未初始化';
    el.className = 'diag-value ' + (b > 0 ? 'ok' : 'warn');
}

function _buildAddressTopicMap(iface) {
    const map = new Map();
    for (const frag of Object.values(iface.fragments)) {
        if (frag.type !== 'event') continue;
        const positions = [];
        let idx = 0;                                  // 第几个 indexed 参数
        for (const inp of frag.inputs) {
            if (inp.indexed) {
                if (inp.type === 'address') positions.push(idx);
                idx++;
            }
        }
        if (positions.length) map.set(frag.topicHash, positions);
    }
    return map;
}

async function _findBlockByTimestamp(targetTs) {
    const latest = await provider.getBlockNumber();
    let lo = 0, hi = latest;
    while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        try {
            const b = await provider.getBlock(mid);
            if (!b || b.timestamp < targetTs) lo = mid + 1;
            else hi = mid;
        } catch { hi = mid; }
    }
    return lo;
}

async function _scanLogsForAddresses(fromBlock, toBlock, addrTopicMap, onProgress) {
    const addrSet = new Set();
    const total = toBlock - fromBlock + 1;
    const totalChunks = Math.ceil(total / SCAN_CONFIG.BLOCK_CHUNK);
    let done = 0, chunkIdx = 0, failedAt = 0;
    for (let s = fromBlock; s <= toBlock; s += SCAN_CONFIG.BLOCK_CHUNK) {
        const e = Math.min(s + SCAN_CONFIG.BLOCK_CHUNK - 1, toBlock);
        let logs = null;
        for (let retry = 0; retry < SCAN_CONFIG.RETRY && !logs; retry++) {
            try {
                logs = await provider.getLogs({ address: CONFIG.CONTRACT, fromBlock: s, toBlock: e });
            } catch (err) {
                if (retry === SCAN_CONFIG.RETRY - 1) {
                    addLog(`❌ 扫描 ${s}-${e} 失败: ${err.message}`, 'err');
                    if (!failedAt) failedAt = s;
                } else {
                    await sleep(500 * (retry + 1));
                }
            }
        }
        if (logs) {
            for (const log of logs) {
                const positions = addrTopicMap.get(log.topics[0]);
                if (!positions) continue;
                for (const p of positions) {
                    const t = log.topics[p + 1];
                    if (!t || t.length !== 66) continue;
                    const addr = ('0x' + t.slice(26)).toLowerCase();
                    if (addr === '0x0000000000000000000000000000000000000000') continue;
                    addrSet.add(addr);
                }
            }
        }
        done += (e - s + 1);
        chunkIdx += 1;
        if (onProgress) onProgress(done, total, addrSet.size, chunkIdx, totalChunks);
        await sleep(30);
    }
    return { addrSet, failedAt };
}

async function incrementalQuery() {
    if (isQuerying || !stakingContract) return;
    isQuerying = true;
    document.getElementById('progressContainer').style.display = 'block';
    document.getElementById('progressFill').style.width = '0%';

    try {
        const latestBlock = await provider.getBlockNumber();
        let lastSynced = _getSyncBlock();

        // 首次启用：给用户选择起点
        if (lastSynced === 0) {
            if (allStakeRecords.length > 0) {
                const ok = confirm(
                    `首次启用「事件增量同步」\n\n` +
                    `本地已有 ${allStakeRecords.length} 条记录，无需重新下载地址清单。\n\n` +
                    `建议直接把同步起点设为最新区块 ${latestBlock}，\n` +
                    `之后每次点「增量更新」只处理新增区块（几秒完成）。\n\n` +
                    `✅ 确定 = 从最新区块开始（推荐）\n` +
                    `❌ 取消 = 从本地最早订单往回扫描（较慢）`
                );
                if (ok) {
                    _setSyncBlock(latestBlock);
                    addLog(`✅ 事件同步起点已设为区块 ${latestBlock}`, 'ok');
                    alert(`✅ 首次启用完成！\n同步起点: ${latestBlock}\n今后「增量更新」只扫新增区块。`);
                    document.getElementById('progressContainer').style.display = 'none';
                    isQuerying = false;
                    return;
                }
                const times = allStakeRecords.map(r => r.stakeTime).filter(t => t > 0);
                const minTs = times.length ? Math.min(...times) : Math.floor(Date.now() / 1000) - 90 * 86400;
                addLog('🕰️ 反查最早订单时间对应区块...', 'info');
                lastSynced = Math.max(0, (await _findBlockByTimestamp(minTs)) - 1);
            } else {
                const ok = confirm(
                    `首次启用「事件增量同步」\n\n本地暂无数据。是否从最新区块 ${latestBlock} 开始？\n\n` +
                    `✅ 确定 = 从最新开始（推荐）\n❌ 取消 = 从最近 90 天开始扫描`
                );
                if (ok) {
                    _setSyncBlock(latestBlock);
                    addLog(`✅ 事件同步起点已设为区块 ${latestBlock}`, 'ok');
                    alert(`✅ 首次启用完成！\n同步起点: ${latestBlock}`);
                    document.getElementById('progressContainer').style.display = 'none';
                    isQuerying = false;
                    return;
                }
                lastSynced = Math.max(0, latestBlock - Math.floor(90 * 86400 / 3));
            }
        }

        if (lastSynced >= latestBlock) {
            addLog('✅ 已是最新，无新事件', 'ok');
            alert(`✅ 已同步到最新区块 ${latestBlock}，没有新事件。`);
            document.getElementById('progressContainer').style.display = 'none';
            isQuerying = false;
            return;
        }

        addLog(`🔍 事件扫描：区块 ${lastSynced + 1} → ${latestBlock}`, 'info');

        const addrTopicMap = _buildAddressTopicMap(stakingContract.interface);
        document.getElementById('progressText').innerHTML = '扫描区块事件...';

        const scanResult = await _scanLogsForAddresses(
            lastSynced + 1, latestBlock, addrTopicMap,
            (done, total, count, chunk, chunks) => {
                const pct = Math.round(done / total * 80);
                document.getElementById('progressFill').style.width = pct + '%';
                document.getElementById('progressText').innerHTML =
                    `扫描区块 ${done}/${total} (${chunk}/${chunks}) · 提取地址 ${count}`;
            }
        );
        const touched = scanResult.addrSet;
        const failedAt = scanResult.failedAt;

        addLog(`📥 事件涉及地址: ${touched.size} 个`, 'info');

        if (touched.size === 0) {
            const syncTo = failedAt > 0 ? Math.max(0, failedAt - 1) : latestBlock;
            _setSyncBlock(syncTo);
            if (failedAt > 0) addLog(`⚠️ 区块 ${failedAt} 起扫描失败，同步位置回退到 ${syncTo}`, 'err');
            else addLog(`✅ 无新事件，已同步到区块 ${latestBlock}`, 'ok');
            document.getElementById('progressFill').style.width = '100%';
            document.getElementById('progressText').innerHTML = '✅ 无新事件';
            document.getElementById('progressText').style.color = '#22c55e';
            setTimeout(() => {
                document.getElementById('progressContainer').style.display = 'none';
                document.getElementById('progressText').style.color = '#3b82f6';
                isQuerying = false;
            }, 1500);
            return;
        }

        // 合并：已有记录不动，只重查事件涉及的地址
        const merged = new Map();
        allStakeRecords.forEach(r => merged.set(r.address + '_' + r.orderId, r));

        const addrList = [...touched];
        const BATCH = 10;
        let processed = 0;
        for (let i = 0; i < addrList.length; i += BATCH) {
            const batch = addrList.slice(i, i + BATCH);
            await Promise.all(batch.map(async a => {
                try {
                    const fresh = await fetchAddressOrders(a);
                    for (const o of fresh) merged.set(o.address + '_' + o.orderId, o);
                } catch (e) { /* skip */ }
            }));
            processed += batch.length;
            const pct = 80 + Math.round(processed / addrList.length * 18);
            document.getElementById('progressFill').style.width = pct + '%';
            document.getElementById('progressText').innerHTML =
                `重查地址 ${processed}/${addrList.length} · 累计 ${merged.size} 条`;
            await sleep(30);
        }

        allStakeRecords = [...merged.values()];
        queryResults = allStakeRecords.filter(r => r.isActive || r.status === 'matured');

        // 关键：只有全部成功才推进；有失败段则回退到失败起点，下次增量会重扫
        const syncTo = failedAt > 0 ? Math.max(0, failedAt - 1) : latestBlock;
        _setSyncBlock(syncTo);
        if (failedAt > 0) {
            addLog(`⚠️ 区块 ${failedAt} 起扫描失败，同步位置回退到 ${syncTo}，下次增量会重扫`, 'err');
        }

        calcStatsFromRecords();
        document.getElementById('diagRecordCount').innerText = queryResults.length;
        updateStats();
        saveToStorage();
        applyFilters();
        updateDailyStats();
        updateAllCharts();
        updateLeaderboard();
        renderCashflow();
        renderRedeem();
        renderReinvest();
        renderExpired();
        await fetchLPBalance();
        renderProtectionPanel();

        document.getElementById('progressFill').style.width = '100%';
        document.getElementById('progressText').innerHTML = `✅ 完成：活跃 ${queryResults.length} 条`;
        document.getElementById('progressText').style.color = '#22c55e';
        addLog(`✅ 增量完成：涉及 ${touched.size} 地址，活跃 ${queryResults.length} / 历史 ${allStakeRecords.length}，同步至区块 ${latestBlock}`, 'ok');

        setTimeout(() => {
            document.getElementById('progressContainer').style.display = 'none';
            document.getElementById('progressText').style.color = '#3b82f6';
            isQuerying = false;
        }, 2000);

    } catch (e) {
        addLog('❌ 增量失败: ' + e.message, 'err');
        document.getElementById('progressContainer').style.display = 'none';
        isQuerying = false;
    }
}

async function fetchLPBalance() {
    if (!angTokenContract) {
        angTokenContract = new ethers.Contract(CONFIG.ANG_TOKEN, ANG_TOKEN_ABI, provider);
    }
    try {
        const [usdtRes, angRes] = await Promise.all([
            angTokenContract.lpUsdtReserve(),
            angTokenContract.lpAngReserve(),
        ]);
        const balance = parseFloat(ethers.formatUnits(usdtRes, 18));
        stats.lpBalance = balance;
        stats.lpAngReserve = parseFloat(ethers.formatUnits(angRes, 18));
        document.getElementById('diagLPBalance').innerText = balance.toFixed(2);
        document.getElementById('diagLPBalance').className = 'diag-value ok';
        document.getElementById('lpBalance').innerText = balance.toFixed(2);
        return balance;
    } catch (e) {
        document.getElementById('diagLPBalance').innerText = '读取失败';
        document.getElementById('diagLPBalance').className = 'diag-value err';
        return 0;
    }
}

async function renderProtectionPanel() {
    if (!stakingContract) return;
    try {
        const [active, round, high, ratio, unpaid, paid, manual, currentLp] = await Promise.all([
            stakingContract.protectionActive(),
            stakingContract.protectionRound(),
            stakingContract.historicalHighReserve(),
            stakingContract.protectionRatioE18(),
            stakingContract.protectionUnpaidUSDT(),
            stakingContract.protectionPaidUSDT(),
            stakingContract.manualBackstopMode(),
            angTokenContract.lpUsdtReserve(),
        ]);
        const highNum   = parseFloat(ethers.formatUnits(high, 18));
        const ratioNum  = parseFloat(ethers.formatUnits(ratio, 18));
        const current   = parseFloat(ethers.formatUnits(currentLp, 18));
        const trigger   = highNum * 0.4;

        stats.protectionActive = active;
        stats.protectionRatio = ratioNum;
        stats.historicalHighReserve = highNum;
        stats.triggerReserve = trigger;

        const set = (id, txt, cls) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.innerText = txt;
            el.className = 'diag-value ' + (cls || '');
        };
        set('ppActive', active ? '⚠️ 是' : '✅ 否', active ? 'err' : 'ok');
        set('ppRound', round.toString());
        set('ppHigh', highNum.toFixed(2) + ' USDT');
        set('ppCurrent', current.toFixed(2) + ' USDT', current <= trigger ? 'err' : 'ok');
        set('ppTrigger', trigger.toFixed(2) + ' USDT');
        set('ppRatio', (ratioNum * 100).toFixed(2) + '%', ratioNum < 1 ? 'warn' : 'ok');
        set('ppUnpaid', parseFloat(ethers.formatUnits(unpaid,18)).toFixed(2) + ' USDT');
        set('ppPaid', parseFloat(ethers.formatUnits(paid,18)).toFixed(2) + ' USDT');
        set('ppManual', manual ? '⚠️ 已激活' : '✅ 否', manual ? 'err' : 'ok');
        updateStats();   // ← 新增：用刚读到的阈值刷新可兑付金额
    } catch (e) {
        addLog('保护面板读取失败: ' + e.message, 'err');
    }
}

async function init() {
    const envEl = document.getElementById('diagEnv');
    if (location.protocol === 'file:') {
        envEl.innerText = 'file:// （本地测试，云端/白名单会 CORS）';
        envEl.className = 'diag-value warn';
    } else {
        envEl.innerText = location.protocol + '//' + location.host;
        envEl.className = 'diag-value ok';
    }

    let connected = false;
    for (const node of BSC_NODES) {
        try {
            provider = new ethers.JsonRpcProvider(node, undefined, {
                batchMaxCount: 20,
                batchStallTime: 20
            });
            await provider.getBlockNumber();
            stakingContract = new ethers.Contract(CONFIG.CONTRACT, STAKING_ABI, provider);
            angTokenContract = new ethers.Contract(CONFIG.ANG_TOKEN, ANG_TOKEN_ABI, provider);
            addLog(`✅ 连接成功: ${node}`, 'ok');
            document.getElementById('diagNode').innerText = node;
            document.getElementById('diagNode').className = 'diag-value ok';
            connected = true;
            break;
        } catch(e) { console.log('节点失败:', node); }
    }
    if(!connected) { alert('无法连接BSC，请刷新重试'); addLog('❌ 无法连接任何BSC节点', 'err'); return; }

    document.getElementById('devContractAddress').innerText = CONFIG.CONTRACT;
    document.getElementById('diagContract').innerText = CONFIG.CONTRACT;
    document.getElementById('diagContract').className = 'diag-value ok';

    document.getElementById('diagUSDT').innerText = CONFIG.USDT;
    document.getElementById('diagUSDT').className = 'diag-value ok';
    document.getElementById('diagDev').innerText = CONFIG.ANG_TOKEN;
    document.getElementById('diagDev').className = 'diag-value ok';
    document.getElementById('diagPair').innerText = CONFIG.LP_PAIR;
    document.getElementById('diagPair').className = 'diag-value ok';

    await fetchLPBalance();

    try {
        const nextId = await stakingContract.nextOrderId();
        stats.totalOrders = Number(nextId) - 1;
        document.getElementById('diagTotalOrders').innerText = stats.totalOrders;
        document.getElementById('diagTotalOrders').className = 'diag-value ok';
    } catch(e) {
        document.getElementById('diagTotalOrders').innerText = '读取失败';
    }

    renderProtectionPanel();

    document.getElementById('addressList').value = '';
    updateAddressCount();

    loadDailyStart();
    loadFromStorage();
    _refreshSyncBlockDisplay();

    try {
        const cursorRaw = localStorage.getItem('angUploadCursor_v1');
        if (cursorRaw) {
            const cursor = JSON.parse(cursorRaw);
            uploadedMaxId = Number(cursor.uploadedMaxId || 0);
            uploadedActiveIds = new Set(cursor.uploadedActiveIds || []);
        }
    } catch(e) {}

    applyFilters();
    updateStats();
    updateLeaderboard();

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
    document.getElementById('filterDate').value = todayStr;
    if (document.getElementById('cashflowDate')) document.getElementById('cashflowDate').value = todayStr;
    if (document.getElementById('redeemDate')) document.getElementById('redeemDate').value = todayStr;
    if (document.getElementById('reinvestDate')) document.getElementById('reinvestDate').value = todayStr;

    applyFilters();
    renderCashflow();
    renderRedeem();
    renderReinvest();
    renderExpired();

    loadWhitelist();
}

async function refreshLPPool() {
    addLog('🔄 正在刷新LP池余额...', 'info');
    await fetchLPBalance();
    updateStats();
    addLog('💰 LP池余额已刷新: ' + stats.lpBalance.toFixed(2) + ' USDT', 'ok');
    alert('✅ LP池余额已刷新: ' + stats.lpBalance.toFixed(2) + ' USDT');
}
