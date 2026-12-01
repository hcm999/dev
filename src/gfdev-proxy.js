const UPSTREAM = 'https://devdao.io';

function rewriteSetCookie(raw) {
  return raw.split(';').map(s => s.trim())
    .filter(s => {
      const k = s.toLowerCase();
      return !k.startsWith('domain=') && !k.startsWith('secure') && !k.startsWith('partitioned');
    })
    .map(s => (s.toLowerCase().startsWith('samesite=none') ? 'SameSite=Lax' : s))
    .join('; ');
}

// 只处理 /gfdev/api/*，其余返回 null 交给你原来的逻辑
export async function handleGfdevApi(request) {
  const url = new URL(request.url);
  if (url.pathname !== '/gfdev/api' && !url.pathname.startsWith('/gfdev/api/')) return null;

  // 探针：确认函数是否已生效
  if (url.pathname === '/gfdev/api/__ping') {
    return new Response(JSON.stringify({ ok: true, ts: Date.now() }), {
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  }

  const rest = url.pathname.slice('/gfdev/api'.length); // /user/nonce...
  const target = UPSTREAM + '/api' + rest + url.search;

  const headers = new Headers();
  headers.set('accept', request.headers.get('accept') || 'application/json, text/plain, */*');
  headers.set('referer', UPSTREAM + '/');
  headers.set('user-agent', request.headers.get('user-agent') || 'Mozilla/5.0');
  const ct = request.headers.get('content-type');
  if (ct) headers.set('content-type', ct);
  const cookie = request.headers.get('cookie');
  if (cookie) headers.set('cookie', cookie);

  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD') body = await request.arrayBuffer();

  let upstream;
  try {
    upstream = await fetch(target, { method: request.method, headers, body, redirect: 'manual' });
  } catch (e) {
    return new Response(JSON.stringify({ error: '上游不可达: ' + e.message }), {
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

  return new Response(await upstream.arrayBuffer(), { status: upstream.status, headers: out });
}
