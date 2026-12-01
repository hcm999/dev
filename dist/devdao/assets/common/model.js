// ============ 公共数据计算（共用） ============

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

    // 活跃口径：当前锁仓中的订单（queryResults）
    queryResults.forEach(r => {
        if (!r.address || r.status !== 1) return;
        const v = getOrCreate(r.address);
        const p = principalOf(r);
        v.active += p;
        if (r.product === 0) v.p15 += p;
        else v.p30 += p;
        if (r.unlockTime > 0 && (v.nextExpiry === 0 || r.unlockTime < v.nextExpiry)) v.nextExpiry = r.unlockTime;
    });

    // 累计口径：历史全部订单（allStakeRecords，含已赎回/已复投及复投新单）
    const histSource = (allStakeRecords && allStakeRecords.length) ? allStakeRecords : queryResults;
    histSource.forEach(r => {
        if (!r.address) return;
        const v = getOrCreate(r.address);
        const p = principalOf(r);
        v.cumulative += p;
        v.count += 1;
        if (r.previousOrderId > 0) v.reinvest += p;
    });

    const list = Array.from(addrMap.values());
    const totalActive = list.reduce((s, v) => s + v.active, 0);
    const totalCumulative = list.reduce((s, v) => s + v.cumulative, 0);
    return { list, totalActive, totalCumulative };
}

function computeDailyMap() {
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
                d.out += pr + pf; d.redeemPrincipal += pr; d.reward += pf; d.outCount += 1;
            }
        }
        if (r.previousOrderId > 0 && r.stakeTime > 0) {
            const d = ensureDay(getDateStr(r.stakeTime));
            d.reinvest += principalOf(r); d.reinvestCount += 1;
        }
    });
    return dailyMap;
}
