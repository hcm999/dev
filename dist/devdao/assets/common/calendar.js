// ============ 公共日历墙（展示端 / 管理端共用） ============

function calendarDateOffset(ds, days) {
    const [y, m, d] = ds.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + days));
    return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function calendarMonthFirst(ds) { return `${ds.slice(0, 7)}-01`; }

function calendarMonthEnd(monthFirst) {
    const [y, m] = monthFirst.split('-').map(Number);
    const date = new Date(Date.UTC(y, m, 0));
    return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function calendarShiftMonth(monthFirst, offset) {
    const [y, m] = monthFirst.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1 + offset, 1));
    return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-01`;
}

function calendarEmptyMetric() { return { principal:0, profit:0, count:0 }; }

function calendarEmptyDay() {
    return {
        stake:[calendarEmptyMetric(), calendarEmptyMetric()],
        redeem:[calendarEmptyMetric(), calendarEmptyMetric()],
        expected:[calendarEmptyMetric(), calendarEmptyMetric()]
    };
}

function calendarAddMetric(metric, record, includeProfit = true) {
    metric.principal += Number(principalOf(record)) || 0;
    if (includeProfit) metric.profit += Number(profitOf(record)) || 0;
    metric.count += 1;
}

function calendarSummarize(buckets) {
    return buckets.reduce((sum, metric) => {
        sum.principal += metric.principal;
        sum.profit += metric.profit;
        sum.count += metric.count;
        return sum;
    }, { principal:0, profit:0, total:0, count:0 });
}

function calendarWithTotal(summary) {
    summary.total = summary.principal + summary.profit;
    return summary;
}

function calendarFormatAmount(value) {
    return (Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits:2, maximumFractionDigits:2 });
}

function calendarCompactAmount(value) {
    const abs = Math.abs(value);
    if (abs < 0.005) return '';
    const sign = value > 0 ? '+' : '-';
    let text;
    if (abs >= 100000000) text = (abs / 100000000).toFixed(2).replace(/\.?0+$/, '') + '亿';
    else if (abs >= 10000) text = (abs / 10000).toFixed(abs >= 100000 ? 1 : 2).replace(/\.?0+$/, '') + '万';
    else if (abs >= 1000) text = (abs / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    else text = abs >= 100 ? abs.toFixed(0) : abs.toFixed(2).replace(/\.?0+$/, '');
    return sign + text;
}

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
        if ((record.status === 2 || record.status === 3) && (record.redeemedAt || record.unlockTime) > 0) {
            const ds = getDateStr(record.redeemedAt || record.unlockTime);
            if (ds <= calendarToday && ds < earliestDs) earliestDs = ds;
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
        if ((record.status === 2 || record.status === 3) && (record.redeemedAt || record.unlockTime) > 0) {
            const ds = getDateStr(record.redeemedAt || record.unlockTime);
            if (ds >= calendarRangeStart && ds <= calendarToday) {
                calendarAddMetric(getDay(ds).redeem[product], record);
            }
        }
        if (record.status === 1 && record.unlockTime > 0) {
            const ds = getDateStr(record.unlockTime);
            if (ds >= calendarToday && ds <= calendarRangeEnd) {
                calendarAddMetric(getDay(ds).expected[product], record);
            }
        }
    });
    renderCalendarWall();
}

function renderCalendarWall() {
    const grid = document.getElementById('calendarGrid');
    if (!grid) return;
    if (!calendarToday) calendarToday = getDateStr(Math.floor(Date.now() / 1000));
    if (!calendarCursor) calendarCursor = calendarMonthFirst(calendarToday);
    if (!calendarSelectedDate) calendarSelectedDate = calendarToday;

    const [year, month] = calendarCursor.split('-').map(Number);
    document.getElementById('calendarMonthLabel').textContent = `${year} 年 ${pad2(month)} 月`;
    const firstDate = new Date(Date.UTC(year, month - 1, 1));
    const leadingDays = firstDate.getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const emptyDay = calendarEmptyDay();
    let html = '';

    for (let i = 0; i < leadingDays; i++) html += '<div class="calendar-day is-empty"></div>';
    for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber++) {
        const ds = `${year}-${pad2(month)}-${pad2(dayNumber)}`;
        const day = calendarWallData.get(ds) || emptyDay;
        const stake = calendarWithTotal(calendarSummarize(day.stake));
        const redeem = calendarWithTotal(calendarSummarize(day.redeem));
        const expected = calendarWithTotal(calendarSummarize(day.expected));
        const outTotal = redeem.total + expected.total;
        const inRange = ds >= calendarRangeStart && ds <= calendarRangeEnd;
        const classes = ['calendar-day'];
        if (ds > calendarToday) classes.push('is-expected');
        if (ds === calendarToday) classes.push('is-today');
        if (ds === calendarSelectedDate) classes.push('is-selected');
        if (!inRange) classes.push('is-outside-range');
        const title = `质押 ${calendarFormatAmount(stake.total)} UUSD\n赎回 ${calendarFormatAmount(redeem.total)} UUSD\n预计赎回 ${calendarFormatAmount(expected.total)} UUSD`;
        html += `<button type="button" class="${classes.join(' ')}" title="${title}" onclick="selectCalendarDate('${ds}')" ${inRange ? '' : 'disabled'}>
            <span class="calendar-day-number">${dayNumber}</span>
            <span class="calendar-day-amount calendar-stake-text">${calendarCompactAmount(stake.total)}</span>
            <span class="calendar-day-amount calendar-redeem-text">${calendarCompactAmount(-outTotal)}</span>
        </button>`;
    }
    const trailingDays = (7 - (leadingDays + daysInMonth) % 7) % 7;
    for (let i = 0; i < trailingDays; i++) html += '<div class="calendar-day is-empty"></div>';
    grid.innerHTML = html;

    const previousMonth = calendarShiftMonth(calendarCursor, -1);
    const nextMonth = calendarShiftMonth(calendarCursor, 1);
    document.getElementById('calendarPrevMonth').disabled = calendarMonthEnd(previousMonth) < calendarRangeStart;
    document.getElementById('calendarNextMonth').disabled = nextMonth > calendarRangeEnd;
    renderCalendarDetail();
}

function calendarProductDetail(label, metric, includeProfit) {
    const total = metric.principal + metric.profit;
    return `<div class="calendar-product-block">
        <div class="calendar-product-title"><span>${label}</span><span>${metric.count} 笔</span></div>
        <div class="calendar-detail-row"><span>本金</span><strong>${calendarFormatAmount(metric.principal)} UUSD</strong></div>
        ${includeProfit ? `<div class="calendar-detail-row"><span>收益</span><strong>${calendarFormatAmount(metric.profit)} UUSD</strong></div>
        <div class="calendar-detail-row total"><span>合计</span><strong>${calendarFormatAmount(total)} UUSD</strong></div>` : ''}
    </div>`;
}

function calendarStakeDetail(buckets) {
    const summary = calendarWithTotal(calendarSummarize(buckets));
    return `<section class="calendar-detail-section">
        <div class="calendar-detail-heading calendar-stake-text"><span>质押</span><strong>+${calendarFormatAmount(summary.total)} UUSD</strong><small>${summary.count} 笔</small></div>
        ${calendarProductDetail('15天产品', buckets[0], false)}
        ${calendarProductDetail('30天产品', buckets[1], false)}
        <div class="calendar-detail-row total"><span>质押本金合计</span><strong>${calendarFormatAmount(summary.principal)} UUSD</strong></div>
    </section>`;
}

function calendarRedeemDetail(title, buckets, expected = false) {
    const summary = calendarWithTotal(calendarSummarize(buckets));
    return `<section class="calendar-detail-section">
        <div class="calendar-detail-heading ${expected ? 'calendar-expected-text' : 'calendar-redeem-text'}"><span>${title}</span><strong>-${calendarFormatAmount(summary.total)} UUSD</strong><small>${summary.count} 笔</small></div>
        ${calendarProductDetail('15天产品', buckets[0], true)}
        ${calendarProductDetail('30天产品', buckets[1], true)}
        <div class="calendar-detail-row"><span>全部本金</span><strong>${calendarFormatAmount(summary.principal)} UUSD</strong></div>
        <div class="calendar-detail-row"><span>全部收益</span><strong>${calendarFormatAmount(summary.profit)} UUSD</strong></div>
        <div class="calendar-detail-row total"><span>赎回本息合计</span><strong>${calendarFormatAmount(summary.total)} UUSD</strong></div>
    </section>`;
}

function renderCalendarDetail() {
    const dateEl = document.getElementById('calendarDetailDate');
    const contentEl = document.getElementById('calendarDetailContent');
    if (!dateEl || !contentEl) return;
    dateEl.textContent = calendarSelectedDate || calendarToday;
    const day = calendarWallData.get(calendarSelectedDate);
    if (!day) {
        contentEl.innerHTML = '<div class="calendar-detail-empty">当天暂无质押、赎回或预计赎回记录</div>';
        return;
    }
    const stake = calendarSummarize(day.stake);
    const redeem = calendarSummarize(day.redeem);
    const expected = calendarSummarize(day.expected);
    let html = '';
    if (stake.count) html += calendarStakeDetail(day.stake);
    if (redeem.count) html += calendarRedeemDetail('赎回', day.redeem);
    if (expected.count) html += calendarRedeemDetail('预计赎回', day.expected, true);
    contentEl.innerHTML = html || '<div class="calendar-detail-empty">当天暂无质押、赎回或预计赎回记录</div>';
}

function selectCalendarDate(ds) {
    if (ds < calendarRangeStart || ds > calendarRangeEnd) return;
    calendarSelectedDate = ds;
    calendarCursor = calendarMonthFirst(ds);
    renderCalendarWall();
}

function changeCalendarMonth(offset) {
    const target = calendarShiftMonth(calendarCursor, offset);
    if (target > calendarRangeEnd || calendarMonthEnd(target) < calendarRangeStart) return;
    calendarCursor = target;
    const selectedDay = calendarSelectedDate ? Number(calendarSelectedDate.slice(8, 10)) : 1;
    const daysInTarget = Number(calendarMonthEnd(target).slice(8, 10));
    let nextSelected = `${target.slice(0, 7)}-${pad2(Math.min(selectedDay, daysInTarget))}`;
    if (nextSelected < calendarRangeStart) nextSelected = calendarRangeStart;
    if (nextSelected > calendarRangeEnd) nextSelected = calendarRangeEnd;
    calendarSelectedDate = nextSelected;
    renderCalendarWall();
}
