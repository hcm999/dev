// ============ 管理端专属面板：日历墙刷新 / 排行榜 / 导出 / 数据简报 ============

function refreshCalendarWall() {
    calendarToday = getDateStr(Math.floor(Date.now() / 1000));
    calendarRangeEnd = calendarDateOffset(calendarToday, 30);
    if (!calendarSelectedDate) calendarSelectedDate = calendarToday;
    if (!calendarCursor) calendarCursor = calendarMonthFirst(calendarToday);

    calendarWallData = new Map();
    const records = allStakeRecords.length ? allStakeRecords : queryResults;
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

    // 活跃口径：当前锁仓中 / 可赎回（isActive）
    (queryResults || []).forEach(r => {
        if (!r.address || !r.isActive) return;
        const v = getOrCreate(r.address);
        const p = principalOf(r);
        v.active += p;
        if (r.product === 0) v.p15 += p;
        else v.p30 += p;
        if (r.unlockTime > 0 && (v.nextExpiry === 0 || r.unlockTime < v.nextExpiry)) v.nextExpiry = r.unlockTime;
    });

    // 累计口径：历史全部订单（含已赎回/已复投及复投新单）
    const histSource = allStakeRecords.length ? allStakeRecords : (queryResults || []);
    const reinvestKeys = buildReinvestAddressOrderSet(histSource);
    histSource.forEach(r => {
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
    a.download = `ang_leaderboard_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('🏆 排行榜已导出', 'ok');
}

function exportExpiryTable() {
    if(!queryResults.length) { alert('没有数据可导出'); return; }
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

    const rows = [];
    let cumSum = 0;
    const [yy, mm, dd] = todayDs.split('-').map(Number);
    const baseUtc = Date.UTC(yy, mm - 1, dd);

    const totalDays = Math.max(expiryRange, 30);
    for(let i = 0; i < totalDays; i++) {
        const utcMs = baseUtc + i * 86400 * 1000;
        const dUtc = new Date(utcMs);
        const ds = `${dUtc.getUTCFullYear()}-${String(dUtc.getUTCMonth()+1).padStart(2,'0')}-${String(dUtc.getUTCDate()).padStart(2,'0')}`;
        const bj = new Date(utcMs + 8 * 3600 * 1000);
        const display = `${bj.getUTCMonth()+1}/${bj.getUTCDate()}`;
        const p15 = dailyP15.get(ds) || 0;
        const y15 = dailyY15.get(ds) || 0;
        const p30 = dailyP30.get(ds) || 0;
        const y30 = dailyY30.get(ds) || 0;
        const total = p15 + y15 + p30 + y30;
        cumSum += total;
        rows.push([display, total.toFixed(2), p15.toFixed(2), y15.toFixed(2), p30.toFixed(2), y30.toFixed(2), cumSum.toFixed(2)]);
    }

    const headers = ['日期', '合计到期', '15天到期本金', '15天到期收益', '30天到期本金', '30天到期收益', '累计到期'];
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_到期明细_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('📥 到期明细已导出', 'ok');
}

function exportCSV() {
    if(!filteredResults.length) { alert('没有数据可导出'); return; }
    const headers = ['序号', '地址', '本金', '收益', '本金+收益', '产品', '质押时间', '解锁时间', '剩余', '状态'];
    const sorted = [...filteredResults].sort((a, b) => (b.stakeTime || 0) - (a.stakeTime || 0));
    const rows = sorted.map((r, i) => [
        i+1, r.address, principalOf(r).toFixed(2), profitOf(r).toFixed(2), totalOf(r).toFixed(2),
        r.productText || '--', formatTime(r.stakeTime), formatTime(r.unlockTime),
        timeRemain(r.unlockTime - Math.floor(Date.now()/1000)),
        statusText(r.status)
    ]);
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_records_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('📥 CSV已导出', 'ok');
}

function exportDailyStats() {
    const reinvestSet = getReinvestSet();
    const dailyMap = new Map();
    function ensureDay(ds) {
        if (!dailyMap.has(ds)) dailyMap.set(ds, { stake: 0, active: 0, p15: 0, p30: 0, reinvest: 0, redeem: 0 });
        return dailyMap.get(ds);
    }
    allStakeRecords.forEach(r => {
        const p = principalOf(r);
        if (r.stakeTime > 0) {
            const ds = getDateStr(r.stakeTime);
            const d = ensureDay(ds);
            d.stake += p;
            if (r.isActive && r.unlockTime > 0) d.active += p;
            if (r.product === 0) d.p15 += p;
            if (r.product === 1) d.p30 += p;
            if (reinvestSet.has(r.orderId)) d.reinvest += p;
        }
        if (['redeemed','settled','expired','restaked'].includes(r.status)) {
            const ts = r.unstakeTime || r.redeemedAt || r.unlockTime;
            if (ts > 0) ensureDay(getDateStr(ts)).redeem += totalOf(r);
        }
    });
    const sorted = Array.from(dailyMap.keys()).sort().reverse();
    const headers = ['日期', '新增质押', '活跃质押', '15天周期', '30天周期', '复投', '赎回'];
    const rows = sorted.map(d => {
        const v = dailyMap.get(d);
        return [d, v.stake.toFixed(2), v.active.toFixed(2), v.p15.toFixed(2), v.p30.toFixed(2), v.reinvest.toFixed(2), v.redeem.toFixed(2)];
    });
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_daily_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('📥 每日统计已导出', 'ok');
}

function exportCashflow() {
    const reinvestSet = getReinvestSet();
    const dailyMap = new Map();
    function ensureDay(ds) {
        if (!dailyMap.has(ds)) dailyMap.set(ds, {
            in: 0, inCount: 0, out: 0, outCount: 0,
            redeemPrincipal: 0, reward: 0, reinvest: 0, reinvestCount: 0
        });
        return dailyMap.get(ds);
    }
    allStakeRecords.forEach(r => {
        if (r.stakeTime > 0) {
            const d = ensureDay(getDateStr(r.stakeTime));
            d.in += principalOf(r); d.inCount += 1;
            if (reinvestSet.has(r.orderId)) {
                d.reinvest += principalOf(r); d.reinvestCount += 1;
            }
        }
        if (['redeemed','settled','expired','restaked'].includes(r.status)) {
            const ts = r.unstakeTime || r.unlockTime;
            if (ts > 0) {
                const d = ensureDay(getDateStr(ts));
                const pr = principalOf(r), pf = profitOf(r);
                d.out += pr + pf; d.outCount += 1;
                d.redeemPrincipal += pr;
                d.reward += pf;
            }
        }
    });
    const dates = Array.from(dailyMap.keys()).sort();
    const headers = ['日期', '实际入金', '入金笔数', '订单赎回(本金)', '赎回笔数', '收益领取', '实际出金', '资金净额', '本金复投', '复投笔数'];
    const rows = dates.map(ds => {
        const d = dailyMap.get(ds);
        return [
            ds,
            d.in.toFixed(2), d.inCount,
            d.redeemPrincipal.toFixed(2), d.outCount,
            d.reward.toFixed(2),
            d.out.toFixed(2),
            (d.in - d.out).toFixed(2),
            d.reinvest.toFixed(2), d.reinvestCount
        ];
    });
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_cashflow_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('💰 每天进出已导出', 'ok');
}

function exportRedeem() {
    const list = allStakeRecords.filter(r => ['redeemed','settled','expired','restaked'].includes(r.status));
    if (!list.length) { alert('没有数据可导出'); return; }
    const headers = ['序号', '地址', '本金', '收益', '合计', '产品', '状态', '赎回时间'];
    const rows = list.map((r, i) => [
        i+1, r.address, principalOf(r).toFixed(2), profitOf(r).toFixed(2), totalOf(r).toFixed(2),
        r.productText, r.status === 'restaked' ? '复投转出' : statusText(r.status), formatTime(r.unstakeTime || r.unlockTime)
    ]);
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_redeem_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('💸 赎回记录已导出', 'ok');
}

function exportReinvest() {
    const reinvestSet = getReinvestSet();
    const reinvestMatch = getReinvestMatch();
    const list = allStakeRecords.filter(r => reinvestSet.has(r.orderId));
    if (!list.length) { alert('没有数据可导出'); return; }
    const headers = ['序号', '地址', '本金', '收益', '合计', '产品', '原订单ID', '原周期', '复投时间'];
    const rows = list.map((r, i) => {
        const old = reinvestMatch.get(r.orderId);
        return [
            i+1, r.address, principalOf(r).toFixed(2), profitOf(r).toFixed(2), totalOf(r).toFixed(2),
            r.productText, old ? old.orderId : '', old ? (old.productText || '') : '', formatTime(r.stakeTime)
        ];
    });
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_reinvest_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('🔁 复投记录已导出', 'ok');
}

function renderExpired() {
    const tbody = document.getElementById('expiredTableBody');
    if (!tbody) return;
    const search = (document.getElementById('expiredSearch')?.value || '').toLowerCase().trim();
    const now = Math.floor(Date.now() / 1000);

    let list = queryResults.filter(r => r.isActive && r.unlockTime > 0 && r.unlockTime <= now);
    if (search) {
        list = list.filter(r => r.address.toLowerCase().includes(search));
    }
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

function exportExpired() {
    const now = Math.floor(Date.now() / 1000);
    const list = queryResults.filter(r => r.isActive && r.unlockTime > 0 && r.unlockTime <= now);
    if (!list.length) { alert('没有数据可导出'); return; }
    const headers = ['序号', '地址', '本金', '收益', '合计', '产品', '到期时间', '逾期天数'];
    const rows = list.map((r, i) => {
        const overdue = Math.floor((now - r.unlockTime) / 86400);
        return [
            i+1, r.address, principalOf(r).toFixed(2), profitOf(r).toFixed(2), totalOf(r).toFixed(2),
            r.productText, formatTime(r.unlockTime), overdue + '天'
        ];
    });
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_expired_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('⚠️ 到期未赎已导出', 'ok');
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

function updateReportData() {
    const startStr = document.getElementById('reportStartDate').value;
    const endStr = document.getElementById('reportEndDate').value;
    if (!startStr || !endStr) return;
    if (startStr > endStr) { alert('⚠️ 开始日期不能大于结束日期'); return; }

    const [sy, sm, sd] = startStr.split('-').map(Number);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const startTs = Math.floor(Date.UTC(sy, sm - 1, sd) / 1000) - 8 * 3600 + dailyStartHour * 3600;
    const endTs = Math.floor(Date.UTC(ey, em - 1, ed) / 1000) - 8 * 3600 + 86400 + dailyStartHour * 3600;
    const isSingleDay = (startStr === endStr);
    const titleDate = isSingleDay ? startStr : `${startStr} 至 ${endStr}`;
    const bjStartDisplay = fmtTsOffset(startTs, 8);
    const bjEndDisplay = fmtTsOffset(endTs, 8);
    const utcStartDisplay = fmtTsOffset(startTs, 0);
    const utcEndDisplay = fmtTsOffset(endTs, 0);

    const reinvestSet = getReinvestSet();   // ✅ 统一调用

    let totalStakeAmt = 0, stakeCount = 0; const stakeAddrs = new Set();
    let firstStakeAmt = 0, firstStakeCount = 0; const firstStakeAddrs = new Set();
    let reinvestAmt = 0, reinvestCount = 0; const reinvestAddrs = new Set();
    let p15Amt = 0, p15Count = 0; const p15Addrs = new Set();
    let p30Amt = 0, p30Count = 0; const p30Addrs = new Set();
    let redeemPrincipalAmt = 0, redeemPrincipalCount = 0; const redeemPrincipalAddrs = new Set();
    let rewardClaimAmt = 0, rewardClaimCount = 0; const rewardClaimAddrs = new Set();
    let redeemAmt = 0, redeemCount = 0; const redeemAddrs = new Set();

    allStakeRecords.forEach(r => {
        // 质押类（新单，按 stakeTime）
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
        if (['redeemed','settled','expired','restaked'].includes(r.status)) {
            const ts = Number(r.unstakeTime || r.redeemedAt || r.unlockTime || 0);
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

    // ============================================================
    // HTML / 文本输出（和之前一致）
    // ============================================================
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
    }).catch(err => { alert('❌ 复制失败：' + err.message); });
}

function openBscScanDownload() {
    const CONTRACT_ADDRESS = "0x220cc4a150df778599f39c3de3825ffb3170908b";
    const downloadUrl = `https://bscscan.com/exportData?type=address&a=${CONTRACT_ADDRESS}`;

    window.open(downloadUrl, '_blank');
            
    alert('✅ BscScan下载页面已打开！\n\n请完成以下步骤：\n1. 在页面底部完成验证码\n2. 文件下载到本地\n3. 使用"📊 导入Excel/CSV"功能导入文件');
            
    setTimeout(() => {
        const importLabels = document.querySelectorAll('.file-label');
        importLabels.forEach(label => {
            if (label.innerText.includes('导入Excel/CSV')) {
                label.style.backgroundColor = '#3b82f6';
                label.style.color = 'white';
                label.style.transition = 'all 0.3s';
                        
                setTimeout(() => {
                    label.style.backgroundColor = '#475569';
                    label.style.color = '#e2e8f0';
                 }, 3000);
            }
         });
    }, 500);
 }
