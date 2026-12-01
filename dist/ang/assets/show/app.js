// ============ 展示端应用层：登录鉴权 / 云端数据 / 图表 / 事件绑定 ============

// ================================================================
// 配置
// ================================================================
const CONFIG = {
    API_BASE: '/api',
    DATA_PROJECT_ID: 'ang',
    AUTH_PROJECT_ID: 'dev',
    ACCESS_PASSWORD: 'dev-2025',
    STAKING_CONTRACT: '0x220cc4a150df778599f39c3de3825ffb3170908b',
    ANG_TOKEN: '0x87ca5fb0656a51a183e238d66fdec33ad64c2095',
    // 主节点换成 BNB Chain 官方最新节点
    BSC_RPC: 'https://bsc-dataseed.bnbchain.org',
    // 备用节点（按顺序重试）
    BSC_RPC_FALLBACKS: [
        'https://bsc-rpc.publicnode.com',
        'https://bsc-dataseed.binance.org/',
        'https://bsc-dataseed1.binance.org',
        'https://bsc-dataseed1.defibit.io',
        'https://bsc-dataseed1.ninicoin.io',
        'https://rpc.ankr.com/bsc',
    ],
};

let payInfo = {
    receiveWallet: '--',
    price: { SINGLE: 5, MONTHLY: 15 },
    duration: { SINGLE: 86400, MONTHLY: 2592000 },
    contact: { TG: '--', QQ: '3751235417' }
};

// ================================================================
// 全局状态
// ================================================================
let userAddress = null;
let accessPassword = CONFIG.ACCESS_PASSWORD;
let accessInfo = null;

let allStakeRecords = [];
let activeRecords = [];
let filteredResults = [];
let currentReportText = '';

let trendRange = 15;           // 每日趋势默认 15 天
let expiryRange = 31;          // 未来每日到期默认 31 天
let addressTrendRange = 15;    // 每日地址趋势默认 15 天
let dailyStatsRange = 30;      // 每日统计显示范围：30/90/0=全部
let calendarWallData = new Map();
let calendarCursor = '', calendarSelectedDate = '', calendarToday = '';
let calendarRangeStart = '', calendarRangeEnd = '';
let dailyStartHour = 8;   // 结算口径：8=北京8点(UTC0)，0=北京0点(UTC16)

let stats = {
    totalStaked: 0, activeStaked: 0,
    staked15d: 0, staked30d: 0,
    unlock2d: 0, unlock7d: 0, unlock15d: 0,
    unlock2dP: 0, unlock7dP: 0, unlock15dP: 0, unlock30dP: 0,   // ← 新增
    lpBalance: 0, lpAngReserve: 0, totalOrders: 0,
    triggerReserve: 0
};

let trendChart, unlockChart, expiryChart, addressTrendChart, cashflowChart;

// 链上读取
const PROTECTION_ABI = [
    "function protectionActive() view returns (bool)",
    "function protectionRound() view returns (uint256)",
    "function historicalHighReserve() view returns (uint256)",
    "function protectionSnapshotReserve() view returns (uint256)",
    "function protectionRatioE18() view returns (uint256)",
    "function protectionUnpaidUSDT() view returns (uint256)",
    "function protectionPaidUSDT() view returns (uint256)",
    "function firstProtectionTriggered() view returns (bool)",
    "function firstProtectionCutoffOrderId() view returns (uint256)",
    "function manualBackstopMode() view returns (bool)"
];
const ANG_TOKEN_ABI = [
    "function lpUsdtReserve() view returns (uint256)",
    "function lpAngReserve() view returns (uint256)"
];
let _triggerCache = { value: 0, ts: 0 };
const TRIGGER_CACHE_MS = 5 * 60 * 1000;

// ================================================================
// 工具
// ================================================================


function shorten(a) { return a ? a.slice(0,2)+'…'+a.slice(-6) : ''; }

function formatDate(ts) {
    if (!ts) return '--';
    const d = new Date(ts * 1000 + 8 * 3600 * 1000);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth()+1)}-${pad2(d.getUTCDate())}`;
}

function formatTime(ts) {
    if (!ts) return '--';
    const d = new Date(ts * 1000 + 8 * 3600 * 1000);
    return `${d.getUTCMonth()+1}/${d.getUTCDate()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function getDateStr(ts) {
    const beijingTime = ts * 1000 + 8 * 3600 * 1000;
    const d = new Date(beijingTime);
    const h = d.getUTCHours();
    if (h < dailyStartHour) d.setUTCDate(d.getUTCDate() - 1);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth()+1)}-${pad2(d.getUTCDate())}`;
}

function timeRemain(sec) {
    if (sec <= 0) return '已解锁';
    const d = Math.floor(sec/86400), h = Math.floor((sec%86400)/3600);
    return d>0 ? `${d}d${h}h` : `${h}h${Math.floor((sec%3600)/60)}m`;
}

function principalOf(r) { return Number(r.amount) || 0; }

function profitOf(r) { return Number(r.profit) || 0; }

function totalOf(r) {
    if (!r) return 0;
    if (r.amountWithProfit != null) return Number(r.amountWithProfit) || 0;
    return principalOf(r) + profitOf(r);
}

function isActiveOf(r) { return !!r && (r.status === 'active' || r.status === 'matured'); }

function isRestakedOf(r) { return !!r && r.status === 'restaked'; }

function isSettledOf(r) { return !!r && ['redeemed','settled','expired'].includes(r.status); }

function isClosedOf(r) { return isRestakedOf(r) || isSettledOf(r); }

function statusText(s) {
    return { active:'锁仓', matured:'可赎回', redeemed:'已赎回', restaked:'已复投', expired:'已过期', settled:'已结算' }[s] || '未知';
}

function normalizeRec(r) {
    r.address = (r.address || '').toLowerCase();
    r.amount = Number(r.amount) || 0;
    r.profit = Number(r.profit) || 0;
    if (r.amountWithProfit == null) r.amountWithProfit = r.amount + r.profit;
    else r.amountWithProfit = Number(r.amountWithProfit) || (r.amount + r.profit);
    if (r.index == null) r.index = 0;
    if (r.product == null) r.product = (String(r.productText || '').indexOf('15') >= 0) ? 0 : 1;
    if (!r.productText) r.productText = r.product === 0 ? '15天' : '30天';
    if (!r.status) r.status = (r.isActive ? 'active' : 'redeemed');
    const now = Math.floor(Date.now() / 1000);
    if (r.status === 'active' && r.unlockTime > 0 && r.unlockTime <= now) r.status = 'matured';
    r.isActive = (r.status === 'active' || r.status === 'matured');
    return r;
}

async function fetchTriggerReserveFromChain() {
    if (_triggerCache.value > 0 && Date.now() - _triggerCache.ts < TRIGGER_CACHE_MS) {
        return _triggerCache.value;
    }
    const nodes = [CONFIG.BSC_RPC, ...(CONFIG.BSC_RPC_FALLBACKS || [])];
    for (const node of nodes) {
        try {
            const provider = new ethers.JsonRpcProvider(node, undefined, {
                batchMaxCount: 1, staticNetwork: true
            });
            const c = new ethers.Contract(CONFIG.STAKING_CONTRACT, PROTECTION_ABI, provider);
            const high = await c.historicalHighReserve();
            const trigger = parseFloat(ethers.formatUnits(high, 18)) * 0.4;
            if (trigger > 0) {
                _triggerCache = { value: trigger, ts: Date.now() };
                return trigger;
            }
        } catch (e) {
            console.warn(`[trigger] 节点失败 ${node}:`, e.message);
        }
    }
    return 0;
}

async function renderProtectionPanel() {
    const set = (id, txt, cls) => {
        const el = $(id);
        if (!el) return;
        el.innerText = txt;
        el.className = 'diag-value ' + (cls || '');
    };
    const setDebug = (txt) => {
        const el = $('ppDebug');
        if (el) el.innerText = txt;
    };

    // 清零
    ['ppActive','ppRound','ppHigh','ppCurrent','ppTrigger','ppRatio','ppUnpaid','ppPaid','ppManual']
        .forEach(id => set(id, '读取中...', 'warn'));
    setDebug('连接节点中...');

    // 与管理端一致的节点顺序（管理端已验证 publicnode 可用）
    const nodes = [
        'https://bsc-rpc.publicnode.com',
        'https://bsc-dataseed.bnbchain.org',
        'https://bsc-dataseed.binance.org',
        'https://bsc-dataseed1.binance.org',
        'https://bsc-dataseed1.defibit.io',
        'https://bsc-dataseed1.ninicoin.io',
        'https://rpc.ankr.com/bsc',
    ];

    let provider = null, usedNode = '';
    for (const node of nodes) {
        try {
            const p = new ethers.JsonRpcProvider(node, 56, {
                batchMaxCount: 20,
                batchStallTime: 20
            });
            await Promise.race([
                p.getBlockNumber(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
            ]);
            provider = p;
            usedNode = node;
            setDebug(`✅ ${node}`);
            console.log('[protection] 使用节点:', node);
            break;
        } catch (e) {
            console.warn('[protection] 节点失败:', node, e.message);
            setDebug(`❌ ${node} - ${e.message}`);
        }
    }

    if (!provider) {
        ['ppActive','ppRound','ppHigh','ppCurrent','ppTrigger','ppRatio','ppUnpaid','ppPaid','ppManual']
            .forEach(id => set(id, 'RPC节点全部失败', 'err'));
        setDebug('❌ 所有节点连接失败，请检查网络');
        return;
    }

    const sc = new ethers.Contract(CONFIG.STAKING_CONTRACT, PROTECTION_ABI, provider);
    const ac = new ethers.Contract(CONFIG.ANG_TOKEN, ANG_TOKEN_ABI, provider);

    // 单个调用：超时 8s，失败返回 {__err: msg}
    const call = async (name, fn) => {
        try {
            return await Promise.race([
                fn(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
            ]);
        } catch (e) {
            console.warn(`[protection] 调用 ${name} 失败:`, e.message);
            return { __err: e.message };
        }
    };
    const isErr = v => v && v.__err;

    // 顺序调用（避免公共节点并发限流）
    setDebug(`✅ ${usedNode} · 读取合约中...`);
    const active     = await call('protectionActive',      () => sc.protectionActive());
    const round      = await call('protectionRound',       () => sc.protectionRound());
    const high       = await call('historicalHighReserve', () => sc.historicalHighReserve());
    const ratio      = await call('protectionRatioE18',    () => sc.protectionRatioE18());
    const unpaid     = await call('protectionUnpaidUSDT',  () => sc.protectionUnpaidUSDT());
    const paid       = await call('protectionPaidUSDT',    () => sc.protectionPaidUSDT());
    const manual     = await call('manualBackstopMode',     () => sc.manualBackstopMode());
    const currentLp  = await call('lpUsdtReserve',          () => ac.lpUsdtReserve());

    // ===== 渲染 =====
    // active
    if (isErr(active)) set('ppActive', '读取失败', 'err');
    else set('ppActive', active ? '⚠️ 是' : '✅ 否', active ? 'err' : 'ok');

    // round
    if (isErr(round)) set('ppRound', '读取失败', 'err');
    else set('ppRound', String(round), '');

    // high + trigger
    let highNum = null, triggerNum = null, currentNum = null;
    if (isErr(high)) {
        set('ppHigh', '读取失败', 'err');
    } else {
        highNum = parseFloat(ethers.formatUnits(high, 18));
        triggerNum = highNum * 0.4;
        set('ppHigh', highNum.toFixed(2) + ' USDT', '');
    }

    // current LP
    if (isErr(currentLp)) {
        set('ppCurrent', '读取失败', 'err');
    } else {
        currentNum = parseFloat(ethers.formatUnits(currentLp, 18));
        set('ppCurrent', currentNum.toFixed(2) + ' USDT',
            triggerNum !== null ? (currentNum <= triggerNum ? 'err' : 'ok') : '');
    }

    // trigger
    if (triggerNum !== null) set('ppTrigger', triggerNum.toFixed(2) + ' USDT', '');
    else if (isErr(high)) set('ppTrigger', '读取失败', 'err');
    else set('ppTrigger', '--', '');

    // ratio
    if (isErr(ratio)) set('ppRatio', '读取失败', 'err');
    else {
        const r = parseFloat(ethers.formatUnits(ratio, 18));
        set('ppRatio', (r * 100).toFixed(2) + '%', r < 1 ? 'warn' : 'ok');
    }

    // unpaid
    if (isErr(unpaid)) set('ppUnpaid', '读取失败', 'err');
    else set('ppUnpaid', parseFloat(ethers.formatUnits(unpaid, 18)).toFixed(2) + ' USDT', '');

    // paid
    if (isErr(paid)) set('ppPaid', '读取失败', 'err');
    else set('ppPaid', parseFloat(ethers.formatUnits(paid, 18)).toFixed(2) + ' USDT', '');

    // manual
    if (isErr(manual)) set('ppManual', '读取失败', 'err');
    else set('ppManual', manual ? '⚠️ 已激活' : '✅ 否', manual ? 'err' : 'ok');

    // ===== 同步 stats =====
    if (currentNum !== null) stats.lpBalance = currentNum;
    if (triggerNum !== null) stats.triggerReserve = triggerNum;

    // 收集错误项，显示到 debug 行
    const errs = [];
    if (isErr(active))     errs.push(`active:${active.__err}`);
    if (isErr(round))      errs.push(`round:${round.__err}`);
    if (isErr(high))       errs.push(`high:${high.__err}`);
    if (isErr(ratio))      errs.push(`ratio:${ratio.__err}`);
    if (isErr(unpaid))     errs.push(`unpaid:${unpaid.__err}`);
    if (isErr(paid))       errs.push(`paid:${paid.__err}`);
    if (isErr(manual))     errs.push(`manual:${manual.__err}`);
    if (isErr(currentLp))  errs.push(`lp:${currentLp.__err}`);

    if (errs.length === 0) {
        setDebug(`✅ ${usedNode}`);
    } else if (errs.length >= 8) {
        setDebug(`❌ ${usedNode} · 全部失败: ${errs[0].slice(0, 40)}`);
    } else {
        setDebug(`⚠️ ${usedNode} · ${errs.length}项失败: ${errs[0].slice(0, 40)}`);
    }

    // 用最新 LP / 阈值刷新统计卡片（含可兑付金额）
    updateStats();
}

async function connectWallet() {
    if (!window.ethereum) { alert('请安装 MetaMask 或 TP 钱包'); return; }
    try {
        const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
        if (!accounts || accounts.length === 0) { alert('未获取到账户'); return; }
        userAddress = accounts[0].toLowerCase();
        $('walletDisplay').innerText = shorten(userAddress);
        $('walletDisplay').style.color = '#22c55e';
    } catch (e) { alert('连接失败: ' + (e.message || e)); }
}

async function verifyAccess() {
    const btn = $('verifyBtn');
    const err = $('loginError');
    if (!userAddress) { err.innerText = '请先连接钱包'; return; }

    btn.disabled = true;
    btn.innerText = '请在钱包中签名...';
    err.innerText = '';

    try {
        const nonce = 'ang-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
        const message = `ANG 数据展示端登录\n\n地址: ${userAddress}\nNonce: ${nonce}\n签发时间: ${new Date().toISOString()}`;

        let signature;
        try {
            signature = await window.ethereum.request({
                method: 'personal_sign',
                params: [message, userAddress]
            });
        } catch (e) {
            if (e && e.code === 4001) { err.innerText = '你取消了签名'; }
            else { err.innerText = '签名失败: ' + ((e && e.message) || e); }
            return;
        }

        let recovered;
        try {
            recovered = ethers.verifyMessage(message, signature).toLowerCase();
        } catch (e) { err.innerText = '签名解析失败，请重试'; return; }

        if (recovered !== userAddress) { err.innerText = '签名地址不匹配，请重试'; return; }

        btn.innerText = '校验中...';
        const res = await fetch(`${CONFIG.API_BASE}/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                projectId: CONFIG.AUTH_PROJECT_ID,
                address: userAddress,
                password: accessPassword,
                signature,
                message
            })
        });
        const result = await res.json();

        if (result.success) {
            accessInfo = result;
            sessionStorage.setItem('ang_access_password', accessPassword);
            sessionStorage.setItem('ang_access_address', userAddress);
            sessionStorage.setItem('ang_access_info', JSON.stringify(result));
            sessionStorage.setItem('ang_signed_at', String(Date.now()));
            await enterApp();
        } else {
            if (result.code === 'INVALID_PASSWORD') { err.innerText = '密码错误'; }
            else if (result.code === 'NOT_IN_WHITELIST' || result.code === 'EXPIRED') {
                if (result.payInfo) payInfo = result.payInfo;
                $('payReason').innerText = result.code === 'EXPIRED'
                    ? `你的访问已于 ${new Date(result.expireAt * 1000).toLocaleString('zh-CN')} 过期`
                    : '你的地址不在白名单';
                $('payMyAddr').innerText = userAddress;
                $('payWallet').innerHTML = payInfo.receiveWallet + ' <button class="pay-copy" onclick="copyPayWallet()">复制</button>';
                $('payTG').innerText = payInfo.contact.TG || '--';
                $('payQQ').innerText = payInfo.contact.QQ || '3751235417';
                $('stepLogin').style.display = 'none';
                $('stepPay').style.display = 'block';
            } else { err.innerText = result.error || '访问被拒绝'; }
        }
    } catch (e) {
        err.innerText = '请求失败: ' + ((e && e.message) || e);
    } finally {
        btn.disabled = false;
        btn.innerText = '进入';
    }
}

function backToLogin() {
    $('stepLogin').style.display = 'block';
    $('stepPay').style.display = 'none';
    $('loginError').innerText = '';
}

function copyPayWallet() {
    navigator.clipboard.writeText(payInfo.receiveWallet);
    alert('✅ 收款地址已复制');
}

function setDefaultDates() {
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${pad2(today.getMonth()+1)}-${pad2(today.getDate())}`;
    if ($('filterDate')) $('filterDate').value = todayStr;
    if ($('cashflowDate')) $('cashflowDate').value = todayStr;
    if ($('redeemDate')) $('redeemDate').value = todayStr;
    if ($('reinvestDate')) $('reinvestDate').value = todayStr;
}

async function enterApp() {
    $('loginOverlay').style.display = 'none';
    $('mainApp').style.display = 'block';
    $('headerWallet').innerText = shorten(accessInfo.address);
    $('headerExpire').innerText = accessInfo.expireAtText || '永久';
    setDefaultDates();
    await loadCloudData();
}

function logout() {
    if (!confirm('确认退出？')) return;
    ['ang_access_password','ang_access_address','ang_access_info','ang_signed_at'].forEach(k => sessionStorage.removeItem(k));
    location.reload();
}

async function checkSession() {
    const addr = sessionStorage.getItem('ang_access_address');
    const info = sessionStorage.getItem('ang_access_info');
    const signedAt = Number(sessionStorage.getItem('ang_signed_at') || 0);

    if (!addr || !info) return false;
    if (!signedAt || Date.now() - signedAt > 12 * 3600 * 1000) {
        ['ang_access_password','ang_access_address','ang_access_info','ang_signed_at'].forEach(k => sessionStorage.removeItem(k));
        return false;
    }

    userAddress = addr;
    accessInfo = JSON.parse(info);

    $('loginOverlay').style.display = 'none';
    $('mainApp').style.display = 'block';
    $('headerWallet').innerText = shorten(accessInfo.address);
    $('headerExpire').innerText = accessInfo.expireAtText || '永久';
    setDefaultDates();

    await loadCloudData();
    return true;
}

async function loadCloudData() {
    try {
        const res = await fetch(`${CONFIG.API_BASE}/?projectId=${CONFIG.DATA_PROJECT_ID}`, {
            headers: {
                'X-Access-Password': accessPassword,
                'X-Access-Address': userAddress
            }
        });
        const result = await res.json();
        if (!result.success || !result.data) {
            alert('ℹ️ 暂无数据');
            return;
        }

        const cloudData = result.data;
        const raw = (cloudData.allRecords && cloudData.allRecords.length)
            ? cloudData.allRecords
            : (cloudData.records || []);

        allStakeRecords = raw.map(normalizeRec);
        rebuildActive();
        rebuildReinvestSet();

        const cs = cloudData.stats || {};
        stats.lpBalance = Number(cs.lpBalance || 0);
        stats.lpAngReserve = Number(cs.lpAngReserve || 0);
        stats.totalOrders = Number(cs.totalOrders || 0);

        // 优先链上实时值（已修复：不再被云端覆盖）
        const chainTrigger = await fetchTriggerReserveFromChain();
        if (chainTrigger > 0) {
            stats.triggerReserve = chainTrigger;
        } else {
            stats.triggerReserve = Number(cs.triggerReserve || 0);
        }

        const cloudStartHour = cs.dailyStartHour ?? cloudData.dailyStartHour;
        const localPref = localStorage.getItem('angSettleHour');
        if (localPref === null && cloudStartHour !== undefined && cloudStartHour !== null) {
            dailyStartHour = Number(cloudStartHour);
        }
        const sel = $('settleHourSelect');
        if (sel) sel.value = String(dailyStartHour);

        calcStatsFromRecords();
        updateStats();
        updateDailyStats();
        updateAllCharts();
        updateLeaderboard();
        applyFilters();

        setTimeout(() => {
            renderCashflow();
            renderRedeem();
            renderReinvest();
            renderExpired();
        }, 100);

        // 异步读取链上熔断诊断（会同步刷新 stats.lpBalance / triggerReserve + updateStats）
        renderProtectionPanel();
    } catch (e) {
        console.error('加载数据失败:', e);
        alert('❌ 加载数据失败: ' + (e.message || e));
    }
}

function rebuildActive() {
    activeRecords = allStakeRecords.filter(isActiveOf);
}

async function refreshLPPool() {
    await loadCloudData();
    alert('✅ 数据已刷新 · LP池余额: ' + (stats.lpBalance || 0).toFixed(2) + ' USDT');
}

function calcStatsFromRecords() {
    const now = Math.floor(Date.now() / 1000);
    stats.totalStaked = 0; stats.activeStaked = 0;
    stats.staked15d = 0; stats.staked30d = 0;
    stats.unlock2d = 0; stats.unlock7d = 0; stats.unlock15d = 0;
    stats.unlock2dP = 0; stats.unlock7dP = 0; stats.unlock15dP = 0; stats.unlock30dP = 0;   // ← 新增

    allStakeRecords.forEach(r => { stats.totalStaked += principalOf(r); });

    activeRecords.forEach(r => {
        const p = principalOf(r);
        stats.activeStaked += p;
        if (r.product === 0) stats.staked15d += p;
        else if (r.product === 1) stats.staked30d += p;

        const amt = totalOf(r);
        const remain = r.unlockTime - now;
        if (remain <= 2*86400)  stats.unlock2d  += amt;
        if (remain <= 7*86400)  stats.unlock7d  += amt;
        if (remain <= 15*86400) stats.unlock15d += amt;

        // ← 新增：本金口径到期
        if (remain <= 2*86400)   stats.unlock2dP  += p;
        if (remain <= 7*86400)   stats.unlock7dP  += p;
        if (remain <= 15*86400)  stats.unlock15dP += p;
        if (remain <= 30*86400)  stats.unlock30dP += p;
    });
}

function updateStats() {
    $('totalStaked').innerText = stats.totalStaked.toFixed(2);
    $('activeStaked').innerText = stats.activeStaked.toFixed(2);
    $('staked15d').innerText = stats.staked15d.toFixed(2);
    $('staked30d').innerText = stats.staked30d.toFixed(2);
    $('unlock2d').innerText = stats.unlock2d.toFixed(2);
    $('unlock7d').innerText = stats.unlock7d.toFixed(2);
    $('unlock15d').innerText = stats.unlock15d.toFixed(2);
    $('unlock2dP').innerText = stats.unlock2dP.toFixed(2);    // ← 新增
    $('unlock7dP').innerText = stats.unlock7dP.toFixed(2);    // ← 新增
    $('unlock15dP').innerText = stats.unlock15dP.toFixed(2);  // ← 新增
    $('unlock30dP').innerText = stats.unlock30dP.toFixed(2);  // ← 新增
    $('lpBalance').innerText = (stats.lpBalance || 0).toFixed(2);
    $('resultCount').innerText = activeRecords.length;

    const lp = stats.lpBalance || 0;
    const active = stats.activeStaked || 0;

    $('activePct').innerText = '占LP ' + (lp > 0 ? (active / lp * 100) : 0).toFixed(2) + '%';
    $('p15Pct').innerText = '占比 ' + (active > 0 ? (stats.staked15d / active * 100) : 0).toFixed(2) + '%';
    $('p30Pct').innerText = '占比 ' + (active > 0 ? (stats.staked30d / active * 100) : 0).toFixed(2) + '%';

    // ===== 可兑付（后续所有比例的分母）=====
    const trigger = Number(stats.triggerReserve || 0);
    const payEl = $('payableAmount');
    let payable = 0;
    if (payEl) {
        if (trigger > 0) {
            payable = lp - trigger;
            payEl.innerText = payable.toFixed(2);
            payEl.style.color = payable <= 0 ? '#f87171' : '#3b82f6';
        } else {
            payEl.innerText = '--';
            payEl.style.color = '#8899bb';
        }
    }
    const hasPayable = payable > 0;

    // 到期占可兑付（setUnlockPct 已有，直接用）
    setUnlockPct('unlock2dPct',  stats.unlock2d,  payable);
    setUnlockPct('unlock7dPct',  stats.unlock7d,  payable);
    setUnlockPct('unlock15dPct', stats.unlock15d, payable);
    setUnlockPct('unlock2dPPct',  stats.unlock2dP,  payable);   // ← 新增
    setUnlockPct('unlock7dPPct',  stats.unlock7dP,  payable);   // ← 新增
    setUnlockPct('unlock15dPPct', stats.unlock15dP, payable);   // ← 新增
    setUnlockPct('unlock30dPPct', stats.unlock30dP, payable);   // ← 新增

    // 本金泡沫 = 活跃质押 / 可兑付
    const bubbleEl = $('bubbleValue');
    if (hasPayable) {
        const bubble = active / payable;
        bubbleEl.innerText = bubble.toFixed(2);
        bubbleEl.style.color = bubble >= 1 ? '#f87171' : '#3b82f6';
    } else {
        bubbleEl.innerText = '--';
        bubbleEl.style.color = '#8899bb';
    }

    // 含收益口径 = (活跃本金+收益) / 可兑付
    let activeWithProfit = 0;
    activeRecords.forEach(r => { activeWithProfit += totalOf(r); });

    const bwEl = $('bubbleWithProfit');
    const cwEl = $('coverageWithProfit');
    const hintEl = $('bubbleCoverageHint');

    if (hasPayable && activeWithProfit > 0) {
        const bubbleWithProfit   = activeWithProfit / payable;
        const coverageWithProfit = payable / activeWithProfit * 100;

        bwEl.innerText = bubbleWithProfit.toFixed(2);
        bwEl.style.color = bubbleWithProfit >= 1 ? '#f87171' : '#3b82f6';
        cwEl.innerText = coverageWithProfit.toFixed(2) + '%';
        cwEl.style.color = coverageWithProfit < 100 ? '#f87171' : '#22c55e';

        if (hintEl) {
            const danger = bubbleWithProfit >= 1;
            const c = danger ? '#f87171' : '#22c55e';
            hintEl.innerHTML =
                `💡 含收益泡沫: <b style="color:${c}">${bubbleWithProfit.toFixed(2)}</b>` +
                ` · 覆盖率: <b style="color:${c}">${coverageWithProfit.toFixed(2)}%</b>` +
                `<span style="color:#4a5a7a;margin-left:6px;">（活跃本金+收益 / 可兑付）</span>`;
        }
    } else {
        bwEl.innerText = '--';
        bwEl.style.color = '#8899bb';
        cwEl.innerText = '--';
        cwEl.style.color = '#8899bb';
        if (hintEl) {
            hintEl.innerHTML = `💡 含收益泡沫: <b>--</b> · 覆盖率: <b>--</b>` +
                `<span style="color:#4a5a7a;margin-left:6px;">（活跃本金+收益 / 可兑付）</span>`;
        }
    }
}

function updateAddressTrendChart() {
    const canvas = $('addressTrendChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (addressTrendChart) addressTrendChart.destroy();

    const addrFirstStake = new Map();
    const activeIntervals = [];
    const dailyActionMap = new Map();

    allStakeRecords.forEach(r => {
        if (!r.stakeTime || r.stakeTime <= 0) return;
        const addr = r.address;
        const startDs = getDateStr(r.stakeTime);

        if (!addrFirstStake.has(addr) || startDs < addrFirstStake.get(addr)) {
            addrFirstStake.set(addr, startDs);
        }

        let endDs = '9999-12-31';
        if (isClosedOf(r)) {
            const ts = r.unstakeTime || r.unlockTime;
            if (ts > 0) endDs = getDateStr(ts);
        }

        activeIntervals.push({ addr, startDs, endDs });

        if (isActiveOf(r)) {
            if (!dailyActionMap.has(startDs)) dailyActionMap.set(startDs, new Set());
            dailyActionMap.get(startDs).add(addr);
        }
    });

    const currentActiveAddresses = new Set(activeRecords.map(r => r.address));
    $('totalActiveAddresses').innerHTML = `🟢 当前活跃: ${currentActiveAddresses.size}`;

    const chartLabels = [], stockActiveCounts = [], dailyActionCounts = [], newCounts = [], exitCounts = [];
    const nowTs = Math.floor(Date.now() / 1000);
    const todayBiz = getDateStr(nowTs);
    const [yy, mm, dd] = todayBiz.split('-').map(Number);
    const baseUtc = Date.UTC(yy, mm - 1, dd);

    const initDs = (() => {
        const p = new Date(baseUtc - addressTrendRange * 86400 * 1000);
        return `${p.getUTCFullYear()}-${pad2(p.getUTCMonth()+1)}-${pad2(p.getUTCDate())}`;
    })();
    let prevActiveSet = new Set();
    activeIntervals.forEach(it => {
        if (it.startDs <= initDs && it.endDs > initDs) prevActiveSet.add(it.addr);
    });

    for (let i = addressTrendRange - 1; i >= 0; i--) {
        const utcMs = baseUtc - i * 86400 * 1000;
        const dUtc = new Date(utcMs);
        const ds = `${dUtc.getUTCFullYear()}-${pad2(dUtc.getUTCMonth()+1)}-${pad2(dUtc.getUTCDate())}`;
        const bj = new Date(utcMs + 8 * 3600 * 1000);
        chartLabels.push(`${bj.getUTCMonth()+1}/${bj.getUTCDate()}`);

        const todayStockActive = new Set();
        activeIntervals.forEach(it => {
            if (it.startDs <= ds && it.endDs > ds) todayStockActive.add(it.addr);
        });

        const todayDailyAction = dailyActionMap.get(ds) || new Set();

        const todayNew = new Set();
        addrFirstStake.forEach((firstDs, addr) => { if (firstDs === ds) todayNew.add(addr); });

        const todayExit = new Set();
        prevActiveSet.forEach(addr => { if (!todayStockActive.has(addr)) todayExit.add(addr); });

        stockActiveCounts.push(todayStockActive.size);
        dailyActionCounts.push(todayDailyAction.size);
        newCounts.push(todayNew.size);
        exitCounts.push(todayExit.size);

        prevActiveSet = new Set(todayStockActive);
    }

    if (chartLabels.length === 0) {
        addressTrendChart = new Chart(ctx, {
            type: 'bar',
            data: { labels: ['无数据'], datasets: [] },
            options: { responsive: true, maintainAspectRatio: false }
        });
        return;
    }

    addressTrendChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: chartLabels,
            datasets: [
                { label: '存量活跃地址', data: stockActiveCounts, backgroundColor: 'rgba(59, 130, 246, 0.7)', borderColor: '#3b82f6', borderWidth: 1, borderRadius: 3, order: 4, yAxisID: 'y' },
                { label: '当日动作活跃', data: dailyActionCounts, backgroundColor: 'rgba(139, 92, 246, 0.8)', borderColor: '#8b5cf6', borderWidth: 1, borderRadius: 3, order: 3, yAxisID: 'y' },
                { label: '新增地址', data: newCounts, type: 'line', borderColor: '#22c55e', backgroundColor: 'rgba(34, 197, 94, 0.1)', borderWidth: 2.5, pointRadius: 3, pointBackgroundColor: '#22c55e', tension: 0.3, fill: false, order: 1, yAxisID: 'y' },
                { label: '离场地址', data: exitCounts, type: 'line', borderColor: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.1)', borderWidth: 2, borderDash: [5,5], pointRadius: 2, pointBackgroundColor: '#ef4444', tension: 0.3, fill: false, order: 2, yAxisID: 'y' }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                y: { beginAtZero: true, grid: { color: '#2a3a5a' }, ticks: { color: '#8899bb', stepSize: 1 } },
                x: { grid: { display: false }, ticks: { color: '#8899bb', maxRotation: 45, font: { size: 9 } } }
            },
            plugins: {
                legend: { labels: { color: '#e8edf5', font: { size: 10 }, boxWidth: 14, padding: 10 } },
                tooltip: { callbacks: { label: c => c.dataset.label + ': ' + c.raw + ' 个地址' } }
            }
        }
    });
}

function setAddressTrendRange(days, btn) {
    addressTrendRange = days;
    document.querySelectorAll('.address-range-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    updateAddressTrendChart();
}

function updateTrendChart() {
    const ctx = $('trendChart').getContext('2d');
    if (trendChart) trendChart.destroy();

    const reinvestSet = getReinvestSet();
    const dailyNewMap = new Map(), dailyActiveMap = new Map();
    const dailyReinvestMap = new Map(), dailyRedeemMap = new Map();

    allStakeRecords.forEach(r => {
        const amt = principalOf(r);
        if (r.stakeTime > 0) {
            const ds = getDateStr(r.stakeTime);
            dailyNewMap.set(ds, (dailyNewMap.get(ds) || 0) + amt);
            if (isActiveOf(r) && r.unlockTime > 0) {
                dailyActiveMap.set(ds, (dailyActiveMap.get(ds) || 0) + amt);
            }
            if (reinvestSet.has(r.orderId)) {
                dailyReinvestMap.set(ds, (dailyReinvestMap.get(ds) || 0) + amt);
            }
        }
        // 实际出金 = 本金赎回（按赎回日）+ 收益领取（仅 restaked，按复投日）
        if (isClosedOf(r)) {
            const ts = r.unstakeTime || r.redeemedAt || r.unlockTime;
            if (ts > 0) {
                const ds = getDateStr(ts);
                dailyRedeemMap.set(ds, (dailyRedeemMap.get(ds) || 0) + principalOf(r));
            }
        }
        const claimTs = getProfitClaimTs(r);
        if (claimTs) {
            const ds = getDateStr(claimTs);
            dailyRedeemMap.set(ds, (dailyRedeemMap.get(ds) || 0) + profitOf(r));
        }
    });

    const dates = Array.from(new Set([...dailyNewMap.keys(), ...dailyRedeemMap.keys(), ...dailyReinvestMap.keys()]))
        .sort().slice(-trendRange);
    if (!dates.length) return;

    // 【每日趋势折线/柱子调整】
    trendChart = new Chart(ctx, {
    // 【折线版】    type: 'line',
        type: 'bar',     // 【柱子版】
        data: {
            labels: dates,
            datasets: [
    // 【折线版】            { label: '新增质押', data: dates.map(d => dailyNewMap.get(d) || 0), borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.1)', tension: 0.2, fill: true },
                { label: '新增质押', data: dates.map(d => dailyNewMap.get(d) || 0), backgroundColor: '#3b82f6', borderRadius: 3, maxBarThickness: 18 },    // 【柱子版】
    // 【折线版】            { label: '仍在质押', data: dates.map(d => dailyActiveMap.get(d) || 0), borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,0.1)', tension: 0.2, fill: true },
                { label: '仍在质押', data: dates.map(d => dailyActiveMap.get(d) || 0), backgroundColor: '#22c55e', borderRadius: 3, maxBarThickness: 18 },    // 【柱子版】
     // 【折线版】           { label: '复投', data: dates.map(d => dailyReinvestMap.get(d) || 0), borderColor: '#8b5cf6', backgroundColor: 'rgba(139,92,246,0.1)', tension: 0.2, fill: true },
                { label: '复投', data: dates.map(d => dailyReinvestMap.get(d) || 0), backgroundColor: '#8b5cf6', borderRadius: 3, maxBarThickness: 18 },    // 【柱子版】
     // 【折线版】           { label: '赎回本息', data: dates.map(d => dailyRedeemMap.get(d) || 0), borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.1)', tension: 0.2, fill: true }
                { label: '实际出金', data: dates.map(d => dailyRedeemMap.get(d) || 0), backgroundColor: '#f59e0b', borderRadius: 3, maxBarThickness: 18 }    // 【柱子版】
            ]
        },

        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                y: { beginAtZero: true, grid: { color: '#2a3a5a' }, ticks: { color: '#8899bb' } },
                x: { ticks: { color: '#8899bb', maxRotation: 30 } }
            },
            plugins: {
                legend: { labels: { color: '#e8edf5', font: { size: 10 } } },
                tooltip: {
                    callbacks: {
                        label: c => `${c.dataset.label}: ${c.raw.toFixed(2)}`,
                        footer: items => {
                            if (!items.length) return '';
                            const get = name => items.find(i => i.dataset.label === name)?.raw || 0;
                            const net = get('新增质押') - get('实际出金');
                            return '净流入: ' + net.toFixed(2) + ' USDT';
                        }
                    }
                }
            }
        }
    });
}

function updateUnlockChart() {
    const ctx = $('unlockChart').getContext('2d');
    if (unlockChart) unlockChart.destroy();
    const now = Math.floor(Date.now() / 1000);

    const buckets = [
        { label: '已到期', test: r => r <= 0 },
        { label: '0-3天', test: r => r > 0 && r <= 259200 },
        { label: '3-6天', test: r => r > 259200 && r <= 518400 },
        { label: '6-9天', test: r => r > 518400 && r <= 777600 },
        { label: '9-12天', test: r => r > 777600 && r <= 1036800 },
        { label: '12-15天', test: r => r > 1036800 && r <= 1296000 },
        { label: '15-20天', test: r => r > 1296000 && r <= 1728000 },
        { label: '20-25天', test: r => r > 1728000 && r <= 2160000 },
        { label: '25-30天', test: r => r > 2160000 && r <= 2592000 }
    ];
    const labels = buckets.map(b => b.label);
    const pArr = new Array(buckets.length).fill(0);
    const yArr = new Array(buckets.length).fill(0);

    activeRecords.forEach(r => {
        if (r.unlockTime <= 0) return;
        const remain = r.unlockTime - now;
        const idx = buckets.findIndex(b => b.test(remain));
        if (idx >= 0) {
            pArr[idx] += principalOf(r);
            yArr[idx] += profitOf(r);
        }
    });

    unlockChart = new Chart(ctx, {
        type: 'bar',
        data: { labels, datasets: [
            { label: '本金', data: pArr, backgroundColor: '#3b82f6', stack: 's' },
            { label: '收益', data: yArr, backgroundColor: '#ef4444', stack: 's' }
        ]},
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                y: { beginAtZero: true, stacked: true, grid: { color: '#2a3a5a' }, ticks: { color: '#8899bb' } },
                x: { stacked: true, ticks: { color: '#8899bb', font: { size: 9 } } }
            },
            plugins: {
                legend: { labels: { color: '#e8edf5', font: { size: 10 } } },
                tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw.toFixed(2)}` } }
            }
        }
    });
}

function updateExpiryChart() {
    const ctx = $('expiryChart').getContext('2d');
    if (expiryChart) expiryChart.destroy();

    const nowTs = Math.floor(Date.now() / 1000);
    const todayDs = getDateStr(nowTs);

    const p15 = new Map(), y15 = new Map(), p30 = new Map(), y30 = new Map();
    activeRecords.forEach(r => {
        if (r.unlockTime <= 0) return;
        const ds = getDateStr(r.unlockTime);
        if (r.product === 0) {
            p15.set(ds, (p15.get(ds)||0) + principalOf(r));
            y15.set(ds, (y15.get(ds)||0) + profitOf(r));
        } else {
            p30.set(ds, (p30.get(ds)||0) + principalOf(r));
            y30.set(ds, (y30.get(ds)||0) + profitOf(r));
        }
    });

    const labels = [], p15A = [], y15A = [], p30A = [], y30A = [], totA = [];
    const [yy, mm, dd] = todayDs.split('-').map(Number);
    const baseUtc = Date.UTC(yy, mm - 1, dd);

    const totalDays = Math.max(expiryRange, 30);
    for (let i = 0; i < totalDays; i++) {
        const utcMs = baseUtc + i * 86400 * 1000;
        const dUtc = new Date(utcMs);
        const ds = `${dUtc.getUTCFullYear()}-${pad2(dUtc.getUTCMonth()+1)}-${pad2(dUtc.getUTCDate())}`;
        const bj = new Date(utcMs + 8 * 3600 * 1000);
        labels.push(`${bj.getUTCMonth()+1}/${bj.getUTCDate()}`);

        const a = p15.get(ds)||0, b = y15.get(ds)||0, c = p30.get(ds)||0, e = y30.get(ds)||0;
        p15A.push(a); y15A.push(b); p30A.push(c); y30A.push(e);
        totA.push(a+b+c+e);
    }

    let html = '', cum = 0;
    for (let i = 0; i < totalDays; i++) {
        cum += totA[i];
        html += `<tr>
            <td>${labels[i]}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totA[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#60a5fa;">${p15A[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${y15A[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#a78bfa;">${p30A[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${y30A[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${cum.toFixed(2)}</td>
        </tr>`;
    }
    $('expiryTableBody').innerHTML = html;

    const titleEl = document.getElementById('expiryTableTitle');
    if (titleEl) titleEl.innerText = `📋 未来${totalDays}天每日到期记录`;

    const tP15 = p15A.reduce((a,b)=>a+b,0), tY15 = y15A.reduce((a,b)=>a+b,0);
    const tP30 = p30A.reduce((a,b)=>a+b,0), tY30 = y30A.reduce((a,b)=>a+b,0);
    const tAll = totA.reduce((a,b)=>a+b,0);
    $('expiryTableFooter').innerHTML = `<tr>
        <td><strong>合计</strong></td>
        <td><strong style="color:#fbbf24;">${tAll.toFixed(2)}</strong></td>
        <td><strong style="color:#60a5fa;">${tP15.toFixed(2)}</strong></td>
        <td><strong style="color:#ef4444;">${tY15.toFixed(2)}</strong></td>
        <td><strong style="color:#a78bfa;">${tP30.toFixed(2)}</strong></td>
        <td><strong style="color:#ef4444;">${tY30.toFixed(2)}</strong></td>
        <td><strong style="color:#fbbf24;">${tAll.toFixed(2)}</strong></td>
    </tr>`;

    const sl = labels.slice(0, expiryRange);
    expiryChart = new Chart(ctx, {
        type: 'bar',
        data: { labels: sl, datasets: [
            { label: '15天本金', data: p15A.slice(0, expiryRange), backgroundColor: '#3b82f6', stack: 's15' },
            { label: '15天收益', data: y15A.slice(0, expiryRange), backgroundColor: '#ef4444', stack: 's15' },
            { label: '30天本金', data: p30A.slice(0, expiryRange), backgroundColor: '#8b5cf6', stack: 's30' },
            { label: '30天收益', data: y30A.slice(0, expiryRange), backgroundColor: '#f87171', stack: 's30' }
        ]},
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                y: { beginAtZero: true, stacked: true, grid: { color: '#2a3a5a' }, ticks: { color: '#8899bb' } },
                x: { stacked: true, ticks: { color: '#8899bb', maxRotation: 30 } }
            },
            plugins: {
                legend: { labels: { color: '#e8edf5', font: { size: 10 } } },
                tooltip: {
                    callbacks: {
                        label: c => `${c.dataset.label}: ${c.raw.toFixed(2)}`,
                        footer: items => items.length ? '当日合计: ' + items.reduce((s,i)=>s+i.raw,0).toFixed(2) + ' USDT' : ''
                    }
                }
            }
        }
    });
}

function refreshCalendarWall() {
    calendarToday = getDateStr(Math.floor(Date.now() / 1000));
    calendarRangeEnd = calendarDateOffset(calendarToday, 30);
    if (!calendarSelectedDate) calendarSelectedDate = calendarToday;
    if (!calendarCursor) calendarCursor = calendarMonthFirst(calendarToday);

    calendarWallData = new Map();
    const records = allStakeRecords;
    let earliestDs = calendarToday;
    records.forEach(record => {
        if (record.stakeTime > 0) {
            const ds = getDateStr(record.stakeTime);
            if (ds <= calendarToday && ds < earliestDs) earliestDs = ds;
        }
        if (CALENDAR_REDEEM_STATUS.includes(record.status)) {
            const ts = calendarRedeemTs(record);
            if (ts > 0) {
                const ds = getDateStr(ts);
                if (ds <= calendarToday && ds < earliestDs) earliestDs = ds;
            }
        }
    });
    calendarRangeStart = earliestDs;

    const getDay = ds => {
        if (!calendarWallData.has(ds)) calendarWallData.set(ds, calendarEmptyDay());
        return calendarWallData.get(ds);
    };

    records.forEach(record => {
        const product = record.product === 0 ? 0 : 1;
        if (record.stakeTime > 0) {
            const ds = getDateStr(record.stakeTime);
            if (ds >= calendarRangeStart && ds <= calendarToday) {
                calendarAddMetric(getDay(ds).stake[product], record, false);
            }
        }
        if (CALENDAR_REDEEM_STATUS.includes(record.status)) {
            const ts = calendarRedeemTs(record);
            if (ts > 0) {
                const ds = getDateStr(ts);
                if (ds >= calendarRangeStart && ds <= calendarToday) {
                    calendarAddMetric(getDay(ds).redeem[product], record, true);
                }
            }
        }
        if (record.isActive && record.unlockTime > 0) {
            const ds = getDateStr(record.unlockTime);
            if (ds >= calendarToday && ds <= calendarRangeEnd) {
                calendarAddMetric(getDay(ds).expected[product], record, true);
            }
        }
    });
    renderCalendarWall();
}

function buildLeaderboardData() {
    const addrMap = new Map();
    const getOrCreate = (address) => {
        const key = address.toLowerCase();
        let v = addrMap.get(key);
        if (!v) {
            v = { address, active: 0, cumulative: 0, count: 0, p15: 0, p30: 0, reinvest: 0, nextExpiry: 0 };
            addrMap.set(key, v);
        }
        return v;
    };

    // 活跃口径：当前锁仓中 / 可赎回
    const actives = activeRecords.length ? activeRecords : allStakeRecords.filter(isActiveOf);
    actives.forEach(r => {
        if (!r.address) return;
        const v = getOrCreate(r.address);
        const p = principalOf(r);
        v.active += p;
        if (r.product === 0) v.p15 += p;
        else v.p30 += p;
        if (r.unlockTime > 0 && (v.nextExpiry === 0 || r.unlockTime < v.nextExpiry)) v.nextExpiry = r.unlockTime;
    });

    // 累计口径：历史全部订单（含已赎回/已复投及复投新单）
    const reinvestKeys = buildReinvestAddressOrderSet(allStakeRecords);
    allStakeRecords.forEach(r => {
        if (!r.address) return;
        const v = getOrCreate(r.address);
        const p = principalOf(r);
        v.cumulative += p;
        v.count += 1;
        if (reinvestKeys.has(r.address.toLowerCase() + '|' + r.orderId)) v.reinvest += p;
    });

    const list = Array.from(addrMap.values());
    return {
        list,
        totalActive: list.reduce((s, v) => s + v.active, 0),
        totalCumulative: list.reduce((s, v) => s + v.cumulative, 0)
    };
}

function updateLeaderboard() {
    const tbody = $('leaderboardBody');
    if (!allStakeRecords.length) {
        tbody.innerHTML = '<tr><td colspan="11" class="empty-state">暂无数据</td></tr>';
        return;
    }
    const { list, totalActive, totalCumulative } = buildLeaderboardData();
    const sorted = sortLeaderboard(list);
    if (sorted.length === 0) {
        tbody.innerHTML = '<tr><td colspan="11" class="empty-state">暂无数据</td></tr>';
        return;
    }
    let html = '';
    sorted.forEach((item, index) => {
        const rank = index + 1;
        let rankClass = 'rank-badge';
        if (rank === 1) rankClass += ' rank-1';
        else if (rank === 2) rankClass += ' rank-2';
        else if (rank === 3) rankClass += ' rank-3';
        const activePct = totalActive > 0 ? (item.active / totalActive * 100) : 0;
        const cumPct = totalCumulative > 0 ? (item.cumulative / totalCumulative * 100) : 0;
        html += `<tr>
            <td><span class="${rankClass}">${rank}</span></td>
            <td class="address-cell" onclick="copyAddress('${item.address}')" title="${item.address}">${shorten(item.address)}</td>
            <td class="amount-cell">${item.active.toFixed(2)}</td>
            <td class="amount-cell" style="color:#94a3b8;">${item.cumulative.toFixed(2)}</td>
            <td class="amount-cell" style="color:#e8edf5;">${item.count}</td>
            <td class="amount-cell" style="color:#60a5fa;">${item.p15.toFixed(2)}</td>
            <td class="amount-cell" style="color:#a78bfa;">${item.p30.toFixed(2)}</td>
            <td class="amount-cell" style="color:#8b5cf6;">${item.reinvest.toFixed(2)}</td>
            <td class="amount-cell" style="color:#22c55e;">${activePct.toFixed(2)}%</td>
            <td class="amount-cell" style="color:#f59e0b;">${cumPct.toFixed(2)}%</td>
            <td style="font-size:0.7rem;">${item.nextExpiry ? formatTime(item.nextExpiry) : '--'}</td>
        </tr>`;
    });
    tbody.innerHTML = html;
}

function setDailyStatsRange(days, btn) {
    dailyStatsRange = days;
    document.querySelectorAll('.daily-stats-range-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    updateDailyStats();
}

function updateDailyStats() {
    const reinvestSet = getReinvestSet();
    const map = new Map();
    function ensureDay(ds) {
        if (!map.has(ds)) map.set(ds, { stake:0, active:0, p15:0, p30:0, reinvest:0, redeem:0 });
        return map.get(ds);
    }

    allStakeRecords.forEach(r => {
        const p = principalOf(r);
        if (r.stakeTime > 0) {
            const d = ensureDay(getDateStr(r.stakeTime));
            d.stake += p;
            if (isActiveOf(r) && r.unlockTime > 0) d.active += p;
            if (r.product === 0) d.p15 += p;
            if (r.product === 1) d.p30 += p;
            if (reinvestSet.has(r.orderId)) d.reinvest += p;
        }
        if (isClosedOf(r)) {
            const ts = r.unstakeTime || r.redeemedAt || r.unlockTime;
            if (ts > 0) ensureDay(getDateStr(ts)).redeem += principalOf(r);
        }
        const claimTs = getProfitClaimTs(r);
        if (claimTs) ensureDay(getDateStr(claimTs)).redeem += profitOf(r);
    });

    const allSorted = Array.from(map.keys()).sort().reverse();
    const sorted = dailyStatsRange > 0 ? allSorted.slice(0, dailyStatsRange) : allSorted;
    const tbody = $('dailyStatsBody');
    if (!sorted.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-state">暂无数据</td></tr>';
        return;
    }
    tbody.innerHTML = sorted.map(d => {
        const v = map.get(d);
        return `<tr>
            <td>${d}</td>
            <td class="amount-cell">${v.stake.toFixed(2)}</td>
            <td class="amount-cell" style="color:#22c55e;">${v.active.toFixed(2)}</td>
            <td class="amount-cell" style="color:#60a5fa;">${v.p15.toFixed(2)}</td>
            <td class="amount-cell" style="color:#a78bfa;">${v.p30.toFixed(2)}</td>
            <td class="amount-cell" style="color:#8b5cf6;">${v.reinvest.toFixed(2)}</td>
            <td class="amount-cell" style="color:#f59e0b;">${v.redeem.toFixed(2)}</td>
        </tr>`;
    }).join('');
}

function applyFilters() {
    const type = $('filterType').value;
    const date = $('filterDate').value;
    const search = $('searchAddress').value.toLowerCase().trim();

    let dateStart = null, dateEnd = null;
    if (date) {
        // 业务日 D = [D dailyStartHour:00, D+1 dailyStartHour:00) 北京时间
        const [fy, fm, fd] = date.split('-').map(Number);
        dateStart = Math.floor(Date.UTC(fy, fm - 1, fd) / 1000) - 8 * 3600 + dailyStartHour * 3600;
        dateEnd = dateStart + 86400;
    }

    filteredResults = allStakeRecords.filter(r => {
        if (type === 'product0' && r.product !== 0) return false;
        if (type === 'product1' && r.product !== 1) return false;
        if (type === 'active' && r.status !== 'active') return false;
        if (type === 'matured' && r.status !== 'matured') return false;
        if (type === 'restaked' && r.status !== 'restaked') return false;
        if (type === 'settled' && !['redeemed','settled'].includes(r.status)) return false;
        if (type === 'expired' && r.status !== 'expired') return false;
        if (dateStart && (r.stakeTime < dateStart || r.stakeTime >= dateEnd)) return false;
        if (search && !r.address.includes(search)) return false;
        return true;
    });

    renderTable();
    const MAX_RENDER = 1000;
    const shown = Math.min(filteredResults.length, MAX_RENDER);
    $('filterStats').innerText = filteredResults.length > MAX_RENDER
        ? `显示 ${shown}/${filteredResults.length}（共 ${allStakeRecords.length}，已截断）`
        : `显示 ${filteredResults.length}/${allStakeRecords.length}`;
}

function renderTable() {
    const tbody = $('resultTableBody');
    if (!filteredResults.length) {
        tbody.innerHTML = '<tr><td colspan="10" class="empty-state">无匹配记录</td></tr>';
        return;
    }
    const now = Math.floor(Date.now() / 1000);
    const sorted = [...filteredResults].sort((a, b) => (b.stakeTime || 0) - (a.stakeTime || 0));
    const MAX_RENDER = 1000;
    const toRender = sorted.slice(0, MAX_RENDER);

    tbody.innerHTML = toRender.map((r, i) => {
        let principalColor = '#38bdf8';
        let tagHtml = '<span style="font-size:0.55rem;background:rgba(56,189,248,0.15);color:#38bdf8;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #38bdf8;">直</span>';
        if (r.status === 'restaked') {
            principalColor = '#c084fc';
            tagHtml = '<span style="font-size:0.55rem;background:rgba(192,132,252,0.15);color:#c084fc;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #c084fc;">转</span>';
        } else if (r.index > 0) {
            principalColor = '#34d399';
            tagHtml = '<span style="font-size:0.55rem;background:rgba(52,211,153,0.15);color:#34d399;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #34d399;">续</span>';
        }

        const protectionTip = (r.protectionEligible && r.currentUserPrincipalPayout > 0 && r.currentUserPrincipalPayout < r.amount)
            ? ` <span title="保护模式：实付约 ${Number(r.currentUserPrincipalPayout).toFixed(2)}" style="color:#f59e0b;cursor:help;">🛡️</span>`
            : '';

        const remain = r.unlockTime - now;
        const productCls = r.product === 0 ? 'p15' : 'p30';
        const cls = statusClass(r.status);
        const statusColor = r.status === 'restaked' ? 'style="color:#c084fc;"'
                          : r.status === 'matured' ? 'style="color:#fbbf24;"' : '';

        return `<tr>
            <td>${i+1}</td>
            <td class="address-cell" onclick="copyAddress('${r.address}')">${shorten(r.address)}</td>
            <td class="amount-cell" style="color:${principalColor}; font-weight:700;">
                ${principalOf(r).toFixed(2)}${tagHtml}${protectionTip}
            </td>
            <td class="amount-cell" style="color:#ef4444;">${profitOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totalOf(r).toFixed(2)}</td>
            <td><span class="badge-duration ${productCls}">${r.productText || '--'}</span></td>
            <td>${formatTime(r.stakeTime)}</td>
            <td>${formatTime(r.unlockTime)}</td>
            <td class="${cls}">${timeRemain(remain)}</td>
            <td class="${cls}" ${statusColor}>${statusText(r.status)}</td>
        </tr>`;
    }).join('');

    if (sorted.length > MAX_RENDER) {
        tbody.innerHTML += `<tr><td colspan="10" class="empty-state" style="color:#fbbf24;">
            ⚠️ 仅显示前 ${MAX_RENDER} 条，共 ${sorted.length} 条，请缩小筛选范围
        </td></tr>`;
    }
}

function computeDailyMap() {
    const reinvestSet = getReinvestSet();
    const dailyMap = new Map();
    function ensureDay(ds) {
        if (!dailyMap.has(ds)) dailyMap.set(ds, {
            in: 0, inCount: 0, out: 0,
            redeemPrincipal: 0, redeemCount: 0,
            reward: 0, rewardCount: 0,
            reinvest: 0, reinvestCount: 0
        });
        return dailyMap.get(ds);
    }
    allStakeRecords.forEach(r => {
        if (r.stakeTime > 0) {
            const d = ensureDay(getDateStr(r.stakeTime));
            d.in += principalOf(r);
            d.inCount += 1;
            if (reinvestSet.has(r.orderId)) {
                d.reinvest += principalOf(r);
                d.reinvestCount += 1;
            }
        }
        const endTs = r.unstakeTime || r.unlockTime;
        if (isClosedOf(r) && endTs > 0) {
            const d = ensureDay(getDateStr(endTs));
            d.out += principalOf(r);
            d.redeemPrincipal += principalOf(r);
            d.redeemCount += 1;
        }
        const claimTs = getProfitClaimTs(r);
        if (claimTs) {
            const d = ensureDay(getDateStr(claimTs));
            d.reward += profitOf(r);
            d.out += profitOf(r);
            d.rewardCount += 1;
        }
    });
    return dailyMap;
}

function renderCashflow(skipChart = false) {
    const dateInput = $('cashflowDate');
    const rangeSel = $('cashflowRange');
    const range = rangeSel ? parseInt(rangeSel.value) : 30;

    const dailyMap = computeDailyMap();

    let dates = Array.from(dailyMap.keys()).sort();
    if (range > 0) dates = dates.slice(-range);
    const tableDates = [...dates].reverse();

    if (dateInput && dateInput.value) {
        const d = dailyMap.get(dateInput.value) || { in:0, inCount:0, out:0, redeemCount:0, reward:0, rewardCount:0, reinvest:0, reinvestCount:0 };
        $('cfIn').innerText = d.in.toFixed(2);
        $('cfInSub').innerText = `质押 ${d.inCount} 笔`;
        $('cfOut').innerText = d.out.toFixed(2);
        $('cfOutSub').innerText = `赎回 ${d.redeemCount} 笔 · 领取 ${d.reward.toFixed(2)}（${d.rewardCount} 笔）`;
        $('cfNet').innerText = (d.in - d.out).toFixed(2);
        $('cfReinvest').innerText = d.reinvest.toFixed(2);
        $('cfReinvestSub').innerText = `复投 ${d.reinvestCount} 笔`;
    } else {
        let tIn=0,tOut=0,tReward=0,tReinvest=0,tInC=0,tRedeemC=0,tRewardC=0,tReC=0;
        dates.forEach(ds => {
            const d = dailyMap.get(ds) || { in:0, inCount:0, out:0, redeemCount:0, reward:0, rewardCount:0, reinvest:0, reinvestCount:0 };
            tIn += d.in; tInC += d.inCount;
            tOut += d.out; tRedeemC += d.redeemCount;
            tReward += d.reward; tRewardC += d.rewardCount;
            tReinvest += d.reinvest; tReC += d.reinvestCount;
        });
        $('cfIn').innerText = tIn.toFixed(2);
        $('cfInSub').innerText = `质押 ${tInC} 笔`;
        $('cfOut').innerText = tOut.toFixed(2);
        $('cfOutSub').innerText = `赎回 ${tRedeemC} 笔 · 领取 ${tReward.toFixed(2)}（${tRewardC} 笔）`;
        $('cfNet').innerText = (tIn - tOut).toFixed(2);
        $('cfReinvest').innerText = tReinvest.toFixed(2);
        $('cfReinvestSub').innerText = `复投 ${tReC} 笔`;
    }

    const tbody = $('cashflowTableBody');
    let html = '';
    tableDates.forEach(ds => {
        const d = dailyMap.get(ds) || { in:0, out:0, redeemPrincipal:0, reward:0, reinvest:0 };
        const net = d.in - d.out;
        html += `<tr>
            <td>${ds}</td>
            <td class="amount-cell" style="color:#10b981;">${d.in.toFixed(2)}</td>
            <td class="amount-cell" style="color:#f97316;">${(d.redeemPrincipal||0).toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${d.reward.toFixed(2)}</td>
            <td class="amount-cell" style="color:#f97316;">${d.out.toFixed(2)}</td>
            <td class="amount-cell" style="color:${net>=0?'#10b981':'#ef4444'};">${net.toFixed(2)}</td>
            <td class="amount-cell" style="color:#8b5cf6;">${d.reinvest.toFixed(2)}</td>
        </tr>`;
    });
    tbody.innerHTML = html || '<tr><td colspan="7" class="empty-state">暂无数据</td></tr>';

    if (!skipChart) {
        const canvas = $('cashflowChart');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (cashflowChart) cashflowChart.destroy();

        const labels = [], inData = [], outData = [], reinvestData = [], netData = [];
        dates.forEach(ds => {
            const d = dailyMap.get(ds) || { in:0, out:0, reinvest:0 };
            labels.push(ds.slice(5));
            inData.push(d.in);
            outData.push(d.out);
            reinvestData.push(d.reinvest);
            netData.push(d.in - d.out);
        });

        cashflowChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels,
                datasets: [
                    { label: '入金', data: inData, backgroundColor: '#10b981', borderRadius: 4 },
                    { label: '出金', data: outData, backgroundColor: '#f97316', borderRadius: 4 },
                    { label: '本金复投', data: reinvestData, backgroundColor: '#8b5cf6', borderRadius: 4 },
                    {
                        label: '资金净额',
                        data: netData,
                        backgroundColor: (ctx) => (ctx.raw >= 0 ? '#3b82f6' : '#ef4444'),
                        borderRadius: 4
                    }
                ]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                onHover: (e) => { if (e.native) e.native.target.style.cursor = 'pointer'; },
                onClick: (e, activeElements) => {
                    if (activeElements && activeElements.length > 0) {
                        const clickedDate = dates[activeElements[0].index];
                        if (clickedDate) {
                            cashflowChart.setActiveElements(activeElements);
                            cashflowChart.update('none');
                            $('cashflowDate').value = clickedDate;
                            updateCashflowCardsForDate(clickedDate);
                        }
                    } else {
                        cashflowChart.setActiveElements([]);
                        cashflowChart.update('none');
                        $('cashflowDate').value = '';
                        renderCashflow(true);
                    }
                },
                scales: {
                    y: { grid: { color: '#2a3a5a' }, ticks: { color: '#8899bb' } },
                    x: { ticks: { color: '#8899bb', maxRotation: 30 } }
                },
                plugins: {
                    legend: { labels: { color: '#e8edf5', font: { size: 10 } } },
                    tooltip: {
                        callbacks: {
                            label: c => `${c.dataset.label}: ${c.raw.toFixed(2)}`,
                            footer: items => {
                                if (!items.length) return '';
                                const get = name => items.find(i => i.dataset.label === name)?.raw || 0;
                                const net = get('入金') - get('出金');
                                return '净流入: ' + net.toFixed(2) + ' USDT';
                            }
                        }
                    }
                }
            }
        });
    }
}

function renderRedeem() {
    const tbody = $('redeemTableBody');
    if (!tbody) return;
    const dateVal = $('redeemDate')?.value || '';
    const search = ($('redeemSearch')?.value || '').toLowerCase().trim();

    let list = allStakeRecords.filter(isClosedOf);
    if (dateVal) list = list.filter(r => getDateStr(r.unstakeTime || r.unlockTime) === dateVal);
    if (search) list = list.filter(r => r.address.includes(search));
    list.sort((a, b) => (b.unstakeTime || b.unlockTime || 0) - (a.unstakeTime || a.unlockTime || 0));

    if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state">暂无数据</td></tr>';
        return;
    }
    tbody.innerHTML = list.map((r, i) => {
        const isRestaked = r.status === 'restaked';
        const profitDisplay = isRestaked ? profitOf(r).toFixed(2) : '--';
        const totalDisplay  = isRestaked ? totalOf(r).toFixed(2)  : principalOf(r).toFixed(2);
        return `<tr>
            <td>${i+1}</td>
            <td class="address-cell" onclick="copyAddress('${r.address}')">${shorten(r.address)}${isRestaked ? ' <span style="font-size:0.55rem;color:#c084fc;border:1px solid #c084fc;border-radius:3px;padding:0 3px;">复投</span>' : ''}</td>
            <td class="amount-cell">${principalOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${profitDisplay}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totalDisplay}</td>
            <td><span class="badge-duration ${r.product===0?'p15':'p30'}">${r.productText}</span></td>
            <td>${statusText(r.status)}</td>
            <td>${formatTime(r.unstakeTime || r.unlockTime)}</td>
        </tr>`;
    }).join('');
}

function renderReinvest() {
    const tbody = $('reinvestTableBody');
    if (!tbody) return;
    const dateVal = $('reinvestDate')?.value || '';
    const search = ($('reinvestSearch')?.value || '').toLowerCase().trim();

    const reinvestSet = getReinvestSet();
    const reinvestMatch = getReinvestMatch();
    let list = allStakeRecords.filter(r => reinvestSet.has(r.orderId));
    if (dateVal) list = list.filter(r => getDateStr(r.stakeTime) === dateVal);
    if (search) list = list.filter(r => r.address.includes(search));
    list.sort((a, b) => (b.stakeTime || 0) - (a.stakeTime || 0));

    if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-state">暂无数据</td></tr>';
        return;
    }
    tbody.innerHTML = list.map((r, i) => {
        const old = reinvestMatch.get(r.orderId);
        const oldProductCls = old && old.product === 0 ? 'p15' : 'p30';
        return `<tr>
            <td>${i+1}</td>
            <td class="address-cell" onclick="copyAddress('${r.address}')">${shorten(r.address)}</td>
            <td class="amount-cell">${principalOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${profitOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totalOf(r).toFixed(2)}</td>
            <td><span class="badge-duration ${r.product===0?'p15':'p30'}">${r.productText}</span></td>
            <td>${old ? ('#' + old.orderId) : '--'}</td>
            <td>${old ? `<span class="badge-duration ${oldProductCls}">${old.productText || '--'}</span>` : '--'}</td>
            <td>${formatTime(r.stakeTime)}</td>
        </tr>`;
    }).join('');
}

function renderExpired() {
    const tbody = $('expiredTableBody');
    if (!tbody) return;
    const search = ($('expiredSearch')?.value || '').toLowerCase().trim();
    const now = Math.floor(Date.now() / 1000);

    let list = allStakeRecords.filter(r => isActiveOf(r) && r.unlockTime > 0 && r.unlockTime <= now);
    if (search) list = list.filter(r => r.address.includes(search));
    list.sort((a, b) => (a.unlockTime || 0) - (b.unlockTime || 0));

    if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state">暂无数据</td></tr>';
        return;
    }
    tbody.innerHTML = list.map((r, i) => {
        const overdue = now - r.unlockTime;
        const overdueDays = Math.floor(overdue / 86400);
        const overdueHours = Math.floor((overdue % 86400) / 3600);
        return `<tr>
            <td>${i+1}</td>
            <td class="address-cell" onclick="copyAddress('${r.address}')">${shorten(r.address)}</td>
            <td class="amount-cell">${principalOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${profitOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totalOf(r).toFixed(2)}</td>
            <td><span class="badge-duration ${r.product===0?'p15':'p30'}">${r.productText}</span></td>
            <td>${formatTime(r.unlockTime)}</td>
            <td style="color:#f87171;">${overdueDays}d ${overdueHours}h</td>
        </tr>`;
    }).join('');
}

function switchTab(tab) {
    ['charts','daily','records','cashflow','redeem','reinvest','expired'].forEach(t => {
        $('tab-' + t).classList.toggle('active', t === tab);
        $('panel-' + t).classList.toggle('active', t === tab);
    });
    if (tab === 'charts') setTimeout(updateAllCharts, 300);
    if (tab === 'cashflow') setTimeout(renderCashflow, 100);
    if (tab === 'redeem') renderRedeem();
    if (tab === 'reinvest') renderReinvest();
    if (tab === 'expired') renderExpired();
}

function changeSettleHour(v) {
    dailyStartHour = Number(v);
    try { localStorage.setItem('angSettleHour', String(dailyStartHour)); } catch(e) {}
    refreshAllBySettleHour();
}

function refreshAllBySettleHour() {
    calcStatsFromRecords();
    updateStats();
    updateDailyStats();
    updateAllCharts();
    updateLeaderboard();
    applyFilters();
    renderCashflow();
    renderRedeem();
    renderReinvest();
    renderExpired();
    const rm = $('reportModal');
    if (rm && rm.style.display === 'flex') updateReportData();
}

function openReportModal() {
    if (allStakeRecords.length === 0) {
        alert('⚠️ 请先加载数据后再生成简报');
        return;
    }
    const nowTs = Math.floor(Date.now() / 1000);
    const todayBiz = getDateStr(nowTs);
    const [yy, mm, dd] = todayBiz.split('-').map(Number);
    const p = new Date(Date.UTC(yy, mm - 1, dd) - 86400 * 1000);
    const yesterdayBiz = `${p.getUTCFullYear()}-${pad2(p.getUTCMonth()+1)}-${pad2(p.getUTCDate())}`;

    $('reportStartDate').value = yesterdayBiz;
    $('reportEndDate').value = yesterdayBiz;

    updateReportData();
    $('reportModal').style.display = 'flex';
}

function updateReportData() {
    const startStr = document.getElementById('reportStartDate').value;
    const endStr = document.getElementById('reportEndDate').value;
    if (!startStr || !endStr) return;
    if (startStr > endStr) { alert('⚠️ 开始日期不能大于结束日期'); return; }

    const [sy, sm, sd] = startStr.split('-').map(Number);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const startTs = Math.floor(Date.UTC(sy, sm - 1, sd) / 1000) - 8 * 3600 + dailyStartHour * 3600;
    const endTs = Math.floor(Date.UTC(ey, em - 1, ed) / 1000) - 8 * 3600 + 86400 + dailyStartHour * 3600;
    const titleDate = startStr === endStr ? startStr : `${startStr} 至 ${endStr}`;

    const bjStartDisplay = fmtTsOffset(startTs, 8);
    const bjEndDisplay = fmtTsOffset(endTs, 8);
    const utcStartDisplay = fmtTsOffset(startTs, 0);
    const utcEndDisplay = fmtTsOffset(endTs, 0);

    const reinvestSet = getReinvestSet();

    let totalStakeAmt = 0, stakeCount = 0; const stakeAddrs = new Set();
    let firstStakeAmt = 0, firstStakeCount = 0; const firstStakeAddrs = new Set();
    let reinvestAmt = 0, reinvestCount = 0; const reinvestAddrs = new Set();
    let p15Amt = 0, p15Count = 0; const p15Addrs = new Set();
    let p30Amt = 0, p30Count = 0; const p30Addrs = new Set();
    let redeemPrincipalAmt = 0, redeemPrincipalCount = 0; const redeemPrincipalAddrs = new Set();
    let rewardClaimAmt = 0, rewardClaimCount = 0; const rewardClaimAddrs = new Set();
    let redeemAmt = 0, redeemCount = 0; const redeemAddrs = new Set();

    allStakeRecords.forEach(r => {
        if (r.stakeTime >= startTs && r.stakeTime < endTs) {
            const amt = principalOf(r);
            totalStakeAmt += amt;
            stakeCount++;
            stakeAddrs.add(r.address);

            if (reinvestSet.has(r.orderId)) {
                reinvestAmt += amt; reinvestCount++; reinvestAddrs.add(r.address);
            } else {
                firstStakeAmt += amt; firstStakeCount++; firstStakeAddrs.add(r.address);
            }

            if (r.product === 0) { p15Amt += amt; p15Count++; p15Addrs.add(r.address); }
            else if (r.product === 1) { p30Amt += amt; p30Count++; p30Addrs.add(r.address); }
        }

        // 本金赎回（按赎回时间）
        if (isClosedOf(r)) {
            const ts = r.unstakeTime || r.redeemedAt || r.unlockTime;
            if (ts >= startTs && ts < endTs) {
                redeemPrincipalAmt += principalOf(r);
                redeemPrincipalCount++;
                redeemPrincipalAddrs.add(r.address);
            }
        }
        // 收益领取（仅 restaked，按复投新单 stakeTime）
        const claimTs = getProfitClaimTs(r);
        if (claimTs && claimTs >= startTs && claimTs < endTs) {
            rewardClaimAmt += profitOf(r);
            rewardClaimCount++;
            rewardClaimAddrs.add(r.address);
        }
    });

    // 实际出金 = 本金赎回 + 复投领取收益
    redeemAmt = redeemPrincipalAmt + rewardClaimAmt;
    redeemCount = redeemPrincipalCount + rewardClaimCount;
    redeemAddrs.clear();
    redeemPrincipalAddrs.forEach(a => redeemAddrs.add(a));
    rewardClaimAddrs.forEach(a => redeemAddrs.add(a));
    // 资金净额 = 质押金额 - 实际出金
    const netAmt = totalStakeAmt - redeemAmt;

    const fmt = num => num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const p15Pct = totalStakeAmt > 0 ? (p15Amt / totalStakeAmt * 100).toFixed(2) : '0.00';
    const p30Pct = totalStakeAmt > 0 ? (p30Amt / totalStakeAmt * 100).toFixed(2) : '0.00';
    const firstPct = totalStakeAmt > 0 ? (firstStakeAmt / totalStakeAmt * 100).toFixed(2) : '0.00';
    const reinvestPct = totalStakeAmt > 0 ? (reinvestAmt / totalStakeAmt * 100).toFixed(2) : '0.00';

    const html = `
        <div style="font-family: sans-serif;">
            <div style="font-size: 1.1rem; font-weight: 700; color: #3b82f6; margin-bottom: 4px;">ANG数据简报｜${titleDate}</div>
            <div style="color: #8899bb; font-size: 0.72rem; margin-bottom: 4px; line-height: 1.6;">⏰ 北京时间：${bjStartDisplay} → ${bjEndDisplay}</div>
            <div style="color: #8899bb; font-size: 0.72rem; margin-bottom: 16px; line-height: 1.6;">⛓️ 链上时间(UTC)：${utcStartDisplay} → ${utcEndDisplay}</div>

            <div style="background: #111827; border-radius: 8px; padding: 12px; margin-bottom: 12px;">
                <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px;">📥 质押金额：<span style="color: #10b981; font-size: 1.1rem;">${fmt(totalStakeAmt)} USDT</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem; margin-bottom: 4px;"><span>新增订单</span><span>${stakeCount} 笔</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem;"><span>质押钱包（去重）</span><span>${stakeAddrs.size} 个</span></div>
                <div style="border-top: 1px dashed #2a3a5a; margin-top: 8px; padding-top: 8px;">
                    <div style="display: flex; justify-content: space-between; font-size: 0.8rem;">
                        <span style="color: #8899bb;">├ 首次质押</span>
                        <span><span style="color:#22c55e;font-weight:600;">${fmt(firstStakeAmt)}</span> USDT｜${firstStakeCount} 笔｜${firstStakeAddrs.size} 钱包｜占 ${firstPct}%</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 0.8rem; margin-top: 4px;">
                        <span style="color: #8899bb;">└ 复投质押</span>
                        <span><span style="color:#8b5cf6;font-weight:600;">${fmt(reinvestAmt)}</span> USDT｜${reinvestCount} 笔｜${reinvestAddrs.size} 钱包｜占 ${reinvestPct}%</span>
                    </div>
                </div>
            </div>

            <div style="background: #111827; border-radius: 8px; padding: 12px; margin-bottom: 16px;">
                <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px;">📤 实际出金：<span style="color: #f97316; font-size: 1.1rem;">${fmt(redeemAmt)} USDT</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem; margin-bottom: 4px;"><span>├ 本金赎回</span><span><span style="color:#f97316;font-weight:600;">${fmt(redeemPrincipalAmt)}</span> USDT｜${redeemPrincipalCount} 笔｜${redeemPrincipalAddrs.size} 钱包</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem;"><span>└ 复投领取收益</span><span><span style="color:#fbbf24;font-weight:600;">${fmt(rewardClaimAmt)}</span> USDT｜${rewardClaimCount} 笔｜${rewardClaimAddrs.size} 钱包</span></div>
            </div>

            <div style="background: #111827; border-radius: 8px; padding: 12px; margin-bottom: 16px;">
                <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px;">💵 资金净额：<span style="color: ${netAmt >= 0 ? '#22c55e' : '#f87171'}; font-size: 1.1rem;">${netAmt >= 0 ? '+' : ''}${fmt(netAmt)} USDT</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem;"><span>质押金额 − 实际出金</span><span>${fmt(totalStakeAmt)} − ${fmt(redeemAmt)}</span></div>
            </div>

            <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px; font-size: 0.9rem;">📊 产品周期分布：</div>
            <div style="font-size: 0.8rem; line-height: 1.8; color: #8899bb;">
                <div>🟦 15 天：<span style="color:#60a5fa;font-weight:600;">${fmt(p15Amt)} USDT</span>｜占 ${p15Pct}%｜${p15Count} 笔｜${p15Addrs.size} 个钱包</div>
                <div>🟪 30 天：<span style="color:#a78bfa;font-weight:600;">${fmt(p30Amt)} USDT</span>｜占 ${p30Pct}%｜${p30Count} 笔｜${p30Addrs.size} 个钱包</div>
            </div>

            <div style="color: #64748b; font-size: 0.7rem; margin-top: 16px; text-align: center; border-top: 1px solid #2a3a5a; padding-top: 10px;">
                注：质押金额 = 首次质押 + 复投质押；周期分布含复投。<br>
                详细数据：https://www.ganaweb3.top/ang
            </div>
        </div>
    `;
    document.getElementById('reportContent').innerHTML = html;

    currentReportText = `ANG数据简报｜${titleDate}
北京时间：${bjStartDisplay} → ${bjEndDisplay}
链上时间(UTC)：${utcStartDisplay} → ${utcEndDisplay}

质押金额：${fmt(totalStakeAmt)} USDT
新增订单：${stakeCount} 笔
质押钱包（去重地址）：${stakeAddrs.size} 个
├ 首次质押：${fmt(firstStakeAmt)} USDT｜${firstStakeCount} 笔｜${firstStakeAddrs.size} 个钱包｜占 ${firstPct}%
└ 复投质押：${fmt(reinvestAmt)} USDT｜${reinvestCount} 笔｜${reinvestAddrs.size} 个钱包｜占 ${reinvestPct}%

实际出金：${fmt(redeemAmt)} USDT
├ 本金赎回：${fmt(redeemPrincipalAmt)} USDT｜${redeemPrincipalCount} 笔｜${redeemPrincipalAddrs.size} 个钱包
└ 复投领取收益：${fmt(rewardClaimAmt)} USDT｜${rewardClaimCount} 笔｜${rewardClaimAddrs.size} 个钱包

资金净额：${fmt(netAmt)} USDT（质押金额 − 实际出金 = ${fmt(totalStakeAmt)} − ${fmt(redeemAmt)}）

产品周期分布：
15 天：${fmt(p15Amt)} USDT｜占 ${p15Pct}%｜${p15Count} 笔｜${p15Addrs.size} 个钱包
30 天：${fmt(p30Amt)} USDT｜占 ${p30Pct}%｜${p30Count} 笔｜${p30Addrs.size} 个钱包

注：质押金额 = 首次质押 + 复投质押；周期分布含复投。
详细数据：https://www.ganaweb3.top/ang`;
}

function copyReportText() {
    if (!currentReportText) return;
    navigator.clipboard.writeText(currentReportText).then(() => {
        alert('✅ 文字报告已复制到剪贴板');
    }).catch(err => alert('❌ 复制失败：' + err.message));
}

// ================================================================
// 导出到 window
// ================================================================
window.connectWallet = connectWallet;
window.verifyAccess = verifyAccess;
window.backToLogin = backToLogin;
window.copyPayWallet = copyPayWallet;
window.logout = logout;
window.switchTab = switchTab;
window.setTrendRange = setTrendRange;
window.setExpiryRange = setExpiryRange;
window.setDailyStatsRange = setDailyStatsRange;
window.setAddressTrendRange = setAddressTrendRange;
window.applyFilters = applyFilters;
window.toggleCard = toggleCard;
window.refreshLPPool = refreshLPPool;
window.clearFilters = clearFilters;
window.copyAddress = copyAddress;
window.renderCashflow = renderCashflow;
window.renderRedeem = renderRedeem;
window.renderReinvest = renderReinvest;
window.renderExpired = renderExpired;
window.openReportModal = openReportModal;
window.closeReportModal = closeReportModal;
window.copyReportText = copyReportText;
window.downloadReportImage = downloadReportImage;
window.updateReportData = updateReportData;
window.changeSettleHour = changeSettleHour;

// ================================================================
// 启动
// ================================================================
window.addEventListener('load', async () => {
    const savedHour = localStorage.getItem('angSettleHour');
    if (savedHour !== null) dailyStartHour = Number(savedHour);
    const sel = $('settleHourSelect');
    if (sel) sel.value = String(dailyStartHour);

    const ok = await checkSession();
    if (!ok) {
        $('loginOverlay').style.display = 'flex';
        $('mainApp').style.display = 'none';
    }
});
