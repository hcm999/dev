// ============ 管理端应用层：状态 / 查询流程 / 表格 / 事件绑定 ============

let provider, stakingContract, usdtContract, pairContract;
let uusdAddress = null, devAddress = null, pairAddress = CONFIG.PAIR;
let uusdDecimals = 18;
let isQuerying = false, failedAddresses = [];
let lastScannedOrderId = 0;
let queryResults = [], allStakeRecords = [];
let filteredResults = [];
let dailyStartHour = 8;   // 结算口径：8=北京8点(UTC0)，0=北京0点(UTC16)
let trendRange = 15;           // 每日趋势默认 15 天
let expiryRange = 31;          // 未来每日到期默认 30 天
let addressTrendRange = 15;    // 每日地址趋势默认 15 天
let dailyStatsRange = 30;      // 每日统计显示范围：30/90/0=全部
let stats = {
    totalStaked: 0, activeStaked: 0,
    staked15d: 0, staked30d: 0,
    unlock2d: 0, unlock7d: 0, unlock15d: 0,
    lpBalance: 0, totalOrders: 0
};
let trendChart, unlockChart, expiryChart, addressTrendChart, cashflowChart;
let calendarCursor = null, calendarSelectedDate = '', calendarToday = '';
let calendarRangeStart = '', calendarRangeEnd = '';
let calendarWallData = new Map();

let uploadedMaxId = 0;            
let uploadedActiveIds = new Set(); 
let currentReportText = '';

function addLog(msg, type = 'info') {
    const logBox = document.getElementById('queryLog');
    const cls = type === 'ok' ? 'log-ok' : type === 'err' ? 'log-err' : 'log-info';
    const time = new Date().toLocaleTimeString();
    logBox.innerHTML += `<div class="${cls}">[${time}] ${msg}</div>`;
    logBox.scrollTop = logBox.scrollHeight;
    while(logBox.children.length > 200) logBox.removeChild(logBox.firstChild);
}

function formatEther(wei, dec = 18) {
    try { return parseFloat(ethers.formatUnits(wei, dec)).toFixed(2); } catch { return "0.00"; }
}

function sleep(ms) { return new Promise(r=>setTimeout(r,ms)); }

function getProductText(product) { return product === 0 ? '15天' : '30天'; }

function getStatusText(status) {
    const map = { 0: '不存在', 1: '质押中', 2: '已赎回', 3: '已复投' };
    return map[status] || '未知';
}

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

function parseOrder(raw) {
    if (!raw) return null;
    try {
        return {
            id: Number(raw.id ?? raw[0] ?? 0),
            user: raw.user ?? raw[1] ?? '0x0000000000000000000000000000000000000000',
            principal: raw.principal ?? raw[2] ?? 0n,
            product: Number(raw.product ?? raw[3] ?? 0),
            startTime: Number(raw.startTime ?? raw[4] ?? 0),
            endTime: Number(raw.endTime ?? raw[5] ?? 0),
            computility: raw.computility ?? raw[6] ?? 0n,
            profitBasis: raw.profitBasis ?? raw[7] ?? 0n,
            collectionAmount: raw.collectionAmount ?? raw[8] ?? 0n,
            previousOrderId: Number(raw.previousOrderId ?? raw[9] ?? 0),
            nextOrderId: Number(raw.nextOrderId ?? raw[10] ?? 0),
            redeemedAt: Number(raw.redeemedAt ?? raw[11] ?? 0),
            settled: Boolean(raw.settled ?? raw[12] ?? false),
            status: Number(raw.status ?? raw[13] ?? 0),
        };
    } catch (e) { console.error('解析订单失败:', e); return null; }
}

function orderToRecord(order) {
    const principalNum = parseFloat(ethers.formatUnits(order.principal || 0n, uusdDecimals));
    const profitNum = parseFloat(ethers.formatUnits(order.profitBasis || 0n, uusdDecimals));
    return {
        address: (order.user || '').toLowerCase(),
        amount: principalNum,
        profit: profitNum,
        amountWithProfit: principalNum + profitNum,
        stakeTime: order.startTime || 0,
        unlockTime: order.endTime || 0,
        product: order.product,
        productText: getProductText(order.product),
        orderId: order.id,
        status: order.status,
        statusText: getStatusText(order.status),
        isRedeemed: order.status === 2 || order.status === 3,
        isActive: order.status === 1,
        previousOrderId: order.previousOrderId || 0,
        reinvestedToOrderId: order.nextOrderId || 0,
        redeemedAt: order.redeemedAt || 0,
    };
}

function calcStatsFromRecords() {
    const now = Math.floor(Date.now() / 1000);
    stats.totalStaked = 0;
    stats.activeStaked = 0;
    stats.staked15d = 0;
    stats.staked30d = 0;
    stats.unlock2d = 0;
    stats.unlock7d = 0;
    stats.unlock15d = 0;

    allStakeRecords.forEach(r => { stats.totalStaked += principalOf(r); });

    queryResults.forEach(r => {
        if (r.status !== 1) return;
        const p = principalOf(r);
        stats.activeStaked += p;
        if (r.product === 0) stats.staked15d += p;
        else if (r.product === 1) stats.staked30d += p;
    });

    queryResults.forEach(r => {
        if (r.status !== 1) return;
        const amt = totalOf(r);
        const remain = r.unlockTime - now;
        if (remain <= DURATION_2)  stats.unlock2d  += amt;
        if (remain <= DURATION_7)  stats.unlock7d  += amt;
        if (remain <= DURATION_15) stats.unlock15d += amt;
    });
}

function updateStats() {
    document.getElementById('totalStaked').innerText = stats.totalStaked.toFixed(2);
    document.getElementById('activeStaked').innerText = stats.activeStaked.toFixed(2);
    document.getElementById('staked15d').innerText = stats.staked15d.toFixed(2);
    document.getElementById('staked30d').innerText = stats.staked30d.toFixed(2);
    document.getElementById('unlock2d').innerText = stats.unlock2d.toFixed(2);
    document.getElementById('unlock7d').innerText = stats.unlock7d.toFixed(2);
    document.getElementById('unlock15d').innerText = stats.unlock15d.toFixed(2);
    document.getElementById('lpBalance').innerText = stats.lpBalance.toFixed(2);
    document.getElementById('resultCount').innerText = queryResults.length;

    const lp = stats.lpBalance || 0;
    const active = stats.activeStaked || 0;

    document.getElementById('activePct').innerText = '占LP ' + (lp > 0 ? (active / lp * 100) : 0).toFixed(2) + '%';
    document.getElementById('p15Pct').innerText = '占比 ' + (active > 0 ? (stats.staked15d / active * 100) : 0).toFixed(2) + '%';
    document.getElementById('p30Pct').innerText = '占比 ' + (active > 0 ? (stats.staked30d / active * 100) : 0).toFixed(2) + '%';
    document.getElementById('unlock2dPct').innerText = '占LP ' + (lp > 0 ? (stats.unlock2d / lp * 100) : 0).toFixed(2) + '%';
    document.getElementById('unlock7dPct').innerText = '占LP ' + (lp > 0 ? (stats.unlock7d / lp * 100) : 0).toFixed(2) + '%';
    document.getElementById('unlock15dPct').innerText = '占LP ' + (lp > 0 ? (stats.unlock15d / lp * 100) : 0).toFixed(2) + '%';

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
    document.getElementById('directStaked').innerText = directStaked.toFixed(2);
    document.getElementById('reinvestedStaked').innerText = reinvestedStaked.toFixed(2);

    const bubble = lp > 0 ? active / lp : 0;
    document.getElementById('bubbleValue').innerText = bubble.toFixed(2);

    const coverage = active > 0 ? lp / active * 100 : 0;
    document.getElementById('coverageRate').innerText = coverage.toFixed(2) + '%';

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

function updateAddressCount() {
    const addrs = document.getElementById('addressList').value.split('\n').filter(l => l.trim().startsWith('0x') && l.length === 42);
    const uniq = new Set(addrs.map(a => a.toLowerCase()));
    if (addrs.length !== uniq.size) {
        document.getElementById('addressCount').innerText = `${addrs.length} 个地址 (去重后 ${uniq.size})`;
    } else {
        document.getElementById('addressCount').innerText = addrs.length + ' 个地址';
    }
}

function clearAddresses() {
    document.getElementById('addressList').value = '';
    updateAddressCount();
    addLog('🗑️ 已清空地址', 'info');
}

function dedupeAddressList() {
    const ta = document.getElementById('addressList');
    const { addresses, raw, removed } = dedupeAddresses(ta.value);
    ta.value = addresses.join('\n');
    updateAddressCount();
    if (removed > 0) {
        addLog(`🧹 地址去重完成，移除 ${removed} 个重复`, 'ok');
        alert(`✅ 已去重：移除 ${removed} 个重复地址\n保留 ${addresses.length} 个唯一地址`);
    } else {
        addLog('🧹 地址列表无重复', 'info');
        alert('✅ 地址列表无重复');
    }
}

function downloadQueryData() {
    if(queryResults.length === 0 && allStakeRecords.length === 0) { alert('没有数据可下载'); return; }
    const data = { version: '5.0', exportTime: Date.now(), stats, queryResults, allStakeRecords, dailyStartHour };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `dev_data_${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    addLog('⬇️ 数据已下载', 'ok');
}

function importQueryData(event) {
    const file = event.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const data = JSON.parse(e.target.result);
            if(!data.queryResults && !data.allStakeRecords) { alert('❌ 无效格式'); return; }
            const qSeen = new Set(), aSeen = new Set();
            queryResults = []; allStakeRecords = [];
            const fixRec = r => {
                r.address = (r.address||'').toLowerCase();
                if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
                return r;
            };
            (data.queryResults || []).forEach(r => {
                fixRec(r);
                const k = r.address + '_' + r.orderId;
                if (!qSeen.has(k)) { qSeen.add(k); queryResults.push(r); }
            });
            (data.allStakeRecords || []).forEach(r => {
                fixRec(r);
                const k = r.address + '_' + r.orderId;
                if (!aSeen.has(k)) { aSeen.add(k); allStakeRecords.push(r); }
            });
            if(data.stats) stats = Object.assign(stats, data.stats);
            if(data.dailyStartHour !== undefined) {
                dailyStartHour = data.dailyStartHour;
                document.getElementById('dailyStartTime').value = dailyStartHour;
                updateDailyStart();
            }
            calcStatsFromRecords();
            document.getElementById('diagRecordCount').innerText = queryResults.length;
            applyFilters(); updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard();
            renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
            saveToStorage();
            addLog(`✅ 导入成功！${queryResults.length} 条活跃，${allStakeRecords.length} 条历史`, 'ok');
            alert(`✅ 导入成功！\n活跃记录: ${queryResults.length} 条\n历史记录: ${allStakeRecords.length} 条`);
        } catch(err) {
            alert('❌ 导入失败：' + err.message);
        }
    };
    reader.readAsText(file);
    event.target.value = '';
}

function importAddressesFromExcel(event) {
    const file = event.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            let addresses = [];
            const fileExt = file.name.split('.').pop().toLowerCase();
            if(fileExt === 'csv' || fileExt === 'txt') {
                const text = e.target.result;
                const lines = text.split(/\r?\n/);
                for(const line of lines) {
                    const parts = line.split(',');
                    for(const part of parts) {
                        const cell = part.trim().replace(/^["']|["']$/g, '');
                        if(cell.startsWith('0x') && cell.length >= 40 && cell.length <= 42) { addresses.push(cell); }
                    }
                }
            } else if(fileExt === 'xlsx' || fileExt === 'xls') {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const sheet = workbook.Sheets[workbook.SheetNames[0]];
                const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
                for(const row of rows) {
                    for(const cell of row) {
                        const val = String(cell).trim();
                        if(val.startsWith('0x') && val.length >= 40 && val.length <= 42) { addresses.push(val); }
                    }
                }
            } else { alert('不支持的文件格式'); return; }
            if(addresses.length === 0) { alert('未找到有效的钱包地址'); return; }
            const unique = [...new Set(addresses)];
            const current = document.getElementById('addressList').value.split('\n').filter(l => l.trim().startsWith('0x') && l.length === 42);
            const seen = new Set();
            const merged = [];
            [...current, ...unique].forEach(a => {
                const k = a.toLowerCase();
                if (!seen.has(k)) { seen.add(k); merged.push(a); }
            });
            document.getElementById('addressList').value = merged.join('\n');
            updateAddressCount();
            addLog(`📊 导入 ${unique.length} 个新地址，合并去重后共 ${merged.length} 个`, 'ok');
            alert(`✅ 成功导入 ${unique.length} 个新地址\n合并去重后共 ${merged.length} 个唯一地址`);
        } catch(err) { alert('❌ 文件解析失败'); }
    };
    const fileExt = file.name.split('.').pop().toLowerCase();
    if(fileExt === 'csv' || fileExt === 'txt') { reader.readAsText(file, 'utf-8'); }
    else { reader.readAsArrayBuffer(file); }
    event.target.value = '';
}

function sortLeaderboard(list) {
    return list
        .sort((a, b) => (b.active - a.active) || (b.cumulative - a.cumulative))
        .slice(0, 500);
}

function updateLeaderboard() {
    const tbody = document.getElementById('leaderboardBody');
    const hasQuery = queryResults && queryResults.length > 0;
    const hasHistory = allStakeRecords && allStakeRecords.length > 0;
    if (!hasQuery && !hasHistory) {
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

function exportLeaderboard() {
    const hasQuery = queryResults && queryResults.length > 0;
    const hasHistory = allStakeRecords && allStakeRecords.length > 0;
    if (!hasQuery && !hasHistory) { alert('没有数据可导出'); return; }
    const { list, totalActive, totalCumulative } = buildLeaderboardData();
    const sorted = sortLeaderboard(list);
    const headers = ['排名', '地址', '质押金额(活跃)', '累计质押', '订单数', '15天周期', '30天周期', '复投金额', '活跃占比(%)', '累计占比(%)', '最近到期'];
    const rows = sorted.map((item, i) => {
        const activePct = totalActive > 0 ? (item.active / totalActive * 100) : 0;
        const cumPct = totalCumulative > 0 ? (item.cumulative / totalCumulative * 100) : 0;
        return [
            i + 1, item.address, item.active.toFixed(2), item.cumulative.toFixed(2), item.count,
            item.p15.toFixed(2), item.p30.toFixed(2), item.reinvest.toFixed(2),
            activePct.toFixed(2), cumPct.toFixed(2), item.nextExpiry ? formatTime(item.nextExpiry) : '--'
        ];
    });
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `leaderboard_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('🏆 排行榜已导出', 'ok');
}

function setAddressTrendRange(days, btn) {
    addressTrendRange = days;
    document.querySelectorAll('.address-range-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    updateAddressTrendChart();
    addLog(`👥 地址趋势图切换至 ${days}天`, 'info');
}

function updateUnlockChart() {
    const ctx = document.getElementById('unlockChart').getContext('2d');
    if(unlockChart) unlockChart.destroy();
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
    const principalArr = new Array(buckets.length).fill(0);
    const profitArr = new Array(buckets.length).fill(0);

    queryResults.forEach(r => {
        if(r.unlockTime <= 0) return;
        const remain = r.unlockTime - now;
        const idx = buckets.findIndex(b => b.test(remain));
        if (idx >= 0) {
            principalArr[idx] += principalOf(r);
            profitArr[idx] += profitOf(r);
        }
    });

    unlockChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels,
            datasets: [
                { label: '本金', data: principalArr, backgroundColor: '#3b82f6', borderColor: '#2563eb', borderWidth: 1, stack: 'stack1' },
                { label: '收益', data: profitArr, backgroundColor: '#ef4444', borderColor: '#dc2626', borderWidth: 1, stack: 'stack1' }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                y: { beginAtZero: true, stacked: true, grid: { color: '#2a3a5a' }, ticks: { color: '#8899bb' } },
                x: { stacked: true, ticks: { color: '#8899bb', font: { size: 9 } } }
            },
            plugins: {
                legend: { labels: { color: '#e8edf5', font: { size: 10 } } },
                tooltip: {
                    callbacks: {
                        label: c => `${c.dataset.label}: ${c.raw.toFixed(2)}`,
                        footer: items => {
                            if (!items.length) return '';
                            const sum = items.reduce((s, i) => s + i.raw, 0);
                            return '合计: ' + sum.toFixed(2) + ' UUSD';
                        }
                    }
                }
            }
        }
    });
}

function updateExpiryChart() {
    const ctx = document.getElementById('expiryChart').getContext('2d');
    if(expiryChart) expiryChart.destroy();

    const nowTs = Math.floor(Date.now() / 1000);
    const todayDs = getDateStr(nowTs);

    const dailyP15 = new Map(), dailyY15 = new Map();
    const dailyP30 = new Map(), dailyY30 = new Map();
    queryResults.forEach(r => {
        if(r.status !== 1 || r.unlockTime <= 0) return;
        const ds = getDateStr(r.unlockTime);
        if (r.product === 0) {
            dailyP15.set(ds, (dailyP15.get(ds) || 0) + principalOf(r));
            dailyY15.set(ds, (dailyY15.get(ds) || 0) + profitOf(r));
        } else {
            dailyP30.set(ds, (dailyP30.get(ds) || 0) + principalOf(r));
            dailyY30.set(ds, (dailyY30.get(ds) || 0) + profitOf(r));
        }
    });

    const labels = [], p15Arr = [], y15Arr = [], p30Arr = [], y30Arr = [], totalArr = [];
    const [yy, mm, dd] = todayDs.split('-').map(Number);
    const baseUtc = Date.UTC(yy, mm - 1, dd);

    const totalDays = Math.max(expiryRange, 30);
    for(let i = 0; i < totalDays; i++) {
        const utcMs = baseUtc + i * 86400 * 1000;
        const dUtc = new Date(utcMs);
        const ds = `${dUtc.getUTCFullYear()}-${String(dUtc.getUTCMonth()+1).padStart(2,'0')}-${String(dUtc.getUTCDate()).padStart(2,'0')}`;
        const bj = new Date(utcMs + 8 * 3600 * 1000);
        labels.push(`${bj.getUTCMonth()+1}/${bj.getUTCDate()}`);

        const p15 = dailyP15.get(ds) || 0;
        const y15 = dailyY15.get(ds) || 0;
        const p30 = dailyP30.get(ds) || 0;
        const y30 = dailyY30.get(ds) || 0;

        p15Arr.push(p15); y15Arr.push(y15); p30Arr.push(p30); y30Arr.push(y30);
        totalArr.push(p15 + y15 + p30 + y30);
    }

    const tbody = document.getElementById('expiryTableBody');
    let html = '';
    let cumSum = 0;
    for(let i = 0; i < totalDays; i++) {
        const total = totalArr[i];
        cumSum += total;
        html += `<tr>
            <td>${labels[i]}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${total.toFixed(2)}</td>
            <td class="amount-cell" style="color:#60a5fa;">${p15Arr[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${y15Arr[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#a78bfa;">${p30Arr[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${y30Arr[i].toFixed(2)}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${cumSum.toFixed(2)}</td>
        </tr>`;
    }
    tbody.innerHTML = html || '<tr><td colspan="7" class="empty-state">暂无数据</td></tr>';

    const titleEl = document.getElementById('expiryTableTitle');
    if (titleEl) titleEl.innerText = `📋 未来${totalDays}天每日到期记录`;
    const tP15 = p15Arr.reduce((a,b)=>a+b,0);
    const tY15 = y15Arr.reduce((a,b)=>a+b,0);
    const tP30 = p30Arr.reduce((a,b)=>a+b,0);
    const tY30 = y30Arr.reduce((a,b)=>a+b,0);
    const tTotal = totalArr.reduce((a,b)=>a+b,0);
    document.getElementById('expiryTableFooter').innerHTML = `
        <tr>
            <td><strong>合计</strong></td>
            <td><strong style="color:#fbbf24;">${tTotal.toFixed(2)}</strong></td>
            <td><strong style="color:#60a5fa;">${tP15.toFixed(2)}</strong></td>
            <td><strong style="color:#ef4444;">${tY15.toFixed(2)}</strong></td>
            <td><strong style="color:#a78bfa;">${tP30.toFixed(2)}</strong></td>
            <td><strong style="color:#ef4444;">${tY30.toFixed(2)}</strong></td>
            <td><strong style="color:#fbbf24;">${tTotal.toFixed(2)}</strong></td>
        </tr>
    `;

    const chartLabels = labels.slice(0, expiryRange);
    expiryChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: chartLabels,
            datasets: [
                { label: '15天本金', data: p15Arr.slice(0, expiryRange), backgroundColor: '#3b82f6', stack: 'stack15' },
                { label: '15天收益', data: y15Arr.slice(0, expiryRange), backgroundColor: '#ef4444', stack: 'stack15' },
                { label: '30天本金', data: p30Arr.slice(0, expiryRange), backgroundColor: '#8b5cf6', stack: 'stack30' },
                { label: '30天收益', data: y30Arr.slice(0, expiryRange), backgroundColor: '#f87171', stack: 'stack30' }
            ]
        },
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
                        footer: items => {
                            if (!items.length) return '';
                            const sum = items.reduce((s, i) => s + i.raw, 0);
                            return '当日合计: ' + sum.toFixed(2) + ' UUSD';
                        }
                    }
                }
            }
        }
    });
}

function applyFilters() {
    const type = document.getElementById('filterType').value;
    const date = document.getElementById('filterDate').value;
    const search = document.getElementById('searchAddress').value.toLowerCase().trim();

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
    document.getElementById('filterStats').innerText = `显示 ${filteredResults.length}/${allStakeRecords.length}`;
}

function renderTable() {
    const tbody = document.getElementById('resultTableBody');
    if(!filteredResults.length) { tbody.innerHTML = '<tr><td colspan="10" class="empty-state">无匹配记录</td></tr>'; return; }
    const now = Math.floor(Date.now() / 1000);
    const sorted = [...filteredResults].sort((a, b) => (b.stakeTime || 0) - (a.stakeTime || 0));
    
    tbody.innerHTML = sorted.map((r, i) => {
           // 1. 先判状态
           let status, cls;
           if (r.status === 2) {
               status = '已赎回';
               cls = 'status-unlocked';
           } else if (r.status === 3) {
               status = '已复投';
               cls = 'status-unlocked';
           } else if (r.unlockTime <= now) {
               status = '可赎回';
               cls = 'status-unlocked';
           } else {
               status = '锁仓';
               cls = 'status-locked';
           }

        // 2. 本金颜色/标签（保持原逻辑）
        let principalColor = '#38bdf8'; 
        let tagHtml = '<span style="font-size:0.55rem;background:rgba(56,189,248,0.15);color:#38bdf8;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #38bdf8;">直</span>';
        
        if (r.status === 3) {
            principalColor = '#c084fc'; 
            tagHtml = '<span style="font-size:0.55rem;background:rgba(192,132,252,0.15);color:#c084fc;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #c084fc;">转</span>';
        } else if (r.previousOrderId > 0) {
            principalColor = '#34d399'; 
            tagHtml = '<span style="font-size:0.55rem;background:rgba(52,211,153,0.15);color:#34d399;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #34d399;">复</span>';
        }

        const remain = r.unlockTime - now;
        const productCls = r.product === 0 ? 'p15' : 'p30';
        // 3. 已赎回绿色、已复投紫色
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
            <td><span class="badge-duration ${productCls}">${r.productText || '--'}</span></td>
            <td>${formatTime(r.stakeTime)}</td>
            <td>${formatTime(r.unlockTime)}</td>
            <td class="${cls}">${timeRemain(remain)}</td>
            <td class="${cls}" ${statusStyle}>${status}</td>
        </tr>`;
    }).join('');
}

function saveToStorage() {
    try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify({
            queryResults, allStakeRecords, stats, dailyStartHour, timestamp: Date.now(),
            lastScannedOrderId
        }));
    } catch(e) {}
}

function loadFromStorage() {
    try {
        const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
        if(!raw) return false;
        const data = JSON.parse(raw);

        if(data.lastScannedOrderId !== undefined) {
            lastScannedOrderId = data.lastScannedOrderId;
        }

        if(data.queryResults) {
            queryResults = data.queryResults.map(r => {
                if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
                r.address = (r.address||'').toLowerCase();
                return r;
            });
        }
        if(data.allStakeRecords) {
            allStakeRecords = data.allStakeRecords.map(r => {
                if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
                r.address = (r.address||'').toLowerCase();
                return r;
            });
        }
        if(data.stats) stats = Object.assign(stats, data.stats);
        if(data.dailyStartHour !== undefined) {
            dailyStartHour = data.dailyStartHour;
            document.getElementById('dailyStartTime').value = dailyStartHour;
            const tzMap = { 0: '北京时间 0点 (UTC 16点)', 8: '北京时间 8点 (UTC 0点)' };
            document.getElementById('timezoneDisplay').innerText = tzMap[dailyStartHour] || `UTC+${dailyStartHour}`;
        }
        calcStatsFromRecords();
        document.getElementById('diagRecordCount').innerText = queryResults.length;
        addLog(`📂 已加载缓存数据: ${queryResults.length} 条活跃记录`, 'ok');
        return true;
    } catch(e) { return false; }
}

function loadLastQuery() {
    if(loadFromStorage()) {
        applyFilters(); updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard();
        renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
        alert(`✅ 已加载上次查询数据\n活跃记录: ${queryResults.length} 条\n历史记录: ${allStakeRecords.length} 条`);
    } else { alert('❌ 没有找到上次查询的数据'); }
}

function resetQuery() {
    if(confirm('确定重置所有数据吗？')) {
        queryResults = []; allStakeRecords = [];
        stats = {
            totalStaked: 0, activeStaked: 0,
            staked15d: 0, staked30d: 0,
            unlock2d: 0, unlock7d: 0, unlock15d: 0,
            lpBalance: stats.lpBalance || 0, totalOrders: stats.totalOrders || 0
        };
        updateStats(); applyFilters(); updateDailyStats(); updateAllCharts(); updateLeaderboard(); saveToStorage();
        renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
        addLog('🔄 已重置所有数据', 'info');
        alert('✅ 已重置');
    }
}

function exportCSV() {
    if(!allStakeRecords.length) { alert('没有数据可导出'); return; }
    const now = Math.floor(Date.now() / 1000);
    const headers = ['序号', '地址', '本金', '收益', '本金+收益', '产品', '质押时间', '解锁时间', '剩余', '状态'];
    const rows = allStakeRecords.map((r, i) => {
        let status;
        if (r.status === 2) status = '已赎回';
        else if (r.status === 3) status = '已复投';
        else status = r.unlockTime <= now ? '可赎回' : '锁仓';
        return [
            i+1, r.address, principalOf(r).toFixed(2), profitOf(r).toFixed(2), totalOf(r).toFixed(2),
            r.productText || '--', formatTime(r.stakeTime), formatTime(r.unlockTime),
            r.status === 1 ? timeRemain(r.unlockTime - now) : '--',
            status
        ];
    });
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `dev_records_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('📥 CSV已导出', 'ok');
}

function exportDailyStats() {
    const dailyMap = new Map();
    function ensureDay(ds) {
        if (!dailyMap.has(ds)) dailyMap.set(ds, {
            stake: 0, active: 0, p15: 0, p30: 0, reinvest: 0, redeem: 0
        });
        return dailyMap.get(ds);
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
            if (ts > 0) ensureDay(getDateStr(ts)).redeem += totalOf(r);   // ← 改本金principalOf这一行
        }
    });

    const sorted = Array.from(dailyMap.keys()).sort().reverse();
    const headers = ['日期', '新增质押', '活跃质押', '15天周期', '30天周期', '复投', '赎回本息'];
    const rows = sorted.map(d => {
        const v = dailyMap.get(d);
        return [
            d,
            v.stake.toFixed(2), v.active.toFixed(2),
            v.p15.toFixed(2), v.p30.toFixed(2),
            v.reinvest.toFixed(2), v.redeem.toFixed(2)
        ];
    });
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `dev_daily_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('📥 每日统计已导出', 'ok');
}

function switchTab(tab) {
    ['charts', 'daily', 'records', 'cashflow', 'redeem', 'reinvest', 'expired'].forEach(t => {
        document.getElementById('tab-' + t).classList.toggle('active', t === tab);
        document.getElementById('panel-' + t).classList.toggle('active', t === tab);
    });
    if(tab === 'charts') {
        setTimeout(() => { updateAllCharts(); updateLeaderboard(); }, 300);
    }
    if(tab === 'cashflow') {
        setTimeout(() => { renderCashflow(); }, 50);
    }
    if(tab === 'redeem') { renderRedeem(); }
    if(tab === 'reinvest') { renderReinvest(); }
    if(tab === 'expired') { renderExpired(); }
}

function updateDailyStart() {
    dailyStartHour = parseInt(document.getElementById('dailyStartTime').value);
    const tzMap = { 0: '北京时间 0点 (UTC 16点)', 8: '北京时间 8点 (UTC 0点)' };
    document.getElementById('timezoneDisplay').innerText = tzMap[dailyStartHour] || `UTC+${dailyStartHour}`;
    localStorage.setItem('dailyStartHour', dailyStartHour);
    if (allStakeRecords.length > 0 || queryResults.length > 0) {
        calcStatsFromRecords();
        updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard();
        applyFilters(); renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
        saveToStorage();
        addLog(`📅 起始时间已切换至 ${tzMap[dailyStartHour] || `UTC+${dailyStartHour}`}`, 'ok');
        // 若简报弹窗已打开，则同步刷新
        const rm = document.getElementById('reportModal');
        if (rm && rm.style.display === 'flex') updateReportData();
    }
}

function loadDailyStart() {
    const v = localStorage.getItem('dailyStartHour');
    const tzMap = { 0: '北京时间 0点 (UTC 16点)', 8: '北京时间 8点 (UTC 0点)' };
    dailyStartHour = (v !== null) ? parseInt(v) : 8;
    document.getElementById('dailyStartTime').value = dailyStartHour;
    document.getElementById('timezoneDisplay').innerText = tzMap[dailyStartHour] || `UTC+${dailyStartHour}`;
    if (allStakeRecords.length > 0 || queryResults.length > 0) {
        calcStatsFromRecords();
        updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard();
    }
}

function updateDailyStats() {
    const dailyMap = new Map();
    function ensureDay(ds) {
        if (!dailyMap.has(ds)) dailyMap.set(ds, {
            stake: 0, active: 0, p15: 0, p30: 0, reinvest: 0, redeem: 0
        });
        return dailyMap.get(ds);
    }

    allStakeRecords.forEach(r => {
        // ============ 1. 质押口径：按创建日 stakeTime ============
        if (r.stakeTime > 0) {
            const d = ensureDay(getDateStr(r.stakeTime));
            const p = principalOf(r);
            d.stake += p;
            if (r.status === 1 && r.unlockTime > 0) d.active += p;
            if (r.product === 0) d.p15 += p;
            if (r.product === 1) d.p30 += p;

            // 【修改】复投：复投产生的新单（previousOrderId > 0）
            // 按新单创建日统计，与统计卡片"复投质押"口径完全一致
            if (r.previousOrderId > 0) {
                d.reinvest += p;
            }
        }

        // ============ 2. 赎回口径：按 redeemedAt ============
        // 【修改】含 status=2（正常赎回）和 status=3（被复投的旧单）
        if (r.status === 2 || r.status === 3) {
            const ts = r.redeemedAt || r.unlockTime;
            if (ts > 0) {
                const d = ensureDay(getDateStr(ts));
                d.redeem += totalOf(r);   // 本金口径principalOf(r)，现本息
            }
        }
    });

    const allSorted = Array.from(dailyMap.keys()).sort().reverse();
    const sorted = dailyStatsRange > 0 ? allSorted.slice(0, dailyStatsRange) : allSorted;
    const tbody = document.getElementById('dailyStatsBody');
    if (!sorted.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-state">暂无数据</td></tr>';
        return;
    }
    tbody.innerHTML = sorted.map(d => {
        const v = dailyMap.get(d);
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

function setDailyStatsRange(days, btn) {
    dailyStatsRange = days;
    document.querySelectorAll('.daily-stats-range-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    updateDailyStats();
    addLog(`📅 每日统计显示：${days > 0 ? days + ' 天' : '全部'}`, 'info');
}

function updateAllCharts() {
    updateTrendChart();
    updateUnlockChart();
    updateExpiryChart();
    updateAddressTrendChart();
    refreshCalendarWall();
}

document.getElementById('addressList').addEventListener('input', updateAddressCount);
window.onload = function() {
    init();
    refreshCalendarWall();
    document.getElementById('addressList').addEventListener('change', updateAddressCount);
};

window.loadCloudData = loadCloudData;
window.uploadToCloud = uploadToCloud;
window.fullQuery = fullQuery;
window.incrementalQuery = incrementalQuery;
window.resetQuery = resetQuery;
window.refreshLPPool = refreshLPPool;
window.applyFilters = applyFilters;
window.clearFilters = clearFilters;
window.copyAddress = copyAddress;
window.exportCSV = exportCSV;
window.exportDailyStats = exportDailyStats;
window.exportExpiryTable = exportExpiryTable;
window.exportLeaderboard = exportLeaderboard;
window.setTrendRange = setTrendRange;
window.setExpiryRange = setExpiryRange;
window.setDailyStatsRange = setDailyStatsRange;
window.setAddressTrendRange = setAddressTrendRange;
window.changeCalendarMonth = changeCalendarMonth;
window.selectCalendarDate = selectCalendarDate;
window.refreshCalendarWall = refreshCalendarWall;
window.switchTab = switchTab;
window.togglePanel = togglePanel;
window.toggleCard = toggleCard;
window.updateDailyStart = updateDailyStart;
window.downloadQueryData = downloadQueryData;
window.importQueryData = importQueryData;
window.importAddressesFromExcel = importAddressesFromExcel;
window.loadLastQuery = loadLastQuery;
window.clearAddresses = clearAddresses;
window.dedupeAddressList = dedupeAddressList;
window.updateLeaderboard = updateLeaderboard;
window.adminActivate = adminActivate;
window.loadWhitelist = loadWhitelist;
window.adminDeactivate = adminDeactivate;
window.showPaymentHistory = showPaymentHistory;
window.renderCashflow = renderCashflow;
window.exportCashflow = exportCashflow;
window.renderRedeem = renderRedeem;
window.exportRedeem = exportRedeem;
window.renderReinvest = renderReinvest;
window.exportReinvest = exportReinvest;
window.renderExpired = renderExpired;
window.exportExpired = exportExpired;
window.openReportModal = openReportModal;
window.closeReportModal = closeReportModal;
window.copyReportText = copyReportText;
window.downloadReportImage = downloadReportImage;
window.updateReportData = updateReportData;
