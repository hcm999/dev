// ============ 管理端专属面板：日历墙 / 到期 / 导出 ============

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

function exportExpiryTable() {
    if(!queryResults.length) { alert('没有数据可导出'); return; }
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
    a.download = `到期明细_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('📥 到期明细已导出', 'ok');
}

function exportCashflow() {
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
        }
        if (r.status === 2 || r.status === 3) {
            const ts = r.redeemedAt || r.unlockTime;
            if (ts > 0) {
                const d = ensureDay(getDateStr(ts));
                const pr = principalOf(r), pf = profitOf(r);
                d.out += pr + pf;
                d.redeemPrincipal += pr;
                d.reward += pf;
                d.outCount += 1;
            }
        }
        if (r.previousOrderId > 0 && r.stakeTime > 0) {
            const d = ensureDay(getDateStr(r.stakeTime));
            d.reinvest += principalOf(r);
            d.reinvestCount += 1;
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
    a.download = `cashflow_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('💰 每天进出已导出', 'ok');
}

function exportRedeem() {
    const list = allStakeRecords.filter(r => r.status === 2 || r.status === 3);
    if (!list.length) { alert('没有数据可导出'); return; }
    const headers = ['序号', '地址', '本金', '收益', '合计', '产品', '类型', '赎回时间'];
    const rows = list.map((r, i) => [
        i+1, r.address, principalOf(r).toFixed(2), profitOf(r).toFixed(2), totalOf(r).toFixed(2),
        r.productText, r.status === 3 ? '复投转出' : '正常赎回', formatTime(r.redeemedAt || r.unlockTime)
    ]);
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `redeem_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('💸 赎回记录已导出', 'ok');
}

function exportReinvest() {
    const list = allStakeRecords.filter(r => r.previousOrderId > 0);
    if (!list.length) { alert('没有数据可导出'); return; }
    const headers = ['序号', '地址', '本金', '收益', '合计', '产品', '原订单ID', '状态', '复投时间'];
    const rows = list.map((r, i) => [
        i+1, r.address, principalOf(r).toFixed(2), profitOf(r).toFixed(2), totalOf(r).toFixed(2),
        r.productText, r.previousOrderId || '', r.statusText, formatTime(r.stakeTime)
    ]);
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `reinvest_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('🔁 复投记录已导出', 'ok');
}

function renderExpired() {
    const tbody = document.getElementById('expiredTableBody');
    if (!tbody) return;
    const search = (document.getElementById('expiredSearch')?.value || '').toLowerCase().trim();
    const now = Math.floor(Date.now() / 1000);

    let list = queryResults.filter(r => r.status === 1 && r.unlockTime > 0 && r.unlockTime <= now);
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
    const list = queryResults.filter(r => r.status === 1 && r.unlockTime > 0 && r.unlockTime <= now);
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
    a.download = `expired_${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    addLog('⚠️ 到期未赎已导出', 'ok');
}
