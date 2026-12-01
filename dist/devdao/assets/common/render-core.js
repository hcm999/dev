// ============ 公共渲染层：趋势图 / 资金流 / 赎回复投 / 简报（共用） ============

function updateAddressTrendChart() {
    const canvas = document.getElementById('addressTrendChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (addressTrendChart) addressTrendChart.destroy();

    // 预处理：找出所有地址的首单日期（用于计算新增）
    const addrFirstStake = new Map();
    // 预处理：记录所有订单的生命周期 [开始日, 结束日)
    const activeIntervals = [];
    // 预处理：记录“当日型”活跃（按 stakeTime 统计且目前未赎回的地址）
    const dailyActionMap = new Map();

    allStakeRecords.forEach(r => {
        if (r.stakeTime <= 0) return;
        const addr = (r.address || '').toLowerCase();
        const startDs = getDateStr(r.stakeTime);
        
        // 记录首单
        if (!addrFirstStake.has(addr) || startDs < addrFirstStake.get(addr)) {
            addrFirstStake.set(addr, startDs);
        }

        // 确定订单的存活结束日
        let endDs = '9999-12-31';
        if (r.status === 2 || r.status === 3) {
            endDs = getDateStr(r.redeemedAt || r.unlockTime);
        }

        activeIntervals.push({ addr, startDs, endDs });

        // 旧版逻辑：当日建单，且当前状态为 1（质押中）
        if (r.status === 1) {
            if (!dailyActionMap.has(startDs)) dailyActionMap.set(startDs, new Set());
            dailyActionMap.get(startDs).add(addr);
        }
    });

    const currentActiveAddresses = new Set();
    allStakeRecords.forEach(r => {
        if (r.status === 1) currentActiveAddresses.add((r.address || '').toLowerCase());
    });
    document.getElementById('totalActiveAddresses').innerHTML = `🟢 当前活跃: ${currentActiveAddresses.size}`;

    const chartLabels = [], stockActiveCounts = [], dailyActionCounts = [], newCounts = [], exitCounts = [];
    const nowTs = Math.floor(Date.now() / 1000);
    const todayBiz = getDateStr(nowTs);
    const [yy, mm, dd] = todayBiz.split('-').map(Number);
    const baseUtc = Date.UTC(yy, mm - 1, dd);

    // 先计算起始日期前一天的活跃地址，作为初始对比集
    const initDs = (() => {
        // 减去图表天数，才是真正的起始对比基准
        const p = new Date(baseUtc - addressTrendRange * 86400 * 1000); 
        return `${p.getUTCFullYear()}-${pad2(p.getUTCMonth()+1)}-${pad2(p.getUTCDate())}`;
})();
    let prevActiveSet = new Set();
    activeIntervals.forEach(interval => {
        if (interval.startDs <= initDs && interval.endDs > initDs) {
            prevActiveSet.add(interval.addr);
        }
    });

    // 按天遍历，生成快照
    for (let i = addressTrendRange - 1; i >= 0; i--) {
        const utcMs = baseUtc - i * 86400 * 1000;
        const dUtc = new Date(utcMs);
        const ds = `${dUtc.getUTCFullYear()}-${pad2(dUtc.getUTCMonth()+1)}-${pad2(dUtc.getUTCDate())}`;
        const bj = new Date(utcMs + 8 * 3600 * 1000);
        chartLabels.push(`${bj.getUTCMonth()+1}/${bj.getUTCDate()}`);

        // 1. 存量活跃（新版逻辑：只要当天有未赎回订单就算）
        const todayStockActive = new Set();
        activeIntervals.forEach(interval => {
            if (interval.startDs <= ds && interval.endDs > ds) {
                todayStockActive.add(interval.addr);
            }
        });

        // 2. 当日动作活跃（旧版逻辑：当天建单且目前未赎回）
        const todayDailyAction = dailyActionMap.get(ds) || new Set();

        // 3. 新增地址
        const todayNew = new Set();
        addrFirstStake.forEach((firstDs, addr) => {
            if (firstDs === ds) todayNew.add(addr);
        });

        // 4. 离场地址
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
                { 
                    label: '存量活跃地址', 
                    data: stockActiveCounts, 
                    backgroundColor: 'rgba(59, 130, 246, 0.7)', // 较深的蓝色
                    borderColor: '#3b82f6', 
                    borderWidth: 1, 
                    borderRadius: 3, 
                    order: 4, 
                    yAxisID: 'y' 
                },
                { 
                    label: '当日动作活跃', 
                    data: dailyActionCounts, 
                    backgroundColor: 'rgba(139, 92, 246, 0.8)', // 紫色
                    borderColor: '#8b5cf6', 
                    borderWidth: 1, 
                    borderRadius: 3, 
                    order: 3, 
                    yAxisID: 'y' 
                },
                { 
                    label: '新增地址', 
                    data: newCounts, 
                    type: 'line', 
                    borderColor: '#22c55e', 
                    backgroundColor: 'rgba(34, 197, 94, 0.1)', 
                    borderWidth: 2.5, 
                    pointRadius: 3, 
                    pointBackgroundColor: '#22c55e', 
                    tension: 0.3, 
                    fill: false, 
                    order: 1, 
                    yAxisID: 'y' 
                },
                { 
                    label: '离场地址', 
                    data: exitCounts, 
                    type: 'line', 
                    borderColor: '#ef4444', 
                    backgroundColor: 'rgba(239, 68, 68, 0.1)', 
                    borderWidth: 2, 
                    borderDash: [5, 5], 
                    pointRadius: 2, 
                    pointBackgroundColor: '#ef4444', 
                    tension: 0.3, 
                    fill: false, 
                    order: 2, 
                    yAxisID: 'y' 
                }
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

function updateTrendChart() {
    const ctx = document.getElementById('trendChart').getContext('2d');
    if(trendChart) trendChart.destroy();

    const dailyNewMap = new Map(), dailyActiveMap = new Map();
    const dailyReinvestMap = new Map(), dailyRedeemMap = new Map();

    allStakeRecords.forEach(r => {
        if (r.stakeTime <= 0) return;
        const stakeDs = getDateStr(r.stakeTime);
        const amt = principalOf(r);

        // 新增质押（所有订单按创建日）
        dailyNewMap.set(stakeDs, (dailyNewMap.get(stakeDs) || 0) + amt);

        // 活跃质押（status=1 且未解锁，按创建日）
        if (r.status === 1 && r.unlockTime > 0) {
            dailyActiveMap.set(stakeDs, (dailyActiveMap.get(stakeDs) || 0) + amt);
        }

        // 【修改】复投：复投新订单（previousOrderId > 0），按新单创建日
        if (r.previousOrderId > 0) {
            dailyReinvestMap.set(stakeDs, (dailyReinvestMap.get(stakeDs) || 0) + amt);
        }

        // 【修改】赎回：status 2 或 3，按 redeemedAt（含被复投的旧单）
        if (r.status === 2 || r.status === 3) {
            const redeemTs = r.redeemedAt || r.unlockTime;
            if (redeemTs > 0) {
                const redeemDs = getDateStr(redeemTs);
                dailyRedeemMap.set(redeemDs, (dailyRedeemMap.get(redeemDs) || 0) + totalOf(r));  // 本金改amt
            }
        }
    });

    const dates = Array.from(dailyNewMap.keys()).sort().slice(-trendRange);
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
                { label: '赎回本息', data: dates.map(d => dailyRedeemMap.get(d) || 0), backgroundColor: '#f59e0b', borderRadius: 3, maxBarThickness: 18 }    // 【柱子版】
            ]
        },

        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },   // ← 关键：按当天索引显示全部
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
                            const net = get('新增质押') - get('赎回本息');
                            return '净流入: ' + net.toFixed(2) + ' UUSD';
                        }
                    }
                }
            }
        }
    });
}

function updateCashflowCardsForDate(targetDate) {
    const dailyMap = computeDailyMap();
    const d = dailyMap.get(targetDate) || { in:0, inCount:0, out:0, outCount:0, redeemPrincipal:0, reward:0, reinvest:0, reinvestCount:0 };

    document.getElementById('cfIn').innerText = d.in.toFixed(2);
    document.getElementById('cfInSub').innerText = `质押 ${d.inCount} 笔`;
    document.getElementById('cfOut').innerText = d.out.toFixed(2);
    document.getElementById('cfOutSub').innerText = `赎回 ${d.outCount} 笔 · 收益 ${d.reward.toFixed(2)}`;
    document.getElementById('cfNet').innerText = (d.in - d.out).toFixed(2);
    document.getElementById('cfReinvest').innerText = d.reinvest.toFixed(2);
    document.getElementById('cfReinvestSub').innerText = `复投 ${d.reinvestCount} 笔`;

    const crEl = document.getElementById('cfReinvestRate');
    if (crEl) {
        if (d.redeemPrincipal > 0) {
            const rate = d.reinvest / d.redeemPrincipal * 100;
            crEl.innerText = '复投率 ' + rate.toFixed(2) + '%';
            crEl.style.color = rate > 100 ? '#f59e0b' : '#8b5cf6';
            crEl.title = `复投 ${d.reinvest.toFixed(2)} / 赎回本金 ${d.redeemPrincipal.toFixed(2)} UUSD`;
        } else {
            crEl.innerText = '复投率 --';
            crEl.style.color = '#8b5cf6';
            crEl.title = '';
        }
    }
}

function renderCashflow(skipChart = false) {
    const dateInput = document.getElementById('cashflowDate');
    const rangeSel = document.getElementById('cashflowRange');
    const range = rangeSel ? parseInt(rangeSel.value) : 30;

    const dailyMap = computeDailyMap();

    let dates = Array.from(dailyMap.keys()).sort();
    if (range > 0) dates = dates.slice(-range);

    const tableDates = [...dates].reverse();

    function rateHtml(reinvest, redeem, fontSize) {
        if (!redeem || redeem <= 0) {
            return `<span style="color:#4a5a7a;">--</span>`;
        }
        const rate = reinvest / redeem * 100;
        const color = rate > 100 ? '#f59e0b' : '#8b5cf6';
        const weight = rate > 100 ? '600' : '500';
        const size = fontSize ? `font-size:${fontSize};` : '';
        return `<span style="color:${color};font-weight:${weight};${size}"
                    title="复投 ${reinvest.toFixed(2)} / 赎回本金 ${redeem.toFixed(2)}">${rate.toFixed(2)}%</span>`;
    }

    // 顶部 4 张卡片
    if (dateInput && dateInput.value) {
        const d = dailyMap.get(dateInput.value) || { in:0, inCount:0, out:0, outCount:0, redeemPrincipal:0, reward:0, reinvest:0, reinvestCount:0 };
        document.getElementById('cfIn').innerText = d.in.toFixed(2);
        document.getElementById('cfInSub').innerText = `质押 ${d.inCount} 笔`;
        document.getElementById('cfOut').innerText = d.out.toFixed(2);
        document.getElementById('cfOutSub').innerText = `赎回 ${d.outCount} 笔 · 收益 ${d.reward.toFixed(2)}`;
        document.getElementById('cfNet').innerText = (d.in - d.out).toFixed(2);
        document.getElementById('cfReinvest').innerText = d.reinvest.toFixed(2);
        document.getElementById('cfReinvestSub').innerText = `复投 ${d.reinvestCount} 笔`;

        const crEl = document.getElementById('cfReinvestRate');
        if (crEl) {
            if (d.redeemPrincipal > 0) {
                const rate = d.reinvest / d.redeemPrincipal * 100;
                crEl.innerText = '复投率 ' + rate.toFixed(2) + '%';
                crEl.style.color = rate > 100 ? '#f59e0b' : '#8b5cf6';
                crEl.title = `复投 ${d.reinvest.toFixed(2)} / 赎回本金 ${d.redeemPrincipal.toFixed(2)} UUSD`;
            } else {
                crEl.innerText = '复投率 --';
                crEl.style.color = '#8b5cf6';
                crEl.title = '';
            }
        }
    } else {
        let totalIn = 0, totalOut = 0, totalReward = 0, totalReinvest = 0;
        let totalInCount = 0, totalOutCount = 0, totalReinvestCount = 0;
        let totalRedeemPrincipal = 0;
        dates.forEach(ds => {
            const d = dailyMap.get(ds) || { in:0, inCount:0, out:0, outCount:0, redeemPrincipal:0, reward:0, reinvest:0, reinvestCount:0 };
            totalIn += d.in; totalInCount += d.inCount;
            totalOut += d.out; totalOutCount += d.outCount;
            totalReward += d.reward;
            totalReinvest += d.reinvest; totalReinvestCount += d.reinvestCount;
            totalRedeemPrincipal += d.redeemPrincipal;
        });
        document.getElementById('cfIn').innerText = totalIn.toFixed(2);
        document.getElementById('cfInSub').innerText = `质押 ${totalInCount} 笔`;
        document.getElementById('cfOut').innerText = totalOut.toFixed(2);
        document.getElementById('cfOutSub').innerText = `赎回 ${totalOutCount} 笔 · 收益 ${totalReward.toFixed(2)}`;
        document.getElementById('cfNet').innerText = (totalIn - totalOut).toFixed(2);
        document.getElementById('cfReinvest').innerText = totalReinvest.toFixed(2);
        document.getElementById('cfReinvestSub').innerText = `复投 ${totalReinvestCount} 笔`;

        const crEl = document.getElementById('cfReinvestRate');
        if (crEl) {
            if (totalRedeemPrincipal > 0) {
                const rate = totalReinvest / totalRedeemPrincipal * 100;
                crEl.innerText = '复投率 ' + rate.toFixed(2) + '%';
                crEl.style.color = rate > 100 ? '#f59e0b' : '#8b5cf6';
                crEl.title = `复投 ${totalReinvest.toFixed(2)} / 赎回本金 ${totalRedeemPrincipal.toFixed(2)} UUSD`;
            } else {
                crEl.innerText = '复投率 --';
                crEl.style.color = '#8b5cf6';
                crEl.title = '';
            }
        }
    }

    // 表格
    const tbody = document.getElementById('cashflowTableBody');
    let html = '';
    tableDates.forEach(ds => {
        const d = dailyMap.get(ds) || { in:0, inCount:0, out:0, outCount:0, redeemPrincipal:0, reward:0, reinvest:0, reinvestCount:0 };
        const net = d.in - d.out;
        html += `<tr>
            <td>${ds}</td>
            <td class="amount-cell" style="color:#10b981;">${d.in.toFixed(2)}</td>
            <td class="amount-cell" style="color:#f97316;">${(d.redeemPrincipal||0).toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${d.reward.toFixed(2)}</td>
            <td class="amount-cell" style="color:#f97316;">${d.out.toFixed(2)}</td>
            <td class="amount-cell" style="color:${net>=0?'#10b981':'#ef4444'};">${net.toFixed(2)}</td>
            <td class="amount-cell" style="color:#8b5cf6;">${d.reinvest.toFixed(2)}</td>
            <td>${rateHtml(d.reinvest, d.redeemPrincipal)}</td>
        </tr>`;
    });
    tbody.innerHTML = html || '<tr><td colspan="8" class="empty-state">暂无数据</td></tr>';

    // 图表：skipChart=true 时不重建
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
                                return '净流入: ' + net.toFixed(2) + ' UUSD';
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

    // 【修改】包含 status=2（正常赎回）和 status=3（被复投的旧单）
    let list = allStakeRecords.filter(r => r.status === 2 || r.status === 3);
    if (dateVal) list = list.filter(r => getDateStr(r.redeemedAt || r.unlockTime) === dateVal);
    if (search) list = list.filter(r => r.address.toLowerCase().includes(search));
    list.sort((a, b) => (b.redeemedAt || b.unlockTime || 0) - (a.redeemedAt || a.unlockTime || 0));

    if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-state">暂无数据</td></tr>';
        return;
    }
    tbody.innerHTML = list.map((r, i) => {
        const isReinvested = r.status === 3;
        return `<tr>
            <td>${i+1}</td>
            <td class="address-cell" onclick="copyAddress('${r.address}')">${shorten(r.address)}${isReinvested ? ' <span style="font-size:0.55rem;color:#c084fc;border:1px solid #c084fc;border-radius:3px;padding:0 3px;">复投</span>' : ''}</td>
            <td class="amount-cell">${principalOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#ef4444;">${profitOf(r).toFixed(2)}</td>
            <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totalOf(r).toFixed(2)}</td>
            <td><span class="badge-duration ${r.product===0?'p15':'p30'}">${r.productText}</span></td>
            <td>${formatTime(r.redeemedAt || r.unlockTime)}</td>
        </tr>`;
    }).join('');
}

function renderReinvest() {
    const tbody = document.getElementById('reinvestTableBody');
    if (!tbody) return;
    const dateVal = document.getElementById('reinvestDate')?.value || '';
    const search = (document.getElementById('reinvestSearch')?.value || '').toLowerCase().trim();

    // 【修改】显示全部复投新单（含已赎回/已复投）
    let list = allStakeRecords.filter(r => r.previousOrderId > 0);
    if (dateVal) list = list.filter(r => getDateStr(r.stakeTime) === dateVal);
    if (search) list = list.filter(r => r.address.toLowerCase().includes(search));
    list.sort((a, b) => (b.stakeTime || 0) - (a.stakeTime || 0));

    if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state">暂无数据</td></tr>';
        return;
    }
    tbody.innerHTML = list.map((r, i) => `<tr>
        <td>${i+1}</td>
        <td class="address-cell" onclick="copyAddress('${r.address}')">${shorten(r.address)}</td>
        <td class="amount-cell">${principalOf(r).toFixed(2)}</td>
        <td class="amount-cell" style="color:#ef4444;">${profitOf(r).toFixed(2)}</td>
        <td class="amount-cell" style="color:#fbbf24;font-weight:700;">${totalOf(r).toFixed(2)}</td>
        <td><span class="badge-duration ${r.product===0?'p15':'p30'}">${r.productText}</span></td>
        <td>${r.previousOrderId || '--'}</td>
        <td>${r.statusText}</td>
        <td>${formatTime(r.stakeTime)}</td>
    </tr>`).join('');
}

function openReportModal() {
    if (allStakeRecords.length === 0) {
        alert('⚠️ 请先加载或查询数据后再生成简报');
        return;
    }

    // 按当前每日统计起始时间口径，默认选择"昨天"业务日
    const nowTs = Math.floor(Date.now() / 1000);
    const todayBiz = getDateStr(nowTs);
    const [yy, mm, dd] = todayBiz.split('-').map(Number);
    const prevUtc = Date.UTC(yy, mm - 1, dd) - 86400 * 1000;
    const p = new Date(prevUtc);
    const yesterdayBiz = `${p.getUTCFullYear()}-${pad2(p.getUTCMonth()+1)}-${pad2(p.getUTCDate())}`;

    document.getElementById('reportStartDate').value = yesterdayBiz;
    document.getElementById('reportEndDate').value = yesterdayBiz;

    updateReportData();
    document.getElementById('reportModal').style.display = 'flex';
}

function closeReportModal() {
    document.getElementById('reportModal').style.display = 'none';
}

function updateReportData() {
    const startStr = document.getElementById('reportStartDate').value;
    const endStr = document.getElementById('reportEndDate').value;
    if (!startStr || !endStr) return;

    if (startStr > endStr) {
        alert('⚠️ 开始日期不能大于结束日期');
        return;
    }

    const [sy, sm, sd] = startStr.split('-').map(Number);
    const [ey, em, ed] = endStr.split('-').map(Number);

    // 业务日 D 的区间 = [D dailyStartHour:00, D+1 dailyStartHour:00) 北京时间
    const startTs = Math.floor(Date.UTC(sy, sm - 1, sd) / 1000) - 8 * 3600 + dailyStartHour * 3600;
    const endTs   = Math.floor(Date.UTC(ey, em - 1, ed) / 1000) - 8 * 3600 + 86400 + dailyStartHour * 3600;

    const isSingleDay = (startStr === endStr);
    const titleDate = isSingleDay ? startStr : `${startStr} 至 ${endStr}`;

    const bjStartDisplay  = fmtTsOffset(startTs, 8);
    const bjEndDisplay    = fmtTsOffset(endTs, 8);
    const utcStartDisplay = fmtTsOffset(startTs, 0);
    const utcEndDisplay   = fmtTsOffset(endTs, 0);

    // 质押合计（含复投新单）
    let totalStakeAmt = 0, stakeCount = 0;
    const stakeAddrs = new Set();

    // 首次质押（不含复投）—— 新增
    let firstStakeAmt = 0, firstStakeCount = 0;
    const firstStakeAddrs = new Set();

    // 周期分布（含复投）
    let p15Amt = 0, p15Count = 0; const p15Addrs = new Set();
    let p30Amt = 0, p30Count = 0; const p30Addrs = new Set();

    // 复投
    let reinvestAmt = 0, reinvestCount = 0; const reinvestAddrs = new Set();

    // 赎回（含 status 2 和 3）
    let redeemAmt = 0, redeemCount = 0; const redeemAddrs = new Set();

    allStakeRecords.forEach(r => {
        if (r.stakeTime >= startTs && r.stakeTime < endTs) {
            const amt = principalOf(r);
            totalStakeAmt += amt;
            stakeCount++;
            stakeAddrs.add(r.address);

            // 首投 / 复投 拆分：两者之和 = 质押金额
            if (r.previousOrderId > 0) {
                reinvestAmt += amt;
                reinvestCount++;
                reinvestAddrs.add(r.address);
            } else {
                firstStakeAmt += amt;
                firstStakeCount++;
                firstStakeAddrs.add(r.address);
            }

            // 周期分布：所有订单（含复投），与管理端口径一致
            if (r.product === 0) {
                p15Amt += amt; p15Count++; p15Addrs.add(r.address);
            } else if (r.product === 1) {
                p30Amt += amt; p30Count++; p30Addrs.add(r.address);
            }
        }

        if (r.status === 2 || r.status === 3) {
            const ts = r.redeemedAt || r.unlockTime;
            if (ts >= startTs && ts < endTs) {
                redeemAmt += totalOf(r);
                redeemCount++;
                redeemAddrs.add(r.address);
            }
        }
    });

    const fmt = num => num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const p15Pct = totalStakeAmt > 0 ? (p15Amt / totalStakeAmt * 100).toFixed(2) : '0.00';
    const p30Pct = totalStakeAmt > 0 ? (p30Amt / totalStakeAmt * 100).toFixed(2) : '0.00';
    const netAmt = totalStakeAmt - redeemAmt;   // 资金净额 = 质押金额 - 赎回金额
    const firstPct = totalStakeAmt > 0 ? (firstStakeAmt / totalStakeAmt * 100).toFixed(2) : '0.00';
    const reinvestPct = totalStakeAmt > 0 ? (reinvestAmt / totalStakeAmt * 100).toFixed(2) : '0.00';

    const html = `
        <div style="font-family: sans-serif;">
            <div style="font-size: 1.1rem; font-weight: 700; color: #3b82f6; margin-bottom: 4px;">DEV数据简报｜${titleDate}</div>
            <div style="color: #8899bb; font-size: 0.72rem; margin-bottom: 4px; line-height: 1.6;">⏰ 北京时间：${bjStartDisplay} → ${bjEndDisplay}</div>
            <div style="color: #8899bb; font-size: 0.72rem; margin-bottom: 16px; line-height: 1.6;">⛓️ 链上时间(UTC)：${utcStartDisplay} → ${utcEndDisplay}</div>

            <!-- 质押金额（含首次 + 复投） -->
            <div style="background: #111827; border-radius: 8px; padding: 12px; margin-bottom: 12px;">
                <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px;">📥 质押金额：<span style="color: #10b981; font-size: 1.1rem;">${fmt(totalStakeAmt)} UUSD</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem; margin-bottom: 4px;"><span>新增订单</span><span>${stakeCount} 笔</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem;"><span>质押钱包（去重）</span><span>${stakeAddrs.size} 个</span></div>
                <div style="border-top: 1px dashed #2a3a5a; margin-top: 8px; padding-top: 8px;">
                    <div style="display: flex; justify-content: space-between; font-size: 0.8rem;">
                        <span style="color: #8899bb;">├ 首次质押</span>
                        <span><span style="color:#22c55e;font-weight:600;">${fmt(firstStakeAmt)}</span> UUSD｜${firstStakeCount} 笔｜${firstStakeAddrs.size} 钱包｜占 ${firstPct}%</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 0.8rem; margin-top: 4px;">
                        <span style="color: #8899bb;">└ 复投质押</span>
                        <span><span style="color:#8b5cf6;font-weight:600;">${fmt(reinvestAmt)}</span> UUSD｜${reinvestCount} 笔｜${reinvestAddrs.size} 钱包｜占 ${reinvestPct}%</span>
                    </div>
                </div>
            </div>

            <!-- 赎回金额 -->
            <div style="background: #111827; border-radius: 8px; padding: 12px; margin-bottom: 16px;">
                <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px;">📤 赎回金额：<span style="color: #f97316; font-size: 1.1rem;">${fmt(redeemAmt)} UUSD</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem; margin-bottom: 4px;"><span>订单赎回（含本息）</span><span>${redeemCount} 笔</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem;"><span>赎回钱包（去重）</span><span>${redeemAddrs.size} 个</span></div>
            </div>

            <!-- 资金净额 -->
            <div style="background: #111827; border-radius: 8px; padding: 12px; margin-bottom: 16px;">
                <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px;">💵 资金净额：<span style="color: ${netAmt >= 0 ? '#22c55e' : '#f87171'}; font-size: 1.1rem;">${netAmt >= 0 ? '+' : ''}${fmt(netAmt)} UUSD</span></div>
                <div style="display: flex; justify-content: space-between; color: #8899bb; font-size: 0.8rem;"><span>质押金额 − 赎回金额</span><span>${fmt(totalStakeAmt)} − ${fmt(redeemAmt)}</span></div>
            </div>

            <!-- 周期分布 -->
            <div style="font-weight: 600; color: #e8edf5; margin-bottom: 8px; font-size: 0.9rem;">📊 产品周期分布：</div>
            <div style="font-size: 0.8rem; line-height: 1.8; color: #8899bb;">
                <div>🟦 15 天：<span style="color:#60a5fa;font-weight:600;">${fmt(p15Amt)} UUSD</span>｜占 ${p15Pct}%｜${p15Count} 笔｜${p15Addrs.size} 个钱包</div>
                <div>🟪 30 天：<span style="color:#a78bfa;font-weight:600;">${fmt(p30Amt)} UUSD</span>｜占 ${p30Pct}%｜${p30Count} 笔｜${p30Addrs.size} 个钱包</div>
            </div>

            <div style="color: #64748b; font-size: 0.7rem; margin-top: 16px; text-align: center; border-top: 1px solid #2a3a5a; padding-top: 10px;">
                注：质押金额 = 首次质押 + 复投质押；周期分布含复投。<br>
                详细数据：https://www.ganaweb3.top
            </div>
        </div>
    `;

    document.getElementById('reportContent').innerHTML = html;

    currentReportText = `DEV数据简报｜${titleDate}
北京时间：${bjStartDisplay} → ${bjEndDisplay}
链上时间(UTC)：${utcStartDisplay} → ${utcEndDisplay}

质押金额：${fmt(totalStakeAmt)} UUSD
新增订单：${stakeCount} 笔
质押钱包（去重地址）：${stakeAddrs.size} 个
├ 首次质押：${fmt(firstStakeAmt)} UUSD｜${firstStakeCount} 笔｜${firstStakeAddrs.size} 个钱包｜占 ${firstPct}%
└ 复投质押：${fmt(reinvestAmt)} UUSD｜${reinvestCount} 笔｜${reinvestAddrs.size} 个钱包｜占 ${reinvestPct}%

赎回金额：${fmt(redeemAmt)} UUSD
订单赎回：${redeemCount} 笔
赎回钱包（去重地址）：${redeemAddrs.size} 个

资金净额：${fmt(netAmt)} UUSD（质押金额 − 赎回金额 = ${fmt(totalStakeAmt)} − ${fmt(redeemAmt)}）

产品周期分布：
15 天：${fmt(p15Amt)} UUSD｜占 ${p15Pct}%｜${p15Count} 笔｜${p15Addrs.size} 个钱包
30 天：${fmt(p30Amt)} UUSD｜占 ${p30Pct}%｜${p30Count} 笔｜${p30Addrs.size} 个钱包

注：质押金额 = 首次质押 + 复投质押；周期分布含复投。
详细数据：https://www.ganaweb3.top`;
}

function copyReportText() {
    if (!currentReportText) return;
    navigator.clipboard.writeText(currentReportText).then(() => {
        alert('✅ 文字报告已复制到剪贴板');
    }).catch(err => {
        alert('❌ 复制失败：' + err.message);
    });
}

function downloadReportImage() {
    const target = document.getElementById('reportContent');
    if (!target) return;
    
    const originalBg = target.style.backgroundColor;
    target.style.backgroundColor = '#0a0e1a';
    
    html2canvas(target, {
        scale: 2,
        backgroundColor: '#0a0e1a',
        useCORS: true
    }).then(canvas => {
        target.style.backgroundColor = originalBg;
        const a = document.createElement('a');
        a.href = canvas.toDataURL('image/png');
        const startStr = document.getElementById('reportStartDate').value;
        const endStr = document.getElementById('reportEndDate').value;
        const titleDate = startStr === endStr ? startStr : `${startStr}_${endStr}`;
        a.download = `DEV简报_${titleDate}.png`;
        a.click();
    }).catch(err => {
        target.style.backgroundColor = originalBg;
        alert('生成图片失败：' + err.message);
    });
}

function setTrendRange(d, btn) {
    trendRange = d;
    const card = btn?.closest('.chart-card');
    if (card) {
        card.querySelectorAll('.range-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
    }
    updateTrendChart();
}

function setExpiryRange(d, btn) {
    expiryRange = d;
    const card = btn?.closest('.chart-card');
    if (card) {
        card.querySelectorAll('.range-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
    }
    updateExpiryChart();
}

function clearFilters() {
    $('filterType').value = 'all';
    $('filterDate').value = '';
    $('searchAddress').value = '';
    applyFilters();
}
