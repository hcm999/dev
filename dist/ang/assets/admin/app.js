// ============ 管理端应用层：表格 / 统计 / 图表 / 事件绑定 ============

function principalOf(r) { return r.amount || 0; }

function profitOf(r) { return r.profit || 0; }

function totalOf(r) {
    if (!r) return 0;
    if (r.amountWithProfit != null) return r.amountWithProfit;
    return (r.amount || 0) + (r.profit || 0);
}

function statusText(s) {
    const map = {
        active: '锁仓', matured: '可赎回',
        redeemed: '已赎回', restaked: '已复投',
        expired: '已过期', settled: '已结算'
    };
    return map[s] || '未知';
}

function togglePanel(id, btn) {
    const panel = document.getElementById(id);
    if(!panel) return;
    const isCollapsed = panel.classList.contains('collapsed');
    if(isCollapsed) {
        panel.classList.remove('collapsed');
        btn.innerHTML = '<span class="toggle-icon">▼</span> ' + (id === 'config-panel' ? '起始时间' : '查询面板');
        btn.classList.remove('collapsed');
    } else {
        panel.classList.add('collapsed');
        btn.innerHTML = '<span class="toggle-icon">▶</span> ' + (id === 'config-panel' ? '起始时间' : '查询面板');
        btn.classList.add('collapsed');
    }
}

function addLog(msg, type = 'info') {
    const logBox = document.getElementById('queryLog');
    const cls = type === 'ok' ? 'log-ok' : type === 'err' ? 'log-err' : 'log-info';
    const time = new Date().toLocaleTimeString();
    logBox.innerHTML += `<div class="${cls}">[${time}] ${msg}</div>`;
    logBox.scrollTop = logBox.scrollHeight;
    while(logBox.children.length > 200) logBox.removeChild(logBox.firstChild);
}

function shorten(addr) { return addr ? addr.slice(0,2)+'…'+addr.slice(-6) : ''; }

function formatTime(ts) {
    if(!ts) return '--';
    const d = new Date(ts * 1000 + 8 * 3600 * 1000);
    return `${d.getUTCMonth()+1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}`;
}

function formatDate(ts) {
    if(!ts) return '--';
    const d = new Date(ts * 1000 + 8 * 3600 * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
}

function getDateStr(ts) {
    const beijingTime = ts * 1000 + 8 * 3600 * 1000;
    const d = new Date(beijingTime);
    const h = d.getUTCHours();
    if (h < dailyStartHour) d.setUTCDate(d.getUTCDate() - 1);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function timeRemain(sec) {
    if(sec<=0) return '已解锁';
    const d=Math.floor(sec/86400);
    const h=Math.floor((sec%86400)/3600);
    return d>0?`${d}d${h}h`:`${h}h${Math.floor((sec%3600)/60)}m`;
}

function calcStatsFromRecords() {
    const now = Math.floor(Date.now() / 1000);
    stats.totalStaked = 0; stats.activeStaked = 0;
    stats.staked15d = 0; stats.staked30d = 0;
    stats.unlock2d = 0; stats.unlock7d = 0; stats.unlock15d = 0;
    stats.unlock2dP = 0; stats.unlock7dP = 0; stats.unlock15dP = 0; stats.unlock30dP = 0;   // ← 新增

    allStakeRecords.forEach(r => { stats.totalStaked += principalOf(r); });

    queryResults.forEach(r => {
        if (!r.isActive) return;
        const p = principalOf(r);
        stats.activeStaked += p;
        if (r.product === 0) stats.staked15d += p;
        else if (r.product === 1) stats.staked30d += p;

        // ← 新增：本金口径到期统计
        const remainP = r.unlockTime - now;
        if (remainP <= DURATION_2)  stats.unlock2dP  += p;
        if (remainP <= DURATION_7)  stats.unlock7dP  += p;
        if (remainP <= DURATION_15) stats.unlock15dP += p;
        if (remainP <= DURATION_30) stats.unlock30dP += p;
    });

    queryResults.forEach(r => {
        if (!r.isActive) return;
        const amt = totalOf(r);
        const remain = r.unlockTime - now;
        if (remain <= DURATION_2)  stats.unlock2d  += amt;
        if (remain <= DURATION_7)  stats.unlock7d  += amt;
        if (remain <= DURATION_15) stats.unlock15d += amt;
    });
    rebuildReinvestSet();
}

function updateStats() {
    document.getElementById('totalStaked').innerText = stats.totalStaked.toFixed(2);
    document.getElementById('activeStaked').innerText = stats.activeStaked.toFixed(2);
    document.getElementById('staked15d').innerText = stats.staked15d.toFixed(2);
    document.getElementById('staked30d').innerText = stats.staked30d.toFixed(2);
    document.getElementById('unlock2d').innerText = stats.unlock2d.toFixed(2);
    document.getElementById('unlock7d').innerText = stats.unlock7d.toFixed(2);
    document.getElementById('unlock15d').innerText = stats.unlock15d.toFixed(2);
    document.getElementById('unlock2dP').innerText = stats.unlock2dP.toFixed(2);    // ← 新增
    document.getElementById('unlock7dP').innerText = stats.unlock7dP.toFixed(2);    // ← 新增
    document.getElementById('unlock15dP').innerText = stats.unlock15dP.toFixed(2);  // ← 新增
    document.getElementById('unlock30dP').innerText = stats.unlock30dP.toFixed(2);  // ← 新增
    document.getElementById('lpBalance').innerText = stats.lpBalance.toFixed(2);
    document.getElementById('resultCount').innerText = queryResults.length;

    const lp = stats.lpBalance || 0;
    const active = stats.activeStaked || 0;

    document.getElementById('activePct').innerText = '占LP ' + (lp > 0 ? (active / lp * 100) : 0).toFixed(2) + '%';
    document.getElementById('p15Pct').innerText = '占比 ' + (active > 0 ? (stats.staked15d / active * 100) : 0).toFixed(2) + '%';
    document.getElementById('p30Pct').innerText = '占比 ' + (active > 0 ? (stats.staked30d / active * 100) : 0).toFixed(2) + '%';

    // ===== 可兑付（后续所有比例的分母）=====
    const trigger = Number(stats.triggerReserve || 0);
    const payEl = document.getElementById('payableAmount');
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

    // 到期占可兑付
    setUnlockPct('unlock2dPct',  stats.unlock2d,  payable);
    setUnlockPct('unlock7dPct',  stats.unlock7d,  payable);
    setUnlockPct('unlock15dPct', stats.unlock15d, payable);
    setUnlockPct('unlock2dPPct',  stats.unlock2dP,  payable);   // ← 新增
    setUnlockPct('unlock7dPPct',  stats.unlock7dP,  payable);   // ← 新增
    setUnlockPct('unlock15dPPct', stats.unlock15dP, payable);   // ← 新增
    setUnlockPct('unlock30dPPct', stats.unlock30dP, payable);   // ← 新增

    // 本金泡沫 = 活跃质押 / 可兑付
    const bubbleEl = document.getElementById('bubbleValue');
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
    queryResults.forEach(r => {
        if (!r.isActive) return;
        activeWithProfit += totalOf(r);
    });

    const bwEl = document.getElementById('bubbleWithProfit');
    const cwEl = document.getElementById('coverageWithProfit');
    const hintEl = document.getElementById('bubbleCoverageHint');

    if (hasPayable && activeWithProfit > 0) {
        const bubbleWithProfit   = activeWithProfit / payable;
        const coverageWithProfit = payable / activeWithProfit * 100;

        if (bwEl) {
            bwEl.innerText = bubbleWithProfit.toFixed(2);
            bwEl.style.color = bubbleWithProfit >= 1 ? '#f87171' : '#3b82f6';
        }
        if (cwEl) {
            cwEl.innerText = coverageWithProfit.toFixed(2) + '%';
            cwEl.style.color = coverageWithProfit < 100 ? '#f87171' : '#22c55e';
        }
        if (hintEl) {
            const danger = bubbleWithProfit >= 1;
            const c = danger ? '#f87171' : '#22c55e';
            hintEl.innerHTML =
                `💡 含收益泡沫: <b style="color:${c}">${bubbleWithProfit.toFixed(2)}</b>` +
                ` · 覆盖率: <b style="color:${c}">${coverageWithProfit.toFixed(2)}%</b>` +
                `<span style="color:#4a5a7a;margin-left:6px;">（活跃本金+收益 / 可兑付）</span>`;
        }
    } else {
        if (bwEl) { bwEl.innerText = '--'; bwEl.style.color = '#8899bb'; }
        if (cwEl) { cwEl.innerText = '--'; cwEl.style.color = '#8899bb'; }
        if (hintEl) {
            hintEl.innerHTML = `💡 含收益泡沫: <b>--</b> · 覆盖率: <b>--</b>` +
                `<span style="color:#4a5a7a;margin-left:6px;">（活跃本金+收益 / 可兑付）</span>`;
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
    const { addresses, removed } = dedupeAddresses(ta.value);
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

function updateAddressTrendChart() {
    const canvas = document.getElementById('addressTrendChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (addressTrendChart) addressTrendChart.destroy();

    const addrFirstStake = new Map();
    const activeIntervals = [];
    const dailyActionMap = new Map();

    allStakeRecords.forEach(r => {
        if (r.stakeTime <= 0) return;
        const addr = (r.address || '').toLowerCase();
        const startDs = getDateStr(r.stakeTime);

        if (!addrFirstStake.has(addr) || startDs < addrFirstStake.get(addr)) {
            addrFirstStake.set(addr, startDs);
        }

        let endDs = '9999-12-31';
        if (['redeemed','restaked','expired','settled'].includes(r.status)) {
            endDs = getDateStr(r.redeemedAt || r.unlockTime);
        }

        activeIntervals.push({ addr, startDs, endDs });

        if (r.isActive) {
            if (!dailyActionMap.has(startDs)) dailyActionMap.set(startDs, new Set());
            dailyActionMap.get(startDs).add(addr);
        }
    });

    const currentActiveAddresses = new Set();
    allStakeRecords.forEach(r => {
        if (r.isActive) currentActiveAddresses.add((r.address || '').toLowerCase());
    });
    document.getElementById('totalActiveAddresses').innerHTML = `🟢 当前活跃: ${currentActiveAddresses.size}`;

    const chartLabels = [], stockActiveCounts = [], dailyActionCounts = [], newCounts = [], exitCounts = [];
    const now = new Date();
    const startDate = new Date(now.getTime() - addressTrendRange * 86400000);
    startDate.setHours(0, 0, 0, 0);
    const endDate = new Date();
    endDate.setHours(23, 59, 59, 999);

    const initDs = formatDate(startDate.getTime() / 1000 - 86400);
    let prevActiveSet = new Set();
    activeIntervals.forEach(interval => {
        if (interval.startDs <= initDs && interval.endDs > initDs) {
            prevActiveSet.add(interval.addr);
        }
    });

    for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
        const ds = formatDate(d.getTime() / 1000);
        chartLabels.push(`${d.getMonth() + 1}/${d.getDate()}`);

        const todayStockActive = new Set();
        activeIntervals.forEach(interval => {
            if (interval.startDs <= ds && interval.endDs > ds) {
                todayStockActive.add(interval.addr);
            }
        });

        const todayDailyAction = dailyActionMap.get(ds) || new Set();

        const todayNew = new Set();
        addrFirstStake.forEach((firstDs, addr) => {
            if (firstDs === ds) todayNew.add(addr);
        });

        const todayExit = new Set();
        prevActiveSet.forEach(addr => {
            if (!todayStockActive.has(addr)) {
                todayExit.add(addr);
            }
        });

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
                { label: '离场地址', data: exitCounts, type: 'line', borderColor: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.1)', borderWidth: 2, borderDash: [5, 5], pointRadius: 2, pointBackgroundColor: '#ef4444', tension: 0.3, fill: false, order: 2, yAxisID: 'y' }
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
    addLog(`👥 地址趋势图切换至 ${days}天`, 'info');
}

function updateTrendChart() {
    const ctx = document.getElementById('trendChart').getContext('2d');
    if(trendChart) trendChart.destroy();

    const reinvestSet = getReinvestSet();
    const dailyNewMap = new Map(), dailyActiveMap = new Map();
    const dailyReinvestMap = new Map(), dailyRedeemMap = new Map();

    allStakeRecords.forEach(r => {
        const amt = principalOf(r);

        // ✅ 新增 / 活跃 / 复投：全部按新单 stakeTime
        if (r.stakeTime > 0) {
            const ds = getDateStr(r.stakeTime);
            dailyNewMap.set(ds, (dailyNewMap.get(ds) || 0) + amt);
            if (r.isActive && r.unlockTime > 0) {
                dailyActiveMap.set(ds, (dailyActiveMap.get(ds) || 0) + amt);
            }
            // ✅ 复投：复投新单，按新单 stakeTime
            if (reinvestSet.has(r.orderId)) {
                dailyReinvestMap.set(ds, (dailyReinvestMap.get(ds) || 0) + amt);
            }
        }

        // ✅ 实际出金 = 本金赎回（按赎回日）+ 收益领取（仅 restaked，按复投日）
        if (['redeemed','settled','expired','restaked'].includes(r.status)) {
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
    if(!dates.length) return;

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
     // 【折线版】           { label: '实际出金', data: dates.map(d => dailyRedeemMap.get(d) || 0), borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.1)', tension: 0.2, fill: true }
                { label: '赎回本息', data: dates.map(d => dailyRedeemMap.get(d) || 0), backgroundColor: '#f59e0b', borderRadius: 3, maxBarThickness: 18 }    // 【柱子版】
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
                            return '合计: ' + sum.toFixed(2) + ' USDT';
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
        if(!r.isActive || r.unlockTime <= 0) return;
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
                            return '当日合计: ' + sum.toFixed(2) + ' USDT';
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

    // ✅ 数据源改为全部历史记录（与展示端一致），不再只看活跃
    filteredResults = allStakeRecords.filter(r => {
        if (type === 'product0' && r.product !== 0) return false;
        if (type === 'product1' && r.product !== 1) return false;
        if (type === 'active' && r.status !== 'active') return false;
        if (type === 'matured' && r.status !== 'matured') return false;
        if (type === 'restaked' && r.status !== 'restaked') return false;
        if (type === 'settled' && !['redeemed','settled'].includes(r.status)) return false;
        if (type === 'expired' && r.status !== 'expired') return false;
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

    const MAX_RENDER = 1000;                    // ✅ 新增
    const toRender = sorted.slice(0, MAX_RENDER);
    tbody.innerHTML = toRender.map((r, i) => {
        let principalColor = '#38bdf8';
        let tagHtml = '<span style="font-size:0.55rem;background:rgba(56,189,248,0.15);color:#38bdf8;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #38bdf8;">直</span>';

        if (r.status === 'restaked') {
            principalColor = '#c084fc';
            tagHtml = '<span style="font-size:0.55rem;background:rgba(192,132,252,0.15);color:#c084fc;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #c084fc;">转</span>';
        } else if (r.index > 0) {
            // ANG 无复投关联字段，index>0 仅表示"该地址第 2 笔及以后订单"
            principalColor = '#34d399';
            tagHtml = '<span style="font-size:0.55rem;background:rgba(52,211,153,0.15);color:#34d399;padding:1px 5px;border-radius:4px;margin-left:5px;border:1px solid #34d399;">续</span>';
        }

        let protectionTip = '';
        if (r.protectionEligible && r.currentUserPrincipalPayout < r.amount && r.currentUserPrincipalPayout > 0) {
            protectionTip = ` <span title="保护模式：实付约 ${r.currentUserPrincipalPayout.toFixed(2)}" style="color:#f59e0b;cursor:help;">🛡️</span>`;
        }

        const remain = r.unlockTime - now;
        const productCls = r.product === 0 ? 'p15' : 'p30';
        const cls = statusClass(r.status);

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
            <td class="${cls}">${statusText(r.status)}</td>
        </tr>`;
    }).join('');

    if (sorted.length > MAX_RENDER) {           // ✅ 新增截断提示
        tbody.innerHTML += `<tr><td colspan="10" class="empty-state" style="color:#fbbf24;">
            ⚠️ 仅显示前 ${MAX_RENDER} 条，共 ${sorted.length} 条，请缩小筛选范围
        </td></tr>`;
    }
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
    const reinvestSet = getReinvestSet();
    const dailyMap = new Map();
    function ensureDay(ds) {
        if (!dailyMap.has(ds)) dailyMap.set(ds, { stake: 0, active: 0, p15: 0, p30: 0, reinvest: 0, redeem: 0 });
        return dailyMap.get(ds);
    }

    allStakeRecords.forEach(r => {
        const p = principalOf(r);

        // ✅ 质押类（新单，按 stakeTime）
        if (r.stakeTime > 0) {
            const ds = getDateStr(r.stakeTime);
            const d = ensureDay(ds);
            d.stake += p;
            if (r.isActive && r.unlockTime > 0) d.active += p;
            if (r.product === 0) d.p15 += p;
            if (r.product === 1) d.p30 += p;
            if (reinvestSet.has(r.orderId)) d.reinvest += p;  // ✅ 复投新单
        }

        // ✅ 实际出金 = 本金赎回（按赎回日）+ 收益领取（仅 restaked，按复投日）
        if (['redeemed','settled','expired','restaked'].includes(r.status)) {
            const ts = r.unstakeTime || r.redeemedAt || r.unlockTime;
            if (ts > 0) ensureDay(getDateStr(ts)).redeem += principalOf(r);
        }
        const claimTs = getProfitClaimTs(r);
        if (claimTs) ensureDay(getDateStr(claimTs)).redeem += profitOf(r);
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
            const ds = getDateStr(r.stakeTime);
            const d = ensureDay(ds);
            d.in += principalOf(r);
            d.inCount += 1;
            if (reinvestSet.has(r.orderId)) {
                d.reinvest += principalOf(r);
                d.reinvestCount += 1;
            }
        }
        if (['redeemed','settled','expired','restaked'].includes(r.status)) {
            const ts = r.unstakeTime || r.unlockTime;
            if (ts > 0) {
                const d = ensureDay(getDateStr(ts));
                d.out += principalOf(r);
                d.redeemPrincipal += principalOf(r);
                d.redeemCount += 1;
            }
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
    const dateInput = document.getElementById('cashflowDate');
    const rangeSel = document.getElementById('cashflowRange');
    const range = rangeSel ? parseInt(rangeSel.value) : 30;

    const dailyMap = computeDailyMap();

    let dates = Array.from(dailyMap.keys()).sort();
    if (range > 0) dates = dates.slice(-range);
    const tableDates = [...dates].reverse();

    if (dateInput && dateInput.value) {
        const d = dailyMap.get(dateInput.value) || { in:0, inCount:0, out:0, redeemCount:0, reward:0, rewardCount:0, reinvest:0, reinvestCount:0 };
        document.getElementById('cfIn').innerText = d.in.toFixed(2);
        document.getElementById('cfInSub').innerText = `质押 ${d.inCount} 笔`;
        document.getElementById('cfOut').innerText = d.out.toFixed(2);
        document.getElementById('cfOutSub').innerText = `赎回 ${d.redeemCount} 笔 · 领取 ${d.reward.toFixed(2)}（${d.rewardCount} 笔）`;
        document.getElementById('cfNet').innerText = (d.in - d.out).toFixed(2);
        document.getElementById('cfReinvest').innerText = d.reinvest.toFixed(2);
        document.getElementById('cfReinvestSub').innerText = `复投 ${d.reinvestCount} 笔`;
    } else {
        let totalIn = 0, totalOut = 0, totalReward = 0, totalReinvest = 0;
        let totalInCount = 0, totalRedeemCount = 0, totalRewardCount = 0, totalReinvestCount = 0;
        dates.forEach(ds => {
            const d = dailyMap.get(ds) || { in:0, inCount:0, out:0, redeemCount:0, reward:0, rewardCount:0, reinvest:0, reinvestCount:0 };
            totalIn += d.in; totalInCount += d.inCount;
            totalOut += d.out;
            totalRedeemCount += d.redeemCount;
            totalReward += d.reward;
            totalRewardCount += d.rewardCount;
            totalReinvest += d.reinvest; totalReinvestCount += d.reinvestCount;
        });
        document.getElementById('cfIn').innerText = totalIn.toFixed(2);
        document.getElementById('cfInSub').innerText = `质押 ${totalInCount} 笔`;
        document.getElementById('cfOut').innerText = totalOut.toFixed(2);
        document.getElementById('cfOutSub').innerText = `赎回 ${totalRedeemCount} 笔 · 领取 ${totalReward.toFixed(2)}（${totalRewardCount} 笔）`;
        document.getElementById('cfNet').innerText = (totalIn - totalOut).toFixed(2);
        document.getElementById('cfReinvest').innerText = totalReinvest.toFixed(2);
        document.getElementById('cfReinvestSub').innerText = `复投 ${totalReinvestCount} 笔`;
    }

    const tbody = document.getElementById('cashflowTableBody');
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
        const canvas = document.getElementById('cashflowChart');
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
                            document.getElementById('cashflowDate').value = clickedDate;
                            updateCashflowCardsForDate(clickedDate);
                        }
                    } else {
                        cashflowChart.setActiveElements([]);
                        cashflowChart.update('none');
                        document.getElementById('cashflowDate').value = '';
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
    const tbody = document.getElementById('redeemTableBody');
    if (!tbody) return;
    const dateVal = document.getElementById('redeemDate')?.value || '';
    const search = (document.getElementById('redeemSearch')?.value || '').toLowerCase().trim();

    let list = allStakeRecords.filter(r => ['redeemed','settled','expired','restaked'].includes(r.status));
    if (dateVal) {
        list = list.filter(r => getDateStr(r.unstakeTime || r.unlockTime) === dateVal);
    }
    if (search) {
        list = list.filter(r => r.address.toLowerCase().includes(search));
    }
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
    const tbody = document.getElementById('reinvestTableBody');
    if (!tbody) return;
    const dateVal = document.getElementById('reinvestDate')?.value || '';
    const search = (document.getElementById('reinvestSearch')?.value || '').toLowerCase().trim();

    const reinvestSet = getReinvestSet();
    const reinvestMatch = getReinvestMatch();
    // ✅ 与每日统计/简报一致：全部复投新单（含已赎回）
    let list = allStakeRecords.filter(r => reinvestSet.has(r.orderId));
    if (dateVal) list = list.filter(r => getDateStr(r.stakeTime) === dateVal);
    if (search) list = list.filter(r => r.address.toLowerCase().includes(search));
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

document.getElementById('addressList').addEventListener('input', updateAddressCount);
window.onload = function() {
    init();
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

// ================= 打开BscScan下载页面 =================
