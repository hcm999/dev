// ============ 公共工具函数（展示端 / 管理端共用） ============

const $ = id => document.getElementById(id);

function shorten(a) { return a ? a.slice(0,2)+'…'+a.slice(-6) : ''; }

function pad2(n) { return String(n).padStart(2, '0'); }

function fmtTsOffset(ts, offsetHours = 8) {
    const d = new Date(ts * 1000 + offsetHours * 3600 * 1000);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth()+1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function formatTime(ts) {
    if (!ts) return '--';
    const d = new Date(ts * 1000 + 8 * 3600 * 1000);
    return `${d.getUTCMonth()+1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}`;
}

function formatDate(ts) {
    if (!ts) return '--';
    const d = new Date(ts * 1000 + 8 * 3600 * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
}

function getDateStr(ts) {
    const beijingTime = ts * 1000 + 8 * 3600 * 1000;
    const d = new Date(beijingTime);
    const h = d.getUTCHours();
    if (h < dailyStartHour) d.setUTCDate(d.getUTCDate() - 1);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function timeRemain(sec) {
    if (sec <= 0) return '已解锁';
    const d = Math.floor(sec/86400), h = Math.floor((sec%86400)/3600);
    return d>0 ? `${d}d${h}h` : `${h}h${Math.floor((sec%3600)/60)}m`;
}

function principalOf(r) { return r.amount || 0; }

function profitOf(r) { return r.profit || 0; }

function totalOf(r) {
    if (!r) return 0;
    if (r.amountWithProfit != null) return r.amountWithProfit;
    return (r.amount || 0) + (r.profit || 0);
}

function toggleCard(headerElement) {
    const card = headerElement.closest('.collapsible-card');
    if (!card) return;
    card.classList.toggle('collapsed');
    if (!card.classList.contains('collapsed')) {
        setTimeout(() => { window.dispatchEvent(new Event('resize')); }, 420);
    }
}

function copyAddress(addr) { navigator.clipboard.writeText(addr); alert('✅ 地址已复制: ' + addr); }
