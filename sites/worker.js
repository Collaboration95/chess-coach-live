const routes = new Map([
  ['/token', 'GET'],
  ['/api/research', 'POST'],
  ['/api/game', 'POST'],
]);

export default {
  async fetch(request, env) {
    const { pathname, search } = new URL(request.url);
    const method = routes.get(pathname);

    if (method) {
      const allow = `${method}, OPTIONS`;
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { Allow: allow } });
      }
      if (request.method !== method) {
        return new Response('Method not allowed', { status: 405, headers: { Allow: allow } });
      }

      const headers = { 'Cache-Control': 'no-store' };
      if (!env.BACKEND_URL) {
        return Response.json({ error: 'Backend URL is not configured' }, { status: 503, headers });
      }

      const contentType = request.headers.get('Content-Type');
      const timeout = AbortSignal.timeout(45000);
      try {
        const upstream = await fetch(new URL(pathname + search, env.BACKEND_URL), {
          method,
          headers: contentType ? { 'Content-Type': contentType } : {},
          body: method === 'POST' ? await request.arrayBuffer() : undefined,
          redirect: 'manual',
          signal: timeout,
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          return Response.json({ error: 'Unexpected backend redirect' }, { status: 502, headers });
        }
        headers['Content-Type'] = upstream.headers.get('Content-Type') || 'application/json';
        return new Response(upstream.body, { status: upstream.status, headers });
      } catch {
        return Response.json({ error: timeout.aborted ? 'Backend timed out' : 'Backend unavailable' }, {
          status: timeout.aborted ? 504 : 502,
          headers,
        });
      }
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    const asset = assets.get(pathname === '/' ? '/index.html' : pathname);
    if (!asset) return new Response('Not found', { status: 404 });
    const [contentType, base64] = asset;
    return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(base64), byte => byte.charCodeAt(0)), {
      headers: { 'Content-Type': contentType, 'Cache-Control': 'no-cache' },
    });
  },
};
