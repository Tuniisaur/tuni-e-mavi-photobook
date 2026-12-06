export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/booth') return serveBooth(request, env.BUCKET);
    if (url.pathname === '/api/album') {
      const store = env.BUCKET;
      const bucket = store && {
        head: key => store.head(key),
        get: key => store.get(key),
        put: (key, value, options) => store.put(key, value, {
          onlyIf: options?.onlyIf, httpMetadata: { contentType: options?.contentType || 'application/json' }
        }),
        async list(prefix, cursor) {
          const page = await store.list({ prefix, cursor, limit: 12 });
          return { keys: page.objects.map(object => object.key), cursor: page.truncated ? page.cursor : null };
        }
      };
      return serveAlbum(request, bucket);
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(page, { headers: { ...boothHeaders, 'content-type': 'text/html; charset=utf-8' } });
    }
    return new Response('Pagina non trovata', { status: 404, headers: boothHeaders });
  }
};
