// ============ 管理端云端接口：数据同步 / 白名单后台 ============

async function loadCloudData() {
    const btn = document.getElementById('refreshBtn');
    if (btn) { btn.disabled = true; btn.innerText = '加载中...'; }
    try {
        addLog('☁️ 正在从云端加载...', 'info');
        const url = `${CONFIG.API_BASE}/?projectId=${CONFIG.PROJECT_ID}`;
        const response = await fetch(url, { headers: { 'X-Admin-Token': CONFIG.ADMIN_TOKEN } });
        const result = await response.json();
        if (!result.success || !result.data) {
            alert('ℹ️ 云端暂无数据'); addLog('☁️ 云端暂无数据', 'info'); return;
        }
        const cloudData = result.data;
        const records = cloudData.records || [];
        const allRecords = cloudData.allRecords || [];
        if (records.length === 0 && allRecords.length === 0) {
            alert('ℹ️ 云端暂无数据'); addLog('☁️ 云端暂无数据', 'info'); return;
        }
        const lastUpdate = cloudData.lastUpdate ? new Date(cloudData.lastUpdate).toLocaleString('zh-CN') : '未知';
        if (!confirm(`云端数据\n活跃记录: ${records.length} 条\n历史记录: ${allRecords.length} 条\n更新时间: ${lastUpdate}\n\n是否加载？`)) return;

        const fixRec = r => {
            r.address = (r.address || '').toLowerCase();
            if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
            return r;
        };
        queryResults = records.map(fixRec);
        allStakeRecords = allRecords.map(fixRec);

        if (allStakeRecords.length > 0) {
            const maxId = Math.max(...allStakeRecords.map(r => r.orderId || 0));
            if (maxId > uploadedMaxId) uploadedMaxId = maxId;
        }
        uploadedActiveIds = new Set(queryResults.filter(r => r.status === 1).map(r => r.orderId));
        localStorage.setItem('devUploadCursor_v1', JSON.stringify({
            uploadedMaxId,
            uploadedActiveIds: Array.from(uploadedActiveIds)
        }));

        if (allStakeRecords.length > 0) {
            const maxId = Math.max(...allStakeRecords.map(r => r.orderId || 0));
            if (maxId > 0) {
                lastScannedOrderId = maxId;
                addLog(`📌 已同步基准订单号至 #${lastScannedOrderId}`, 'info');
            }
        }
        calcStatsFromRecords();
        applyFilters(); updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard(); saveToStorage();
        renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
        addLog(`✅ 云端数据已加载：活跃 ${queryResults.length} 条 / 历史 ${allStakeRecords.length} 条`, 'ok');
        alert(`✅ 云端数据已加载！\n活跃记录: ${queryResults.length} 条\n历史记录: ${allStakeRecords.length} 条`);
    } catch (error) {
        console.error('加载云端数据失败:', error);
        addLog('❌ 加载失败: ' + error.message, 'err');
        alert('❌ 加载失败: ' + error.message + '\n（本地 file:// 打开时会 CORS，部署到服务器后正常）');
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = '☁️ 加载'; }
    }
}

async function uploadToCloud() {
    if (allStakeRecords.length === 0 && queryResults.length === 0) {
        alert('没有数据可上传'); return;
    }
    const btn = document.getElementById('uploadBtn');
    if (btn) { btn.disabled = true; btn.innerText = '上传中...'; }

    try {
        const mapRec = r => ({
            address: r.address, amount: r.amount, profit: r.profit,
            amountWithProfit: r.amountWithProfit, stakeTime: r.stakeTime,
            unlockTime: r.unlockTime, product: r.product, productText: r.productText,
            orderId: r.orderId, status: r.status, isRedeemed: r.isRedeemed,
            isActive: r.isActive, previousOrderId: r.previousOrderId,
            reinvestedToOrderId: r.reinvestedToOrderId, redeemedAt: r.redeemedAt,
        });

        const newActive = queryResults.filter(r => (r.orderId || 0) > uploadedMaxId);
        const newAll = allStakeRecords.filter(r => (r.orderId || 0) > uploadedMaxId);

        const changed = [];
        const nowActiveIds = new Set();
        for (const r of allStakeRecords) {
            if (r.status === 1) nowActiveIds.add(r.orderId);
            // 🎯 修复：只要订单已经不是活跃状态，且不是刚刚新增的单，就作为状态变更传给云端
            if (r.status !== 1 && (r.orderId || 0) <= uploadedMaxId) {
                changed.push(r);
            }
        }
        
        if (uploadedMaxId === 0) {
            newActive.length = 0; newActive.push(...queryResults);
            newAll.length = 0; newAll.push(...allStakeRecords);
        }

        if (newActive.length === 0 && newAll.length === 0 && changed.length === 0) {
            addLog('✅ 没有新订单或状态变化，无需上传', 'ok');
            alert('✅ 当前云端已是最新，无需上传。');
            return;
        }

        const text = document.getElementById('addressList').value;
        const addresses = text.split('\n').map(l => l.trim()).filter(l => l.startsWith('0x') && l.length === 42);

        const payload = {
            action: 'incremental',
            projectId: CONFIG.PROJECT_ID,
            newActive: newActive.map(mapRec),
            // 👇 直接覆盖，把状态有变动的旧单混进 newAll 逼云端更新
            newAll: [...newAll.map(mapRec), ...changed.map(mapRec)], 
            changed: changed.map(mapRec),
            stats,
            dailyStartHour,   // ← 新增
            addresses,
            lastUploadedOrderId: Math.max(
                uploadedMaxId,
                ...newAll.map(r => r.orderId || 0),
                ...changed.map(r => r.orderId || 0)
            ),
            timestamp: Date.now(),
        };

        const jsonStr = JSON.stringify(payload);
        const sizeMB = new Blob([jsonStr]).size / 1024 / 1024;
        addLog(`📦 增量：新增 ${newActive.length} 活跃 / ${newAll.length} 历史，状态变化 ${changed.length} 条，大小 ${sizeMB.toFixed(2)} MB`, 'info');

        const res = await fetch(`${CONFIG.API_BASE}/upload-batch`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Admin-Token': CONFIG.ADMIN_TOKEN,
            },
            body: jsonStr,
        });
        const result = await res.json();
        if (!result.success) throw new Error(result.error || '上传失败');

        uploadedMaxId = payload.lastUploadedOrderId;
        uploadedActiveIds = nowActiveIds;
        localStorage.setItem('devUploadCursor_v1', JSON.stringify({
            uploadedMaxId,
            uploadedActiveIds: Array.from(uploadedActiveIds)
        }));

        addLog(`✅ 增量上传成功！云端最新总活跃: ${result.totalActive}`, 'ok');
        alert(`✅ 上传成功！\n新增活跃: ${newActive.length}\n新增历史: ${newAll.length}\n状态变化: ${changed.length}\n云端总活跃: ${result.totalActive}`);

    } catch (error) {
        console.error('上传错误:', error);
        addLog('❌ 上传失败: ' + error.message, 'err');
        alert('❌ 上传失败: ' + error.message + '\n（本地 file:// 打开时会 CORS，部署到服务器后正常）');
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = '⬆️ 上传'; }
    }
}

async function adminFetch(action, data = {}) {
    const response = await fetch(`${CONFIG.API_BASE}/admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': CONFIG.ADMIN_TOKEN },
        body: JSON.stringify({ action, ...data })
    });
    return await response.json();
}

async function adminActivate() {
    const address = document.getElementById('wlAddress').value.trim();
    const plan = document.getElementById('wlPlan').value;
    if (!address || address.length !== 42 || !address.startsWith('0x')) {
        alert('请输入有效的 0x 地址（42位）'); return;
    }
    const planText = { single: '单次 5U / 24小时', monthly: '月卡 15U / 30天', permanent: '永久' }[plan];
    if (!confirm(`确认激活？\n地址: ${address}\n套餐: ${planText}`)) return;
    try {
        const result = await adminFetch('activate', { address, plan });
        if (result.success) {
            const expireText = result.record.expireAt ? new Date(result.record.expireAt * 1000).toLocaleString('zh-CN') : '永久';
            alert('✅ 已激活\n到期时间: ' + expireText);
            document.getElementById('wlAddress').value = '';
            loadWhitelist();
        } else { alert('❌ ' + result.error); }
    } catch (e) { alert('❌ 请求失败: ' + e.message + '\n（本地 file:// 打开时会 CORS，部署到服务器后正常）'); }
}

async function loadWhitelist() {
    const tbody = document.getElementById('whitelistBody');
    try {
        const result = await adminFetch('listWhitelist');
        if (!result.success || !result.items || !result.items.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="empty-state">白名单为空</td></tr>';
            return;
        }
        tbody.innerHTML = result.items.map((item, i) => {
            const expireText = item.expireAt ? new Date(item.expireAt * 1000).toLocaleString('zh-CN') : '永久';
            const remainText = item.isActive ? (item.remainDays === '∞' ? '∞' : item.remainDays + ' 天') : '已过期';
            const remainColor = item.isActive ? '#22c55e' : '#ef4444';
            const typeText = { single: '单次', monthly: '月卡', permanent: '永久', manual: '手动' }[item.type] || item.type || '-';
            return `<tr>
                <td>${i+1}</td>
                <td style="font-family:monospace;font-size:0.7rem;cursor:pointer;" onclick="copyAddress('${item.address}')" title="${item.address}">${item.address.slice(0,2)}...${item.address.slice(-6)}</td>
                <td>${typeText}</td>
                <td style="font-size:0.7rem;">${expireText}</td>
                <td style="color:${remainColor};font-weight:600;">${remainText}</td>
                <td><button onclick="adminDeactivate('${item.address}')" class="wl-btn-danger">禁用</button></td>
            </tr>`;
        }).join('');
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-state" style="color:#f87171;">❌ 加载失败: ${e.message}<br>（本地 file:// 打开时会 CORS，部署到服务器后正常）</td></tr>`;
    }
}

async function adminDeactivate(address) {
    if (!confirm(`确认禁用 ${address}？\n禁用后该地址将无法访问展示端。`)) return;
    try {
        const result = await adminFetch('deactivate', { address });
        if (result.success) { alert('✅ 已禁用'); loadWhitelist(); }
        else { alert('❌ ' + result.error); }
    } catch (e) { alert('❌ 请求失败: ' + e.message + '\n（本地 file:// 打开时会 CORS，部署到服务器后正常）'); }
}

async function showPaymentHistory() {
    const address = prompt('输入要查看的地址：');
    if (!address) return;
    try {
        const result = await adminFetch('listPayments', { address });
        if (!result.success) { alert('❌ ' + result.error); return; }
        if (!result.history.length) { alert('该地址无付费记录'); return; }
        const text = result.history.map(h => {
            const time = new Date(h.activateAt * 1000).toLocaleString('zh-CN');
            const expire = h.expireAt ? new Date(h.expireAt * 1000).toLocaleString('zh-CN') : '永久';
            return `${time}\n  ${h.plan} | ${h.amount}U | 到期: ${expire}`;
        }).join('\n\n');
        alert(`付费记录（共 ${result.history.length} 条）：\n\n${text}`);
    } catch (e) { alert('❌ 请求失败: ' + e.message + '\n（本地 file:// 打开时会 CORS，部署到服务器后正常）'); }
}
