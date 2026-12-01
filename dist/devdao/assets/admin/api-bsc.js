// ============ 管理端链上接口：配置 / ABI / RPC / 合约查询 ============


// ================================================================
// 配置
// ================================================================
const CONFIG = {
    CONTRACT: "0x8aEDd13e3D4b3B03a6291C8E3Cbb2333fc54232c",
    DEV_TOKEN: "0x950Bb8Cb6CC140b76818FABE463289EA88888888",
    PAIR: "0xbe432d066ee1c664fc28ee7263a44edfbfb1e1ed",
    MAX_ADDRESSES: 50000,
    BATCH_SIZE: 200,
    MULTICALL_CHUNK: 20,
    SCAN_CONCURRENCY: 4,
    STORAGE_KEY: 'devStakeData_v23',
    
    API_BASE: '/api',
    PROJECT_ID: 'dev',
    ADMIN_TOKEN: 'dev-admin-2025-xK9mN2pQ7vL4bR8jH3fT6yW1sA5cD0eZ',
};

const DURATION_2  = 2  * 24 * 3600;
const DURATION_7  = 7  * 24 * 3600;
const DURATION_15 = 15 * 24 * 3600;
const DURATION_30 = 30 * 24 * 3600;

const BSC_NODES = [
    'https://bsc-rpc.publicnode.com',
    'https://bsc-dataseed.bnbchain.org',
    'https://bsc-dataseed1.defibit.io',
    'https://bsc-dataseed1.ninicoin.io',
    'https://bsc-dataseed1.binance.org',
    'https://rpc.ankr.com/bsc',
];

// ================================================================
// ABI
// ================================================================
const CONTRACT_ABI = [
    "function MIN_STAKE_UUSD() view returns (uint256)",
    "function MAX_STAKE_UUSD() view returns (uint256)",
    "function PRODUCT_15() view returns (uint256)",
    "function PRODUCT_30() view returns (uint256)",
    "function DURATION_15() view returns (uint256)",
    "function DURATION_30() view returns (uint256)",
    "function DAILY_RATE_15_BP() view returns (uint256)",
    "function DAILY_RATE_30_BP() view returns (uint256)",
    "function RATE_15_BP() view returns (uint256)",
    "function RATE_30_BP() view returns (uint256)",
    "function uusd() view returns (address)",
    "function dev() view returns (address)",
    "function router() view returns (address)",
    "function collectionWallet() view returns (address)",
    "function bottomCollectionWallet() view returns (address)",
    "function foundation() view returns (address)",
    "function serverSigner() view returns (address)",
    "function settlementReserve() view returns (address)",
    "function funder() view returns (address)",
    "function pendingFunder() view returns (address)",
    "function managementRenounced() view returns (bool)",
    "function uusdDecimals() view returns (uint8)",
    "function minStakeAmount() view returns (uint256)",
    "function maxStakeAmount() view returns (uint256)",
    "function nextOrderId() view returns (uint256)",
    "function getOrder(uint256) view returns (tuple(uint256 id, address user, uint256 principal, uint8 product, uint256 startTime, uint256 endTime, uint256 computility, uint256 profitBasis, uint256 collectionAmount, uint256 previousOrderId, uint256 nextOrderId, uint256 redeemedAt, bool settled, uint8 status))",
    "function userOrderIds(address, uint256) view returns (uint256)",
    "function computilityBalances(address) view returns (uint256)",
    "function computilityBalanceOf(address) view returns (uint256)",
];

const PAIR_ABI = [
    "function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
    "function token0() external view returns (address)",
    "function token1() external view returns (address)",
];

const UUSD_ABI = [
    "function balanceOf(address) view returns (uint256)",
    "function decimals() view returns (uint8)"
];

// ================================================================
// 解析订单
// ================================================================

async function batchGetOrders(orderIds, p = provider) {
    if (!orderIds.length) return [];
    const localContract = new ethers.Contract(CONFIG.CONTRACT, CONTRACT_ABI, p);

    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const results = await Promise.allSettled(
                orderIds.map(id =>
                    localContract.getOrder(id)
                        .then(raw => parseOrder(raw))
                        .catch(() => null)
                )
            );
            const orders = [];
            for (const r of results) {
                if (r.status === 'fulfilled' && r.value) orders.push(r.value);
            }
            return orders;
        } catch (e) {
            const msg = (e.message || '').toLowerCase();
            if (msg.includes('rate limit') || msg.includes('too many') || msg.includes('batch')) {
                const wait = 400 * (attempt + 1);
                addLog(`⏳ 节点限流，${wait}ms 后重试 (${attempt + 1}/3)...`, 'info');
                await sleep(wait);
                continue;
            }
            if (orderIds.length > 1) {
                const mid = Math.floor(orderIds.length / 2);
                const a = await batchGetOrders(orderIds.slice(0, mid), p);
                const b = await batchGetOrders(orderIds.slice(mid), p);
                return [...a, ...b];
            }
            return [];
        }
    }
    return [];
}

async function scanAllOrders(onProgress) {
    const nextId = Number(await stakingContract.nextOrderId());
    let startId = 1;
    try {
        const probe = await stakingContract.getOrder(0);
        const p = parseOrder(probe);
        if (p && p.id === 0 && p.user && p.user !== ethers.ZeroAddress) startId = 0;
    } catch {}
    const total = nextId - startId;
    if (total <= 0) return { records: [], byUser: new Map() };

    addLog(`🔍 全量扫描：orderId ${startId} ~ ${nextId - 1}，共 ${total} 单`, 'info');

    const CHUNK = CONFIG.MULTICALL_CHUNK;
    let pendingChunks = [];
    for (let s = startId; s < nextId; s += CHUNK) {
        const ids = [];
        for (let i = s; i < Math.min(s + CHUNK, nextId); i++) ids.push(i);
        pendingChunks.push(ids);
    }

    const pool = [];
    for (let i = 0; i < Math.min(3, BSC_NODES.length); i++) {
        try {
            const pr = new ethers.JsonRpcProvider(BSC_NODES[i], undefined, {
                batchMaxCount: 20,
                batchStallTime: 20
            });
            pool.push(pr);
        } catch {}
    }
    if (!pool.length) pool.push(provider);

    let allOrders = [];
    let done = 0;
    const CONCURRENCY = CONFIG.SCAN_CONCURRENCY || 4;
    let round = 1;

    while (pendingChunks.length > 0 && round <= 10) {
        if (round > 1) {
            addLog(`⚠️ 发现遗漏，开始第 ${round} 轮补单 (剩余 ${pendingChunks.length} 批)...`, 'info');
            await sleep(1000);
        }

        const failedChunks = [];
        let idx = 0;

        async function worker() {
            while (idx < pendingChunks.length) {
                const myIdx = idx++;
                const ids = pendingChunks[myIdx];
                const p = pool[myIdx % pool.length];
                try {
                    const orders = await batchGetOrders(ids, p);
                    if (orders.length !== ids.length) {
                        failedChunks.push(ids);
                    } else {
                        for (const o of orders) allOrders.push(o);
                    }
                } catch (e) {
                    failedChunks.push(ids);
                }
                done += ids.length;
                if (onProgress) onProgress(done, total);
            }
        }

        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pendingChunks.length) }, worker));
        pendingChunks = failedChunks;
        round++;
    }

    const seen = new Set();
    const finalOrders = [];
    for (const o of allOrders) {
        if (!seen.has(o.id)) {
            seen.add(o.id);
            finalOrders.push(o);
        }
    }
    finalOrders.sort((a, b) => a.id - b.id);

    const byUser = new Map();
    for (const o of finalOrders) {
        const k = (o.user || '').toLowerCase();
        if (!k) continue;
        if (!byUser.has(k)) byUser.set(k, []);
        byUser.get(k).push(o);
    }
    
    if (finalOrders.length === total) {
        addLog(`✅ 全量扫描完成：${finalOrders.length} 单，${byUser.size} 个地址 (数据已完全对齐)`, 'ok');
    } else {
        addLog(`⚠️ 扫描完成，但仍有缺失：${finalOrders.length}/${total} 单`, 'err');
    }
    
    if (finalOrders.length > 0) {
        lastScannedOrderId = Math.max(...finalOrders.map(o => o.id));
    }
    
    return { records: finalOrders, byUser };
}

async function init() {
    const envEl = document.getElementById('diagEnv');
    if (location.protocol === 'file:') {
        envEl.innerText = 'file:// （本地测试，云端/白名单会CORS）';
        envEl.className = 'diag-value warn';
    } else {
        envEl.innerText = location.protocol + '//' + location.host;
        envEl.className = 'diag-value ok';
    }

    let connected = false;
    for (const node of BSC_NODES) {
        try {
            provider = new ethers.JsonRpcProvider(node, undefined, {
                batchMaxCount: 20,
                batchStallTime: 20
            });
            await provider.getBlockNumber();
            stakingContract = new ethers.Contract(CONFIG.CONTRACT, CONTRACT_ABI, provider);
            addLog(`✅ 连接成功: ${node}`, 'ok');
            document.getElementById('diagNode').innerText = node;
            document.getElementById('diagNode').className = 'diag-value ok';
            connected = true;
            break;
        } catch(e) { console.log('节点失败:', node); }
    }
    if(!connected) { alert('无法连接BSC，请刷新重试'); addLog('❌ 无法连接任何BSC节点', 'err'); return; }

    document.getElementById('devContractAddress').innerText = CONFIG.CONTRACT;
    document.getElementById('diagContract').innerText = CONFIG.CONTRACT;
    document.getElementById('diagContract').className = 'diag-value ok';

    try {
        uusdAddress = await stakingContract.uusd();
        document.getElementById('diagUUSD').innerText = uusdAddress;
        document.getElementById('diagUUSD').className = 'diag-value ok';
        usdtContract = new ethers.Contract(uusdAddress, UUSD_ABI, provider);
        try { uusdDecimals = Number(await stakingContract.uusdDecimals()); } catch {}
    } catch(e) { document.getElementById('diagUUSD').innerText = '读取失败'; }

    try {
        devAddress = await stakingContract.dev();
        document.getElementById('diagDev').innerText = devAddress;
        document.getElementById('diagDev').className = 'diag-value ok';
    } catch(e) { document.getElementById('diagDev').innerText = '读取失败'; }

    try {
        pairAddress = CONFIG.PAIR;
        document.getElementById('diagPair').innerText = pairAddress;
        document.getElementById('diagPair').className = 'diag-value ok';
        pairContract = new ethers.Contract(pairAddress, PAIR_ABI, provider);
    } catch(e) { document.getElementById('diagPair').innerText = '读取失败'; }

    await fetchLPBalance();

    try {
        const nextId = await stakingContract.nextOrderId();
        stats.totalOrders = Number(nextId) - 1;
        document.getElementById('diagTotalOrders').innerText = stats.totalOrders;
        document.getElementById('diagTotalOrders').className = 'diag-value ok';
    } catch(e) {
        document.getElementById('diagTotalOrders').innerText = '读取失败';
    }

    document.getElementById('addressList').value = '';
    updateAddressCount();

loadDailyStart();
loadFromStorage();
refreshCalendarWall();

    try {
        const cursorRaw = localStorage.getItem('devUploadCursor_v1');
        if (cursorRaw) {
            const cursor = JSON.parse(cursorRaw);
            uploadedMaxId = Number(cursor.uploadedMaxId || 0);
            uploadedActiveIds = new Set(cursor.uploadedActiveIds || []);
        }
    } catch(e) {}

    applyFilters();
    updateStats();
    updateLeaderboard();

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
    
    document.getElementById('filterDate').value = todayStr;
    if (document.getElementById('cashflowDate')) document.getElementById('cashflowDate').value = todayStr;
    if (document.getElementById('redeemDate')) document.getElementById('redeemDate').value = todayStr;
    if (document.getElementById('reinvestDate')) document.getElementById('reinvestDate').value = todayStr;

    applyFilters(); 
    renderCashflow();
    renderRedeem();
    renderReinvest();
    renderExpired();

    loadWhitelist();
}

async function fetchLPBalance() {
    if(!pairContract || !usdtContract) return 0;
    try {
        const reserves = await pairContract.getReserves();
        const token0 = await pairContract.token0();
        let uusdReserve;
        if(token0.toLowerCase() === uusdAddress.toLowerCase()) uusdReserve = reserves[0];
        else uusdReserve = reserves[1];
        let dec = uusdDecimals || 18;
        const balance = parseFloat(ethers.formatUnits(uusdReserve, dec));
        stats.lpBalance = balance;
        document.getElementById('diagLPBalance').innerText = balance.toFixed(2);
        document.getElementById('diagLPBalance').className = 'diag-value ok';
        document.getElementById('lpBalance').innerText = balance.toFixed(2);
        return balance;
    } catch(e) {
        document.getElementById('diagLPBalance').innerText = '读取失败';
        document.getElementById('diagLPBalance').className = 'diag-value err';
        return 0;
    }
}

async function queryAddress(address, now, cachedByUser = null) {
    const addressLower = address.toLowerCase();
    const result = { address: addressLower, success: false, orders: [], count: 0 };
    try {
        let orders = [];
        if (cachedByUser && cachedByUser.has(addressLower)) {
            orders = cachedByUser.get(addressLower);
        } else {
            const ids = [];
            let i = 0;
            while (i < 500) {
                try {
                    const id = await stakingContract.userOrderIds(addressLower, i);
                    if (id === 0n || id === undefined) break;
                    ids.push(Number(id));
                    i++;
                } catch { break; }
            }
            if (ids.length > 0) {
                orders = await batchGetOrders(ids);
            }
        }
        result.count = orders.length;
        for (const o of orders) result.orders.push(orderToRecord(o));
        result.success = true;
    } catch (e) {
        result.error = e.message;
        failedAddresses.push(address);
        addLog(`❌ 查询 ${shorten(address)} 失败: ${e.message}`, 'err');
    }
    return result;
}

async function fullQuery() {
    if(isQuerying || !stakingContract) return;
    const text = document.getElementById('addressList').value;
    const { addresses, raw, removed } = dedupeAddresses(text);
    const hasAddresses = addresses.length > 0;

    if (!hasAddresses && !confirm('未填写地址，将执行「全量链上扫描」（拉取所有订单）。\n订单量较大时耗时较长，是否继续？')) return;
    if (removed > 0) addLog(`⚠️ 检测到 ${removed} 个重复地址，已自动去重`, 'info');

    isQuerying = true;
    failedAddresses = [];
    queryResults = [];
    allStakeRecords = [];

    document.getElementById('progressContainer').style.display = 'block';
    document.getElementById('diagAddressCount').innerText = hasAddresses ? addresses.length : '全量';
    addLog(hasAddresses ? `🔄 开始查询 ${addresses.length} 个地址...` : '🔄 开始全量链上扫描...', 'info');

    const now = Math.floor(Date.now() / 1000);
    let cachedByUser = null;

    if (!hasAddresses) {
        const { records, byUser } = await scanAllOrders((done, total) => {
            const progress = Math.min(100, Math.round(done / total * 100));
            document.getElementById('progressFill').style.width = progress + '%';
            document.getElementById('progressText').innerHTML = `全量扫描 ${done}/${total} 单`;
        });
        cachedByUser = byUser;

        const qSeen = new Set(), aSeen = new Set();
        for (const o of records) {
            const rec = orderToRecord(o);
            const key = rec.address + '_' + rec.orderId;
            if (rec.isActive && rec.unlockTime > 0 && !qSeen.has(key)) {
                qSeen.add(key);
                queryResults.push(rec);
            }
            if (!aSeen.has(key)) {
                aSeen.add(key);
                allStakeRecords.push(rec);
            }
        }
    } else {
        if (addresses.length >= 50) {
            addLog(`💡 地址数 ${addresses.length} ≥ 50，先做全量扫描建缓存...`, 'info');
            try {
                const { byUser } = await scanAllOrders((done, total) => {
                    document.getElementById('progressText').innerHTML = `建缓存 ${done}/${total} 单`;
                });
                cachedByUser = byUser;
            } catch (e) { addLog('⚠️ 全量扫描失败，回退逐地址查', 'err'); }
        }

        let processed = 0, totalActive = 0;
        const qSeen = new Set(), aSeen = new Set();

        for (let i = 0; i < addresses.length; i += CONFIG.BATCH_SIZE) {
            const batch = addresses.slice(i, Math.min(i + CONFIG.BATCH_SIZE, addresses.length));
            const promises = batch.map(addr => queryAddress(addr, now, cachedByUser));
            const results = await Promise.all(promises);

            results.forEach(r => {
                if (r.success) {
                    r.orders.forEach(o => {
                        const key = (o.address || '').toLowerCase() + '_' + o.orderId;
                        if (o.isActive && o.unlockTime > 0 && !qSeen.has(key)) {
                            qSeen.add(key);
                            queryResults.push(o);
                            totalActive++;
                        }
                        if (!aSeen.has(key)) {
                            aSeen.add(key);
                            allStakeRecords.push(o);
                        }
                    });
                }
            });

            processed += batch.length;
            const progress = Math.min(100, Math.round(processed / addresses.length * 100));
            document.getElementById('progressFill').style.width = progress + '%';
            document.getElementById('progressText').innerHTML = `查询中 ${processed}/${addresses.length}，找到 ${totalActive} 条活跃`;
            if (i + CONFIG.BATCH_SIZE < addresses.length) await sleep(50);
        }
    }

    calcStatsFromRecords();
    document.getElementById('diagRecordCount').innerText = queryResults.length;
    addLog(`✅ 查询完成！活跃 ${queryResults.length} 条 / 历史 ${allStakeRecords.length} 条`, 'ok');

    document.getElementById('progressFill').style.width = '100%';
    document.getElementById('progressText').innerHTML = `✅ 完成！活跃 ${queryResults.length} 条`;
    document.getElementById('progressText').style.color = '#22c55e';

    await fetchLPBalance();
    updateStats();
    saveToStorage();
    applyFilters();
    updateDailyStats();
    updateAllCharts();
    updateLeaderboard();
    renderCashflow();
    renderRedeem();
    renderReinvest();
    renderExpired();

    setTimeout(() => {
        document.getElementById('progressContainer').style.display = 'none';
        document.getElementById('progressText').style.color = '#3b82f6';
        isQuerying = false;
    }, 2000);
}

async function incrementalQuery() {
    if(isQuerying || !stakingContract) return;
    
    if (!lastScannedOrderId || lastScannedOrderId === 0) {
        alert('⚠️ 请先执行一次「全量查询」以建立基准，或者当前未加载任何数据。');
        return;
    }

    isQuerying = true;
    document.getElementById('progressContainer').style.display = 'block';
    addLog(`🔄 开始极速增量更新 (到期 + 溯源复投 + 拉取新单)...`, 'info');

    try {
        const now = Math.floor(Date.now() / 1000);

        // 1. 建立需要复查的订单 ID 集合（使用 Set 自动去重）
        const idsToUpdateSet = new Set();

        // 🎯 核心：只要到期了，不管它是活跃(1)还是刚赎回(2)，全部拉出来复查
        queryResults.forEach(r => {
            if (r.unlockTime <= now) {
                idsToUpdateSet.add(r.orderId);
            }
        });

        // 2. 获取链上最新订单总数并找出新增订单
        const nextId = Number(await stakingContract.nextOrderId());
        const startId = lastScannedOrderId + 1;
        const newTotal = nextId - startId;

        if (idsToUpdateSet.size === 0 && newTotal <= 0) {
            addLog('✅ 没有需要核对状态的旧单，也没有新单，无需更新。', 'ok');
            alert('✅ 当前已是最新，没有新订单或需核对的旧订单。');
            isQuerying = false;
            document.getElementById('progressContainer').style.display = 'none';
            return;
        }

        // 收集本次需要更新的所有 ID
        const idsToUpdate = Array.from(idsToUpdateSet);
        if (newTotal > 0) {
            addLog(`🔍 发现新订单 ${newTotal} 单 (#${startId} ~ #${nextId - 1})`, 'info');
            for (let i = startId; i < nextId; i++) idsToUpdate.push(i);
        }
        
        if (idsToUpdateSet.size > 0) {
            addLog(`🔍 准备核对 ${idsToUpdateSet.size} 个到期旧单状态...`, 'info');
        }

        document.getElementById('progressText').innerHTML = `正在同步 ${idsToUpdate.length} 个订单状态...`;

        // 3. 从链上拉取这些订单的最新状态
        const updatedOrders = await batchGetOrders(idsToUpdate);
        
        // ================================================================
        // 🎯 核心新增：精准溯源 —— 如果发现是复投，把它的源头旧单也强制拉取一遍
        // ================================================================
        const reinvestSourceIds = [];
        updatedOrders.forEach(o => {
            // 如果新单有 previousOrderId，且这个旧单不在刚才的更新列表里
            if (o.previousOrderId > 0 && !idsToUpdateSet.has(o.previousOrderId)) {
                reinvestSourceIds.push(o.previousOrderId);
                idsToUpdateSet.add(o.previousOrderId); // 加进去防止重复
            }
        });

        let finalUpdatedOrders = [...updatedOrders];
        if (reinvestSourceIds.length > 0) {
            addLog(`🔍 发现 ${reinvestSourceIds.length} 笔复投来源旧单，强制拉取最新状态...`, 'info');
            document.getElementById('progressText').innerHTML = `溯源复投旧单...`;
            const sourceOrders = await batchGetOrders(reinvestSourceIds);
            finalUpdatedOrders.push(...sourceOrders);
        }
        // ================================================================

        // 4. 更新本地数据 Map
        const updateMap = new Map();
        finalUpdatedOrders.forEach(o => updateMap.set(o.id, o));

        let newActiveCount = 0;
        const newQueryResults = [];
        
        // 更新活跃列表
        for (const r of queryResults) {
            const latest = updateMap.get(r.orderId);
            if (latest) {
                if (latest.status === 1) {
                    newQueryResults.push(orderToRecord(latest));
                }
                // 如果状态变成 2(已赎回) 或 3(已复投)，就不会 push 进新列表，自动被剔除
            } else {
                newQueryResults.push(r);
            }
        }

        if (newTotal > 0) {
            for (let i = startId; i < nextId; i++) {
                const latest = updateMap.get(i);
                if (latest && latest.status === 1) {
                    newQueryResults.push(orderToRecord(latest));
                    newActiveCount++;
                }
            }
        }
        queryResults = newQueryResults;

        // 更新历史全量列表
        const newAllStakeRecords = [];
        const aSeen = new Set();
        for (const r of allStakeRecords) {
            const latest = updateMap.get(r.orderId);
            if (latest) {
                newAllStakeRecords.push(orderToRecord(latest));
                aSeen.add(latest.id);
            } else {
                newAllStakeRecords.push(r);
                aSeen.add(r.orderId);
            }
        }
        if (newTotal > 0) {
            for (let i = startId; i < nextId; i++) {
                const latest = updateMap.get(i);
                if (latest && !aSeen.has(i)) {
                    newAllStakeRecords.push(orderToRecord(latest));
                }
            }
        }
        allStakeRecords = newAllStakeRecords;

        if (newTotal > 0) {
            lastScannedOrderId = nextId - 1;
        }

        // 5. 刷新界面统计和图表
        calcStatsFromRecords();
        document.getElementById('diagRecordCount').innerText = queryResults.length;
        updateStats();
        saveToStorage();
        applyFilters();
        updateDailyStats();
        updateAllCharts();
        updateLeaderboard();
        renderCashflow();
        renderRedeem();
        renderReinvest();
        renderExpired();
        await fetchLPBalance();

        addLog(`✅ 增量完成：核对并更新了 ${finalUpdatedOrders.length} 个订单状态，新增活跃 ${newActiveCount} 单`, 'ok');
        document.getElementById('progressText').innerHTML = `✅ 更新完成！活跃 ${queryResults.length} 单`;
        document.getElementById('progressText').style.color = '#22c55e';

    } catch(e) {
        addLog(`❌ 增量失败: ${e.message}`, 'err');
    } finally {
        setTimeout(() => {
            document.getElementById('progressContainer').style.display = 'none';
            document.getElementById('progressText').style.color = '#3b82f6';
            isQuerying = false;
        }, 2000);
    }
}

async function getLatestBlockNumber() {
  try {
    if (provider) {
        return await provider.getBlockNumber();
    }
    const p = new ethers.JsonRpcProvider('https://bsc-rpc.publicnode.com');
    return await p.getBlockNumber();
  } catch (e) {
    console.warn('获取最新区块号失败，使用默认兜底值:', e);
    return 0; 
  }
}

async function refreshLPPool() {
    addLog('🔄 正在刷新LP池余额...', 'info');
    await fetchLPBalance();
    updateStats();
    addLog('💰 LP池余额已刷新: ' + stats.lpBalance.toFixed(2) + ' UUSD', 'ok');
    alert('✅ LP池余额已刷新: ' + stats.lpBalance.toFixed(2) + ' UUSD');
}
