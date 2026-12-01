// ============ 公共复投识别 / 收益领取（展示端 / 管理端共用） ============

// 复投新单识别：ANG 无 previousOrderId，用旧单 restaked + 时间窗口 + 金额容差匹配
// 返回 { reinvestSet: Set<newOrderId>, matchedOldByNew: Map<newOrderId, oldOrder> }
const REINVEST_WINDOW = 7 * 86400;        // restake 时间窗口（旧单 unstakeTime → 新单 stakeTime 允许的最大间隔）
const REINVEST_AMOUNT_TOLERANCE = 0.05;   // 金额容差 5%

// 全局缓存：calcStatsFromRecords 后自动重建，其他模块调用 getReinvestSet() 读取
let _reinvestSet = null;
let _reinvestMatch = null;

// ===== 复投领取相关辅助 =====
let _restakedToNewMap = null;
let _recordByIdMap = null;

function buildReinvestNewOrderSet(allRecords) {
    const restakedByAddr = new Map();
    allRecords.forEach(r => {
        if (r.status !== 'restaked') return;
        const ts = Number(r.unstakeTime || r.unlockTime || 0);
        if (ts <= 0) return;
        const k = (r.address || '').toLowerCase();
        if (!restakedByAddr.has(k)) restakedByAddr.set(k, []);
        restakedByAddr.get(k).push({
            orderId: r.orderId,
            amount: Number(r.amount || 0),
            amountWithProfit: Number(r.amountWithProfit || (r.amount || 0) + (r.profit || 0)),
            unstakeTime: ts,
            used: false,
            product: r.product,          // ← 新增：原订单周期 0=15天 / 1=30天
            productText: r.productText,  // ← 新增：原订单周期文本
        });
    });
    restakedByAddr.forEach(list => list.sort((a, b) => a.unstakeTime - b.unstakeTime));

    const newOrders = allRecords
        .filter(r => Number(r.stakeTime || 0) > 0)
        .sort((a, b) => Number(a.stakeTime || 0) - Number(b.stakeTime || 0));

    const reinvestSet = new Set();
    const matchedOldByNew = new Map();

    for (const no of newOrders) {
        const k = (no.address || '').toLowerCase();
        const candidates = restakedByAddr.get(k) || [];
        const ts = Number(no.stakeTime || 0);
        const amt = Number(no.amount || 0);
        let best = null, bestDiff = Infinity;
        for (const old of candidates) {
            if (old.used) continue;
            if (old.unstakeTime > ts) continue;
            if (ts - old.unstakeTime > REINVEST_WINDOW) continue;
            const d1 = old.amount > 0 ? Math.abs(amt - old.amount) / old.amount : Infinity;
            const d2 = old.amountWithProfit > 0 ? Math.abs(amt - old.amountWithProfit) / old.amountWithProfit : Infinity;
            const diff = Math.min(d1, d2);
            if (diff <= REINVEST_AMOUNT_TOLERANCE && diff < bestDiff) {
                bestDiff = diff;
                best = old;
            }
        }
        if (best) {
            best.used = true;
            reinvestSet.add(no.orderId);
            matchedOldByNew.set(no.orderId, best);
        }
    }
    for (const no of newOrders) {
        if (reinvestSet.has(no.orderId)) continue;
        const k = (no.address || '').toLowerCase();
        const candidates = restakedByAddr.get(k) || [];
        const ts = Number(no.stakeTime || 0);
        for (const old of candidates) {
            if (old.used) continue;
            if (old.unstakeTime > ts) continue;
            if (ts - old.unstakeTime > REINVEST_WINDOW) continue;
            old.used = true;
            reinvestSet.add(no.orderId);
            matchedOldByNew.set(no.orderId, old);
            break;
        }
    }
    return { reinvestSet, matchedOldByNew };
}

function buildReinvestAddressOrderSet(records) {
    const byAddr = new Map();
    (records || []).forEach(r => {
        const k = (r.address || '').toLowerCase();
        if (!k) return;
        if (!byAddr.has(k)) byAddr.set(k, []);
        byAddr.get(k).push(r);
    });
    const keys = new Set();
    byAddr.forEach((list, addr) => {
        buildReinvestNewOrderSet(list).reinvestSet.forEach(id => keys.add(addr + '|' + id));
    });
    return keys;
}

function rebuildReinvestSet() {
    const r = buildReinvestNewOrderSet(allStakeRecords);
    _reinvestSet = r.reinvestSet;
    _reinvestMatch = r.matchedOldByNew;
    _restakedToNewMap = null;
    _recordByIdMap = null;
    return _reinvestSet;
}

function getReinvestSet() {
    if (_reinvestSet === null) rebuildReinvestSet();
    return _reinvestSet;
}

function getReinvestMatch() {
    if (_reinvestMatch === null) rebuildReinvestSet();
    return _reinvestMatch;
}

function getRestakedToNewMap() {
    if (_restakedToNewMap) return _restakedToNewMap;
    const m = new Map();
    for (const [newId, old] of getReinvestMatch()) m.set(old.orderId, newId);
    _restakedToNewMap = m;
    return m;
}

function getRecordByIdMap() {
    if (_recordByIdMap) return _recordByIdMap;
    const m = new Map();
    allStakeRecords.forEach(r => m.set(r.orderId, r));
    _recordByIdMap = m;
    return m;
}

function getProfitClaimTs(r) {
    if (!r || r.status !== 'restaked') return null;
    const newId = getRestakedToNewMap().get(r.orderId);
    if (!newId) return null;
    const newOrder = getRecordByIdMap().get(newId);
    return (newOrder && newOrder.stakeTime > 0) ? newOrder.stakeTime : null;
}
