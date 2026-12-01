// ============ 展示端应用层：登录鉴权 / 云端数据 / 图表 / 日历墙 / 事件绑定 ============

// ================================================================
// 配置
// ================================================================
const CONFIG = {
    API_BASE: '/api',
    PROJECT_ID: 'dev',
    ACCESS_PASSWORD: 'dev-2025',
};

let payInfo = {
    receiveWallet: '--',
    price: { SINGLE: 5, MONTHLY: 15 },
    duration: { SINGLE: 86400, MONTHLY: 2592000 },
    contact: { TG: '--', QQ: '3751235417' }
};

// ================================================================
// 状态
// ================================================================
let userAddress = null;
let accessPassword = CONFIG.ACCESS_PASSWORD;
let accessInfo = null;

let queryResults = [];
let allStakeRecords = [];
let filteredResults = [];
let trendRange = 15;           // 每日趋势默认 15 天
let expiryRange = 31;          // 未来每日到期默认 30 天
let addressTrendRange = 15;    // 每日地址趋势默认 15 天
let dailyStatsRange = 30;      // 每日统计显示范围：30/90/0=全部
let dailyStartHour = 8;   // 结算口径：8=北京8点(UTC0)，0=北京0点(UTC16)
let stats = {
    totalStaked: 0, activeStaked: 0,
    staked15d: 0, staked30d: 0,
    unlock2d: 0, unlock7d: 0, unlock15d: 0,
    lpBalance: 0
};
let trendChart, unlockChart, expiryChart, addressTrendChart, cashflowChart;
let calendarCursor = null, calendarSelectedDate = '', calendarToday = '';
let calendarRangeStart = '', calendarRangeEnd = '';
let calendarWallData = new Map();

// ================================================================
// 工具
// ================================================================

// 新增时间辅助函数

async function connectWallet() {
    if (!window.ethereum) {
        alert('请安装 MetaMask 或 TP 钱包');
        return;
    }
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
        const nonce = 'dev-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
        const message = `DEV 数据展示端登录\n\n地址: ${userAddress}\nNonce: ${nonce}\n签发时间: ${new Date().toISOString()}`;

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
                address: userAddress,
                password: accessPassword,
                signature,
                message
            })
        });
        const result = await res.json();

        if (result.success) {
            accessInfo = result;
            sessionStorage.setItem('dev_access_password', accessPassword);
            sessionStorage.setItem('dev_access_address', userAddress);
            sessionStorage.setItem('dev_access_info', JSON.stringify(result));
            sessionStorage.setItem('dev_signed_at', String(Date.now()));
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

async function enterApp() {
    $('loginOverlay').style.display = 'none';
    $('mainApp').style.display = 'block';
    $('headerWallet').innerText = shorten(accessInfo.address);
    $('headerExpire').innerText = accessInfo.expireAtText || '永久';

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
    
    $('filterDate').value = todayStr;
    if ($('cashflowDate')) $('cashflowDate').value = todayStr;
    if ($('redeemDate')) $('redeemDate').value = todayStr;
    if ($('reinvestDate')) $('reinvestDate').value = todayStr;

    await loadCloudData();
}

function logout() {
    if (!confirm('确认退出？')) return;
    sessionStorage.removeItem('dev_access_password');
    sessionStorage.removeItem('dev_access_address');
    sessionStorage.removeItem('dev_access_info');
    sessionStorage.removeItem('dev_signed_at');
    location.reload();
}

async function checkSession() {
    const addr = sessionStorage.getItem('dev_access_address');
    const info = sessionStorage.getItem('dev_access_info');
    const signedAt = Number(sessionStorage.getItem('dev_signed_at') || 0);

    if (!addr || !info) return false;
    if (!signedAt || Date.now() - signedAt > 12 * 3600 * 1000) {
        sessionStorage.removeItem('dev_access_password');
        sessionStorage.removeItem('dev_access_address');
        sessionStorage.removeItem('dev_access_info');
        sessionStorage.removeItem('dev_signed_at');
        return false;
    }

    userAddress = addr;
    accessInfo = JSON.parse(info);

    $('loginOverlay').style.display = 'none';
    $('mainApp').style.display = 'block';
    $('headerWallet').innerText = shorten(accessInfo.address);
    $('headerExpire').innerText = accessInfo.expireAtText || '永久';

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
    
    $('filterDate').value = todayStr;
    if ($('cashflowDate')) $('cashflowDate').value = todayStr;
    if ($('redeemDate')) $('redeemDate').value = todayStr;
    if ($('reinvestDate')) $('reinvestDate').value = todayStr;

    await loadCloudData();
    return true;
}

async function loadCloudData() {
    try {
        const res = await fetch(`${CONFIG.API_BASE}/?projectId=${CONFIG.PROJECT_ID}`, {
            headers: {
                'X-Access-Password': accessPassword,
                'X-Access-Address': userAddress
            }
        });
        const result = await res.json();
        if (!result.success || !result.data) { alert('ℹ️ 暂无数据'); return; }

        const cloudData = result.data;
        const fixRec = r => {
            r.address = (r.address || '').toLowerCase();
            if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
            return r;
        };

        queryResults = (cloudData.records || []).map(fixRec);
        allStakeRecords = (cloudData.allRecords || []).map(fixRec);

        if (cloudData.stats) stats = Object.assign(stats, cloudData.stats);

        // 兼容 stats.dailyStartHour 和顶层 dailyStartHour
        const cloudStartHour = cloudData?.stats?.dailyStartHour ?? cloudData?.dailyStartHour;
        const localPref = localStorage.getItem('devSettleHour');
        if (localPref === null && cloudStartHour !== undefined && cloudStartHour !== null) {
            dailyStartHour = Number(cloudStartHour);
        }
        const sel = document.getElementById('settleHourSelect');
        if (sel) sel.value = String(dailyStartHour);

        calcStatsFromRecords();
        applyFilters();
        updateStats();
        updateDailyStats();
        updateAllCharts();
        updateLeaderboard();
        
        // 新增面板渲染，通过 setTimeout 确保 DOM 完全就绪
        setTimeout(() => {
            renderCashflow();
            renderRedeem();
            renderReinvest();
            renderExpired();
        }, 100);
    } catch (e) {
        console.error('加载数据失败:', e);
        alert('❌ 加载数据失败: ' + (e.message || e));
    }
}

async function refreshLPPool() {
    await loadCloudData();
    alert('✅ LP池余额已刷新: ' + (stats.lpBalance || 0).toFixed(2) + ' UUSD');
}

function calcStatsFromRecords() {
    const now = Math.floor(Date.now() / 1000);
    stats.totalStaked = 0; stats.activeStaked = 0;
    stats.staked15d = 0; stats.staked30d = 0;
    stats.unlock2d = 0; stats.unlock7d = 0; stats.unlock15d = 0;

    allStakeRecords.forEach(r => { stats.totalStaked += principalOf(r); });

    queryResults.forEach(r => {
        if (r.status !== 1) return;
        const p = principalOf(r);
        stats.activeStaked += p;
        if (r.product === 0) stats.staked15d += p;
        else if (r.product === 1) stats.staked30d += p;

        const amt = totalOf(r);
        const remain = r.unlockTime - now;
        if (remain <= 2*86400)  stats.unlock2d  += amt;
        if (remain <= 7*86400)  stats.unlock7d  += amt;
        if (remain <= 15*86400) stats.unlock15d += amt;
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
    $('lpBalance').innerText = (stats.lpBalance || 0).toFixed(2);
    $('resultCount').innerText = queryResults.length;

    const lp = stats.lpBalance || 0;
    const active = stats.activeStaked || 0;

    $('activePct').innerText = '占LP ' + (lp > 0 ? (active / lp * 100) : 0).toFixed(2) + '%';
    $('p15Pct').innerText = '占比 ' + (active > 0 ? (stats.staked15d / active * 100) : 0).toFixed(2) + '%';
    $('p30Pct').innerText = '占比 ' + (active > 0 ? (stats.staked30d / active * 100) : 0).toFixed(2) + '%';
    $('unlock2dPct').innerText = '占LP ' + (lp > 0 ? (stats.unlock2d / lp * 100) : 0).toFixed(2) + '%';
    $('unlock7dPct').innerText = '占LP ' + (lp > 0 ? (stats.unlock7d / lp * 100) : 0).toFixed(2) + '%';
    $('unlock15dPct').innerText = '占LP ' + (lp > 0 ? (stats.unlock15d / lp * 100) : 0).toFixed(2) + '%';

    // 新增卡片
    let directStaked = 0;
    let reinvestedStaked = 0;
    queryResults.forEach(r => {
        if (r.status !== 1) return;
        const p = principalOf(r);
        if (!r.previousOrderId || r.previousOrderId === 0) {
            directStaked += p;
        } else {
            reinvestedStaked += p;
        }
    });
    $('directStaked').innerText = directStaked.toFixed(2);
    $('reinvestedStaked').innerText = reinvestedStaked.toFixed(2);

    const bubble = lp > 0 ? active / lp : 0;
    $('bubbleValue').innerText = bubble.toFixed(2);

    const coverage = active > 0 ? lp / active * 100 : 0;
    $('coverageRate').innerText = coverage.toFixed(2) + '%';

    // ===== 含收益口径（真实兑付压力：本金 + 待付收益） =====
    let activeWithProfit = 0;
    queryResults.forEach(r => {
        if (r.status !== 1) return;
        activeWithProfit += totalOf(r);   // totalOf 已兼容 amountWithProfit
    });
    const bubbleWithProfit   = lp > 0 ? activeWithProfit / lp : 0;
    const coverageWithProfit = activeWithProfit > 0 ? lp / activeWithProfit * 100 : 0;

    const hintEl = document.getElementById('bubbleCoverageHint');
    if (hintEl) {
        const danger = bubbleWithProfit >= 1;   // 泡沫≥1 说明LP不够兑付全部
        const c1 = danger ? '#f87171' : '#22c55e';
        const c2 = danger ? '#f87171' : '#22c55e';
        hintEl.innerHTML =
            `💡 含收益泡沫: <b style="color:${c1}">${bubbleWithProfit.toFixed(2)}</b>` +
            ` · 覆盖率: <b style="color:${c2}">${coverageWithProfit.toFixed(2)}%</b>` +
            `<span style="color:#4a5a7a;margin-left:6px;">（活跃本金+收益 / LP）</span>`;
    }

    // ===== 总复投率：复投新单本金 / 赎回旧单本金 =====
    let cumReinvest = 0;   // 分子：previousOrderId>0 的复投新单本金
    let cumRedeem   = 0;   // 分母：status 2/3 的赎回旧单本金
    allStakeRecords.forEach(r => {
        if (r.previousOrderId > 0) cumReinvest += principalOf(r);
        if (r.status === 2 || r.status === 3) cumRedeem += principalOf(r);
    });
    const rrEl = document.getElementById('reinvestRate');
    if (rrEl) {
        if (cumRedeem > 0) {
            const cumRate = cumReinvest / cumRedeem * 100;
            rrEl.innerText = '复投率 ' + cumRate.toFixed(2) + '%';
            rrEl.style.color = cumRate >= 50 ? '#22c55e' : '#fbbf24';
            rrEl.title = `复投 ${cumReinvest.toFixed(2)} / 赎回本金 ${cumRedeem.toFixed(2)} UUSD`;
        } else {
            rrEl.innerText = '复投率 --';
            rrEl.style.color = '#fbbf24';
            rrEl.title = '';
        }
    }
}

function setAddressTrendRange(days, btn) {
    addressTrendRange = days;
    document.querySelectorAll('.address-range-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    updateAddressTrendChart();
}

function updateUnlockChart() {
    const ctx = $('unlockChart').getContext('2d');
    if (unlockChart) unlockChart.destroy();
    const now = Math.floor(Date.now()/1000);
    const buckets = [
        { label: '已到期', test: r => r <= 0 },
        { label: '0-3天', test: r => r>0 && r<=259200 },
        { label: '3-6天', test: r => r>259200 && r<=518400 },
        { label: '6-9天', test: r => r>518400 && r<=777600 },
        { label: '9-12天', test: r => r>777600 && r<=1036800 },
        { label: '12-15天', test: r => r>1036800 && r<=1296000 },
        { label: '15-20天', test: r => r>1296000 && r<=1728000 },
        { label: '20-25天', test: r => r>1728000 && r<=2160000 },
        { label: '25-30天', test: r => r>2160000 && r<=2592000 }
    ];
    const labels = buckets.map(b => b.label);
    const pArr = new Array(buckets.length).fill(0);
    const yArr = new Array(buckets.length).fill(0);
    queryResults.forEach(r => {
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
    queryResults.forEach(r => {
        if (r.status !== 1 || r.unlockTime <= 0) return;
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
        const ds = `${dUtc.getUTCFullYear()}-${String(dUtc.getUTCMonth()+1).padStart(2,'0')}-${String(dUtc.getUTCDate()).padStart(2,'0')}`;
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
                        footer: items => items.length ? '当日合计: ' + items.reduce((s,i)=>s+i.raw,0).toFixed(2) + ' UUSD' : ''
                    }
                }
            }
        }
    });
}

function updateLeaderboard() {
    const tbody = $('leaderboardBody');
    const hasQuery = queryResults && queryResults.length > 0;
    const hasHistory = allStakeRecords && allStakeRecords.length > 0;
    if (!hasQuery && !hasHistory) {
        tbody.innerHTML = '<tr><td colspan="11" class="empty-state">暂无数据</td></tr>';
        return;
    }
    const { list, totalActive, totalCumulative } = buildLeaderboardData();
    const sorted = list
        .sort((a, b) => (b.active - a.active) || (b.cumulative - a.cumulative))
        .slice(0, 500);

    let html = '';
    sorted.forEach((it, i) => {
        const rank = i + 1;
        let rankClass = 'rank-badge';
        if (rank === 1) rankClass += ' rank-1';
        else if (rank === 2) rankClass += ' rank-2';
        else if (rank === 3) rankClass += ' rank-3';
        const activePct = totalActive > 0 ? (it.active / totalActive * 100) : 0;
        const cumPct = totalCumulative > 0 ? (it.cumulative / totalCumulative * 100) : 0;
        html += `<tr>
            <td><span class="${rankClass}">${rank}</span></td>
            <td class="address-cell" onclick="copyAddress('${it.address}')" title="${it.address}">${shorten(it.address)}</td>
            <td class="amount-cell">${it.active.toFixed(2)}</td>
            <td class="amount-cell" style="color:#94a3b8;">${it.cumulative.toFixed(2)}</td>
            <td class="amount-cell" style="color:#e8edf5;">${it.count}</td>
            <td class="amount-cell" style="color:#60a5fa;">${it.p15.toFixed(2)}</td>
            <td class="amount-cell" style="color:#a78bfa;">${it.p30.toFixed(2)}</td>
            <td class="amount-cell" style="color:#8b5cf6;">${it.reinvest.toFixed(2)}</td>
            <td class="amount-cell" style="color:#22c55e;">${activePct.toFixed(2)}%</td>
            <td class="amount-cell" style="color:#f59e0b;">${cumPct.toFixed(2)}%</td>
            <td style="font-size:0.7rem;">${it.nextExpiry ? formatTime(it.nextExpiry) : '--'}</td>
        </tr>`;
    });
    tbody.innerHTML = html;
}

function updateDailyStats() {
    const map = new Map();
    function ensureDay(ds) {
        if (!map.has(ds)) map.set(ds, { stake:0, active:0, p15:0, p30:0, reinvest:0, redeem:0 });
        return map.get(ds);
    }
    allStakeRecords.forEach(r => {
        if (r.stakeTime > 0) {
            const d = ensureDay(getDateStr(r.stakeTime));
            const p = principalOf(r);
            d.stake += p;
            if (r.status === 1 && r.unlockTime > 0) d.active += p;
            if (r.product === 0) d.p15 += p;
            if (r.product === 1) d.p30 += p;
            if (r.previousOrderId > 0) d.reinvest += p;   // 【修改】
        }
        if (r.status === 2 || r.status === 3) {           // 【修改】
            const ts = r.redeemedAt || r.unlockTime;
            if (ts > 0) ensureDay(getDateStr(ts)).redeem += totalOf(r);
        }
    });
    const allSorted = Array.from(map.keys()).sort().reverse();
    const sorted = dailyStatsRange > 0 ? allSorted.slice(0, dailyStatsRange) : allSorted;
    const tbody = $('dailyStatsBody');
    if (!sorted.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty-state">暂无数据</td></tr>'; return; }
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
        if (type === 'stake' && r.status !== 1) return false;
        if (type === 'reinvest' && r.status !== 3) return false;
        if (type === 'redeem' && r.status !== 2) return false;
        if (dateStart && (r.stakeTime < dateStart || r.stakeTime >= dateEnd)) return false;
        if (search && !r.address.toLowerCase().includes(search)) return false;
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
    if (!filteredResults.length) { tbody.innerHTML = '<tr><td colspan="10" class="empty-state">无匹配记录</td></tr>'; return; }
    const now = Math.floor(Date.now()/1000);

    const sorted = [...filteredResults].sort((a, b) => (b.stakeTime || 0) - (a.stakeTime || 0));

    const MAX_RENDER = 1000;
    const toRender = sorted.slice(0, MAX_RENDER);

    tbody.innerHTML = toRender.map((r, i) => {
        // 先判状态
        let s, cls;
        if (r.status === 2) {
            s = '已赎回';
            cls = 'status-unlocked';
        } else if (r.status === 3) {
            s = '已复投';
            cls = 'status-unlocked';
        } else if (r.unlockTime <= now) {
            s = '可赎回';
            cls = 'status-unlocked';
        } else {
            s = '锁仓';
            cls = 'status-locked';
        }
        const pCls = r.product === 0 ? 'p15' : '';
        
        // --- 颜色与标签配置 ---
        // 1. 直接质押：天空蓝
        let principalColor = '#38bdf8'; 
        let tagHtml = '<span style="font-size:0.55rem;background:rgba(56,189,248,0.15);color:#38bdf8;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #38bdf8;">直</span>';
        if (r.status === 3) {
            // 2. 被复投的旧单：紫罗兰
            principalColor = '#c084fc'; 
            tagHtml = '<span style="font-size:0.55rem;background:rgba(192,132,252,0.15);color:#c084fc;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #c084fc;">转</span>';
        } else if (r.previousOrderId > 0) {
            // 3. 复投产生的新单：亮绿
            principalColor = '#34d399'; 
            tagHtml = '<span style="font-size:0.55rem;background:rgba(52,211,153,0.15);color:#34d399;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #34d399;">复</span>';
        }

        // 针对被复投的订单，状态文字专门染色
        const statusStyle = r.status === 2 ? 'style="color:#22c55e;"'
                                     : r.status === 3 ? 'style="color:#c084fc;"'
                                     : '';

        return `<tr>
            <td>${i+1}</td>
            <td class="address-cell" onclick="copyAddress('${r.address}')">${shorten(r.address)}</td>
            <td class="amount-cell" style="color:${principalColor}; font-weight:700;">
                ${principalOf(r).toFixed(2)}${tagHtml}
            </td>
            <td class="amount-cell" style="color:#ef4444;">${profitOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totalOf(r).toFixed(2)}</td>
            <td><span class="badge-duration ${pCls}">${r.productText || '--'}</span></td>
            <td>${formatTime(r.stakeTime)}</td>
            <td>${formatTime(r.unlockTime)}</td>
            <td class="${cls}">${timeRemain(r.unlockTime - now)}</td>
            <td class="${cls}" ${statusStyle}>${s}</td>
        </tr>`;
    }).join('');

    if (sorted.length > MAX_RENDER) {
        tbody.innerHTML += `<tr><td colspan="10" class="empty-state" style="color:#fbbf24;">
            ⚠️ 仅显示前 ${MAX_RENDER} 条，共 ${sorted.length} 条，请缩小筛选范围（如选择日期或输入地址）
        </td></tr>`;
    }
}

function switchTab(tab) {
    ['charts', 'daily', 'records', 'cashflow', 'redeem', 'reinvest', 'expired'].forEach(t => {
        $('tab-' + t).classList.toggle('active', t === tab);
        $('panel-' + t).classList.toggle('active', t === tab);
    });
    if (tab === 'charts') setTimeout(updateAllCharts, 300);
    if (tab === 'cashflow') setTimeout(renderCashflow, 100); // 延时 100ms 确保 DOM 显示
    if (tab === 'redeem') renderRedeem();
    if (tab === 'reinvest') renderReinvest();
    if (tab === 'expired') renderExpired();
}

function setDailyStatsRange(days, btn) {
    dailyStatsRange = days;
    document.querySelectorAll('.daily-stats-range-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    updateDailyStats();
}

function updateAllCharts() {
    updateTrendChart();
    updateUnlockChart();
    updateExpiryChart();
    updateAddressTrendChart();
    refreshCalendarWall();
}

function renderExpired() {
    const tbody = document.getElementById('expiredTableBody');
    if (!tbody) return;
    const search = (document.getElementById('expiredSearch')?.value || '').toLowerCase().trim();
    const now = Math.floor(Date.now() / 1000);

    let list = queryResults.filter(r => r.status === 1 && r.unlockTime > 0 && r.unlockTime <= now);
    if (search) list = list.filter(r => r.address.toLowerCase().includes(search));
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
            <td><span class="badge-duration ${r.product===0?'p15':''}">${r.productText}</span></td>
            <td>${formatTime(r.unlockTime)}</td>
            <td style="color:#f87171;">${overdueDays}d ${overdueHours}h</td>
        </tr>`;
    }).join('');
}

// ================================================================
// 启动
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
window.changeCalendarMonth = changeCalendarMonth;
window.selectCalendarDate = selectCalendarDate;
window.refreshCalendarWall = refreshCalendarWall;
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

function changeSettleHour(v) {
    dailyStartHour = Number(v);
    try { localStorage.setItem('devSettleHour', String(dailyStartHour)); } catch(e) {}
    refreshAllBySettleHour();
}

function refreshAllBySettleHour() {
    calcStatsFromRecords();
    updateStats();
    updateDailyStats();
    updateAllCharts();
    updateLeaderboard();
    applyFilters();     // ← 质押记录跟随口径
    renderCashflow();
    renderRedeem();
    renderReinvest();
    renderExpired();
    const rm = document.getElementById('reportModal');
    if (rm && rm.style.display === 'flex') updateReportData();
}

window.changeSettleHour = changeSettleHour;

window.addEventListener('load', async () => {
    const savedHour = localStorage.getItem('devSettleHour');
    if (savedHour !== null) dailyStartHour = Number(savedHour);
    const sel = document.getElementById('settleHourSelect');
    if (sel) sel.value = String(dailyStartHour);
    refreshCalendarWall();
    const ok = await checkSession();
    if (!ok) {
        $('loginOverlay').style.display = 'flex';
        $('mainApp').style.display = 'none';
    }
});
