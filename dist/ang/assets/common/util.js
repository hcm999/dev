// ============ 公共工具函数（展示端 / 管理端共用） ============

const $ = id => document.getElementById(id);

function pad2(n) { return String(n).padStart(2, '0'); }

function fmtTsOffset(ts, offsetHours = 8) {
    const d = new Date(ts * 1000 + offsetHours * 3600 * 1000);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth()+1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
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

function statusClass(s) { return (s === 'active' || s === 'expired') ? 'status-locked' : 'status-unlocked'; }
