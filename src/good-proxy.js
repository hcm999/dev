// src/good-proxy.js
// good 项目（GT-Monitor 镜像）的接口反代：/good/api/* → 上游 /api/*
// 前端已把 API 基址改为 /good，因此这里收到的路径形如 /good/api/v1/analytics

const UPSTREAM = 'https://gt-monitor.sev7ero.cc';

// 打赏捐赠地址覆盖：留空则沿用原站 /api/v1/info 返回的地址
const DONATION_ADDRESS = '0xeaa4d62d2d67050ef7edeb5c2592ac90be280000';

function rewriteSetCookie(raw) {
  return raw.split(';').map(s => s.trim())
    .filter(s => {
      const k = s.toLowerCase();
      return !k.startsWith('domain=') && !k.startsWith('secure') && !k.startsWith('partitioned');
    })
    .map(s => (s.toLowerCase().startsWith('samesite=none') ? 'SameSite=Lax' : s))
    .join('; ');
}

export async function handleGoodApi(request) {
  const url = new URL(request.url);
  const p = url.pathname;

  // 1) 镜像前端标准前缀：/good/api/*
  const isGood = p === '/good/api' || p.startsWith('/good/api/');
  // 2) 兜底：原站 bundle 直接请求 /api/v1/*（否则会被 Worker 的 /api/* 逻辑吞掉）
  const isLegacy = p === '/api/v1' || p.startsWith('/api/v1/');
  if (!isGood && !isLegacy) return null;

  // 探针：确认反代是否生效
  if (p === '/good/api/__ping' || p === '/api/v1/__ping') {
    return new Response(JSON.stringify({ ok: true, ts: Date.now(), mode: isGood ? 'good' : 'legacy' }), {
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  }

  // /good/api/v1/analytics → /v1/analytics；/api/v1/analytics → /v1/analytics
  const rest = isGood ? p.slice('/good/api'.length) : p.slice('/api'.length);
  const target = UPSTREAM + '/api' + rest + url.search;

  const headers = new Headers();
  headers.set('accept', request.headers.get('accept') || 'application/json, text/plain, */*');
  headers.set('user-agent', request.headers.get('user-agent') || 'Mozilla/5.0');
  headers.set('referer', UPSTREAM + '/');

  for (const name of ['content-type', 'authorization', 'cookie', 'accept-language']) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }

  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD') body = await request.arrayBuffer();

  let upstream;
  try {
    upstream = await fetch(target, { method: request.method, headers, body, redirect: 'manual' });
  } catch (e) {
    return new Response(JSON.stringify({ detail: '上游不可达: ' + e.message }), {
      status: 502, headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  }

  const out = new Headers();
  const outCt = upstream.headers.get('content-type');
  if (outCt) out.set('content-type', outCt);
  out.set('cache-control', 'no-store');

  const setCookies = typeof upstream.headers.getSetCookie === 'function'
    ? upstream.headers.getSetCookie()
    : (upstream.headers.get('set-cookie') ? [upstream.headers.get('set-cookie')] : []);
  for (const c of setCookies) out.append('set-cookie', rewriteSetCookie(c));

  let payload = await upstream.arrayBuffer();

  // 覆盖打赏地址：只改 /v1/info 的 donation.address，复制按钮也会跟着变
  if (DONATION_ADDRESS && rest === '/v1/info' && upstream.ok) {
    try {
      const data = JSON.parse(new TextDecoder().decode(payload));
      if (data?.donation) {
        data.donation.address = DONATION_ADDRESS;
        payload = new TextEncoder().encode(JSON.stringify(data)).buffer;
      }
    } catch { /* 解析失败则原样返回 */ }
  }

  return new Response(payload, { status: upstream.status, headers: out });
}
