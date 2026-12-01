// ============ 公共渲染层：筛选 / 区间 / 图表联动 / 简报（展示端 / 管理端共用） ============

function clearFilters() {
    $('filterType').value = 'all';
    $('filterDate').value = '';
    $('searchAddress').value = '';
    applyFilters();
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

function setUnlockPct(elId, val, payable) {
    const el = $(elId);
    if (!el) return;
    if (payable <= 0) {
        el.innerText = '占DF --';
        el.style.color = '#8899bb';
        return;
    }
    const pct = val / payable * 100;
    el.innerText = '占DF ' + pct.toFixed(2) + '%';
    el.style.color = pct > 100 ? '#f87171' : '#fbbf24';
}

function sortLeaderboard(list) {
    return list
        .sort((a, b) => (b.active - a.active) || (b.cumulative - a.cumulative))
        .slice(0, 500);
}

function updateAllCharts() {
    updateTrendChart();
    updateUnlockChart();
    updateExpiryChart();
    updateAddressTrendChart();
    refreshCalendarWall();
}

function updateCashflowCardsForDate(targetDate) {
    const dailyMap = computeDailyMap();
    const d = dailyMap.get(targetDate) || { in:0, inCount:0, out:0, redeemCount:0, reward:0, rewardCount:0, reinvest:0, reinvestCount:0 };
    $('cfIn').innerText = d.in.toFixed(2);
    $('cfInSub').innerText = `质押 ${d.inCount} 笔`;
    $('cfOut').innerText = d.out.toFixed(2);
    $('cfOutSub').innerText = `赎回 ${d.redeemCount} 笔 · 领取 ${d.reward.toFixed(2)}（${d.rewardCount} 笔）`;
    $('cfNet').innerText = (d.in - d.out).toFixed(2);
    $('cfReinvest').innerText = d.reinvest.toFixed(2);
    $('cfReinvestSub').innerText = `复投 ${d.reinvestCount} 笔`;
}

function closeReportModal() {
    $('reportModal').style.display = 'none';
}

function downloadReportImage() {
    const target = $('reportContent');
    if (!target) return;
    const originalBg = target.style.backgroundColor;
    target.style.backgroundColor = '#0a0e1a';
    html2canvas(target, { scale: 2, backgroundColor: '#0a0e1a', useCORS: true })
        .then(canvas => {
            target.style.backgroundColor = originalBg;
            const a = document.createElement('a');
            a.href = canvas.toDataURL('image/png');
            const startStr = $('reportStartDate').value;
            const endStr = $('reportEndDate').value;
            const titleDate = startStr === endStr ? startStr : `${startStr}_${endStr}`;
            a.download = `ANG简报_${titleDate}.png`;
            a.click();
        })
        .catch(err => {
            target.style.backgroundColor = originalBg;
            alert('生成图片失败：' + err.message);
        });
}
