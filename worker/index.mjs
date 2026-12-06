export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/booth') return serveBooth(request, env.BUCKET);
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(page, { headers: { ...boothHeaders, 'content-type': 'text/html; charset=utf-8' } });
    }
    return new Response('Pagina non trovata', { status: 404, headers: boothHeaders });
  }
};
