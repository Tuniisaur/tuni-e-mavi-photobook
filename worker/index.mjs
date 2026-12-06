const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
const maxBytes = 4 * 1024 * 1024;
const boothId = /^[a-f0-9]{32}$/;
const photo = /^data:image\/jpeg;base64,\/[A-Za-z0-9+/]+={0,2}$/;
const json = (body, status = 200) => Response.json(body, { status, headers });

async function readJson(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Empty request');
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new RangeError('Photos are too large');
    }
    chunks.push(value);
  }
  return new Response(new Blob(chunks)).json();
}

async function booth(request, url, bucket) {
  if (!bucket) return json({ error: 'Photo storage is unavailable' }, 503);
  const id = url.searchParams.get('id') || '';
  if (request.method === 'GET') {
    if (url.searchParams.get('ping') === '1') return json({ ok: true, blob: true });
    if (!boothId.test(id)) return json({ error: 'Invalid invitation' }, 400);
    if (url.searchParams.get('status') === '1') {
      const [host, guest] = await Promise.all([bucket.head('host/' + id), bucket.head('guest/' + id)]);
      return host ? json({ host: true, guest: Boolean(guest) }) : json({ error: 'Invitation not found' }, 404);
    }
    const [host, guest] = await Promise.all([bucket.get('host/' + id), bucket.get('guest/' + id)]);
    if (!host) return json({ error: 'Invitation not found' }, 404);
    const completed = guest ? await guest.json() : null;
    return json({ host: await host.json(), guest: completed?.frames ?? null, heart: completed?.heart ?? null });
  }

  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Invalid origin' }, 403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'Expected JSON' }, 415);
  let input;
  try { input = await readJson(request); }
  catch (error) { return json({ error: 'Invalid photo payload' }, error instanceof RangeError ? 413 : 400); }
  if (!Array.isArray(input?.frames) || input.frames.length !== 4 ||
      !input.frames.every(frame => typeof frame === 'string' && photo.test(frame))) {
    return json({ error: 'Expected four JPEG photos' }, 400);
  }
  if (input.role === 'host') {
    const key = crypto.randomUUID().replaceAll('-', '');
    await bucket.put('host/' + key, JSON.stringify(input.frames));
    return json({ id: key }, 201);
  }
  if (input.role !== 'guest' || typeof input.id !== 'string' || !boothId.test(input.id)) {
    return json({ error: 'Invalid invitation' }, 400);
  }
  if (!await bucket.head('host/' + input.id)) return json({ error: 'Invitation not found' }, 404);
  const { y, s } = input.heart || {};
  const heart = Number.isFinite(y) && y > 0 && y < 1 && Number.isFinite(s) && s > 0 && s < 1 ? { y, s } : null;
  const saved = await bucket.put('guest/' + input.id, JSON.stringify({ frames: input.frames, heart }), {
    onlyIf: { etagDoesNotMatch: '*' }
  });
  return saved ? json({ ok: true }) : json({ error: 'This booth is already complete' }, 409);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/booth') {
      try { return await booth(request, url, env.BUCKET); }
      catch { return json({ error: 'Photo storage could not be reached' }, 503); }
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(page, { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } });
    }
    return new Response('Not found', { status: 404, headers });
  }
};
