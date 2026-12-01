// ============ 管理端云端接口：数据同步 / 本地存储 / Excel 导入导出 ============

function downloadQueryData() {
    if(queryResults.length === 0 && allStakeRecords.length === 0) { alert('没有数据可下载'); return; }
    const data = { version: 'ANG-1.0', exportTime: Date.now(), stats, queryResults, allStakeRecords, dailyStartHour };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ang_data_${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    addLog('⬇️ 数据已下载', 'ok');
}

function importQueryData(event) {
    const file = event.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const data = JSON.parse(e.target.result);
            if(!data.queryResults && !data.allStakeRecords) { alert('❌ 无效格式'); return; }
            const qSeen = new Set(), aSeen = new Set();
            queryResults = []; allStakeRecords = [];
            const fixRec = r => {
                r.address = (r.address||'').toLowerCase();
                if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
                if (r.isActive == null) r.isActive = r.status === 'active' || r.status === 'matured';
                if (r.index == null) r.index = 0;
                return r;
            };
            (data.queryResults || []).forEach(r => {
                fixRec(r);
                const k = r.address + '_' + r.orderId;
                if (!qSeen.has(k)) { qSeen.add(k); queryResults.push(r); }
            });
            (data.allStakeRecords || []).forEach(r => {
                fixRec(r);
                const k = r.address + '_' + r.orderId;
                if (!aSeen.has(k)) { aSeen.add(k); allStakeRecords.push(r); }
            });
            if(data.stats) stats = Object.assign(stats, data.stats);
            if(data.dailyStartHour !== undefined) {
                dailyStartHour = data.dailyStartHour;
                document.getElementById('dailyStartTime').value = dailyStartHour;
                updateDailyStart();
            }
            calcStatsFromRecords();
            document.getElementById('diagRecordCount').innerText = queryResults.length;
            applyFilters(); updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard();
            renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
            saveToStorage();
            addLog(`✅ 导入成功！${queryResults.length} 条活跃，${allStakeRecords.length} 条历史`, 'ok');
            alert(`✅ 导入成功！\n活跃记录: ${queryResults.length} 条\n历史记录: ${allStakeRecords.length} 条`);
        } catch(err) {
            alert('❌ 导入失败：' + err.message);
        }
    };
    reader.readAsText(file);
    event.target.value = '';
}

function importAddressesFromExcel(event) {
    const file = event.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            let addresses = [];
            const fileExt = file.name.split('.').pop().toLowerCase();
            if(fileExt === 'csv' || fileExt === 'txt') {
                const text = e.target.result;
                const lines = text.split(/\r?\n/);
                for(const line of lines) {
                    const parts = line.split(',');
                    for(const part of parts) {
                        const cell = part.trim().replace(/^["']|["']$/g, '');
                        if(cell.startsWith('0x') && cell.length >= 40 && cell.length <= 42) { addresses.push(cell); }
                    }
                }
            } else if(fileExt === 'xlsx' || fileExt === 'xls') {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const sheet = workbook.Sheets[workbook.SheetNames[0]];
                const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
                for(const row of rows) {
                    for(const cell of row) {
                        const val = String(cell).trim();
                        if(val.startsWith('0x') && val.length >= 40 && val.length <= 42) { addresses.push(val); }
                    }
                }
            } else { alert('不支持的文件格式'); return; }
            if(addresses.length === 0) { alert('未找到有效的钱包地址'); return; }
            const unique = [...new Set(addresses)];
            const current = document.getElementById('addressList').value.split('\n').filter(l => l.trim().startsWith('0x') && l.length === 42);
            const seen = new Set();
            const merged = [];
            [...current, ...unique].forEach(a => {
                const k = a.toLowerCase();
                if (!seen.has(k)) { seen.add(k); merged.push(a); }
            });
            document.getElementById('addressList').value = merged.join('\n');
            updateAddressCount();
            addLog(`📊 导入 ${unique.length} 个新地址，合并去重后共 ${merged.length} 个`, 'ok');
            alert(`✅ 成功导入 ${unique.length} 个新地址\n合并去重后共 ${merged.length} 个唯一地址`);
        } catch(err) { alert('❌ 文件解析失败'); }
    };
    const fileExt = file.name.split('.').pop().toLowerCase();
    if(fileExt === 'csv' || fileExt === 'txt') { reader.readAsText(file, 'utf-8'); }
    else { reader.readAsArrayBuffer(file); }
    event.target.value = '';
}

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
            if (r.isActive == null) r.isActive = r.status === 'active' || r.status === 'matured';
            if (r.index == null) r.index = 0;
            return r;
        };
        queryResults = records.map(fixRec);
        allStakeRecords = allRecords.map(fixRec);

        if (allStakeRecords.length > 0) {
            const maxId = Math.max(...allStakeRecords.map(r => r.orderId || 0));
            if (maxId > uploadedMaxId) uploadedMaxId = maxId;
        }
        uploadedActiveIds = new Set(queryResults.filter(r => r.isActive).map(r => r.orderId));
        localStorage.setItem('angUploadCursor_v1', JSON.stringify({
            uploadedMaxId,
            uploadedActiveIds: Array.from(uploadedActiveIds)
        }));

        calcStatsFromRecords();
        applyFilters(); updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard(); saveToStorage();
        renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
        renderProtectionPanel();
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
            address: r.address, amount: r.amount, profit: r.profit, staticProfit: r.staticProfit,
            amountWithProfit: r.amountWithProfit, stakeTime: r.stakeTime, unlockTime: r.unlockTime,
            product: r.product, productText: r.productText, orderId: r.orderId,
            status: r.status, isActive: r.isActive, isRedeemed: r.isRedeemed, isRestaked: r.isRestaked,
            protectionEligible: r.protectionEligible,
            currentUserPrincipalPayout: r.currentUserPrincipalPayout,
            canUnstake: r.canUnstake, canRestake: r.canRestake,
            unstakeTime: r.unstakeTime, redeemedAt: r.redeemedAt,
            index: r.index,
        });

        const newActive = queryResults.filter(r => (r.orderId || 0) > uploadedMaxId);
        const newAll = allStakeRecords.filter(r => (r.orderId || 0) > uploadedMaxId);

        const changed = [];
        const nowActiveIds = new Set();
        for (const r of allStakeRecords) {
            if (r.isActive) nowActiveIds.add(r.orderId);
            if (uploadedActiveIds.has(r.orderId) && !r.isActive) {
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
            newAll: newAll.map(mapRec),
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
        localStorage.setItem('angUploadCursor_v1', JSON.stringify({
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

function saveToStorage() {
    try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify({
            queryResults, allStakeRecords, stats, dailyStartHour, timestamp: Date.now()
        }));
    } catch(e) {}
}

function loadFromStorage() {
    try {
        const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
        if(!raw) return false;
        const data = JSON.parse(raw);

        if(data.queryResults) {
            queryResults = data.queryResults.map(r => {
                if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
                if (r.isActive == null) r.isActive = r.status === 'active' || r.status === 'matured';
                if (r.index == null) r.index = 0;
                r.address = (r.address||'').toLowerCase();
                return r;
            });
        }
        if(data.allStakeRecords) {
            allStakeRecords = data.allStakeRecords.map(r => {
                if (r.amountWithProfit == null) r.amountWithProfit = (r.amount || 0) + (r.profit || 0);
                if (r.isActive == null) r.isActive = r.status === 'active' || r.status === 'matured';
                if (r.index == null) r.index = 0;
                r.address = (r.address||'').toLowerCase();
                return r;
            });
        }
        if(data.stats) stats = Object.assign(stats, data.stats);
        if(data.dailyStartHour !== undefined) {
            dailyStartHour = data.dailyStartHour;
            document.getElementById('dailyStartTime').value = dailyStartHour;
            const tzMap = { 0: '北京时间 0点 (UTC 16点)', 8: '北京时间 8点 (UTC 0点)' };
            document.getElementById('timezoneDisplay').innerText = tzMap[dailyStartHour] || `UTC+${dailyStartHour}`;
        }
        calcStatsFromRecords();
        document.getElementById('diagRecordCount').innerText = queryResults.length;
        addLog(`📂 已加载缓存数据: ${queryResults.length} 条活跃记录`, 'ok');
        return true;
    } catch(e) { return false; }
}

function loadLastQuery() {
    if(loadFromStorage()) {
        applyFilters(); updateStats(); updateDailyStats(); updateAllCharts(); updateLeaderboard();
        renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
        alert(`✅ 已加载上次查询数据\n活跃记录: ${queryResults.length} 条\n历史记录: ${allStakeRecords.length} 条`);
    } else { alert('❌ 没有找到上次查询的数据'); }
}

function resetQuery() {
    if(confirm('确定重置所有数据吗？\n（会同时清除事件同步位置，下次增量需要重新选起点）')) {
        queryResults = []; allStakeRecords = [];
        stats = {
            totalStaked: 0, activeStaked: 0,
            staked15d: 0, staked30d: 0,
            unlock2d: 0, unlock7d: 0, unlock15d: 0,
            unlock2dP: 0, unlock7dP: 0, unlock15dP: 0, unlock30dP: 0,   // ← 新增
            lpBalance: stats.lpBalance || 0, lpAngReserve: stats.lpAngReserve || 0,
            totalOrders: stats.totalOrders || 0,
            protectionActive: stats.protectionActive, protectionRatio: stats.protectionRatio,
            historicalHighReserve: stats.historicalHighReserve || 0,
            triggerReserve: stats.triggerReserve || 0
        };
        localStorage.removeItem('angLastSyncedBlock_v1');   // ← 新增
        _refreshSyncBlockDisplay();                          // ← 新增
        updateStats(); applyFilters(); updateDailyStats(); updateAllCharts(); updateLeaderboard(); saveToStorage();
        renderCashflow(); renderRedeem(); renderReinvest(); renderExpired();
        addLog('🔄 已重置所有数据（含同步位置）', 'info');
        alert('✅ 已重置');
    }
}
