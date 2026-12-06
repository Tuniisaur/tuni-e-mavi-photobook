export const boothHeaders = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
const maxBytes = 4 * 1024 * 1024;
const boothId = /^(?:[\w-]{16}|[a-f0-9]{32})$/;
const photo = /^data:image\/jpeg;base64,\/[A-Za-z0-9+/]+={0,2}$/;
const json = (body, status = 200) => Response.json(body, { status, headers: boothHeaders });
const city = value => typeof value === 'string' ? value.trim().slice(0, 40) : '';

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

async function readBooth(url, bucket) {
  if (url.searchParams.get('ping') === '1') return json({ ok: true, blob: true });
  const id = url.searchParams.get('id') || '';
  if (!boothId.test(id)) return json({ error: 'Invito non valido' }, 400);
  if (url.searchParams.get('status') === '1') {
    const [host, guest] = await Promise.all([bucket.head('host/' + id), bucket.head('guest/' + id)]);
    return host ? json({ host: true, guest: Boolean(guest) }) : json({ error: 'Invito non trovato' }, 404);
  }

  const [host, guest] = await Promise.all([bucket.get('host/' + id), bucket.get('guest/' + id)]);
  if (!host) return json({ error: 'Invito non trovato' }, 404);
  const owner = await host.json();
  const completed = guest ? await guest.json() : null;
  return json({
    host: Array.isArray(owner) ? owner : owner.frames,
    guest: completed?.frames ?? null,
    heart: completed?.heart ?? null,
    hostCity: city(owner.city),
    guestCity: city(completed?.city),
    date: owner.date ?? null
  });
}

async function writeBooth(request, url, bucket) {
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Origine della richiesta non valida' }, 403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'Formato della richiesta non valido' }, 415);

  let input;
  try { input = await readJson(request); }
  catch (error) { return json({ error: 'Dati delle foto non validi' }, error instanceof RangeError ? 413 : 400); }
  if (!Array.isArray(input?.frames) || input.frames.length !== 4 ||
      !input.frames.every(frame => typeof frame === 'string' && photo.test(frame))) {
    return json({ error: 'Servono quattro foto JPEG' }, 400);
  }

  if (input.role === 'host') {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    const id = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_');
    const date = new Date().toISOString();
    await bucket.put('host/' + id, JSON.stringify({ frames: input.frames, city: city(input.city), date }));
    return json({ id, date }, 201);
  }

  if (input.role !== 'guest' || typeof input.id !== 'string' || !boothId.test(input.id)) {
    return json({ error: 'Invito non valido' }, 400);
  }
  if (!await bucket.head('host/' + input.id)) return json({ error: 'Invito non trovato' }, 404);
  const { y, s } = input.heart || {};
  const heart = Number.isFinite(y) && y > 0 && y < 1 && Number.isFinite(s) && s > 0 && s < 1 ? { y, s } : null;
  const saved = await bucket.put('guest/' + input.id, JSON.stringify({ frames: input.frames, heart, city: city(input.city) }), {
    onlyIf: { etagDoesNotMatch: '*' }
  });
  return saved ? json({ ok: true }) : json({ error: 'Questa striscia è già stata completata' }, 409);
}

export async function serveBooth(request, bucket) {
  if (!bucket) return json({ error: 'Archivio foto non disponibile' }, 503);
  const url = new URL(request.url);
  try {
    if (request.method === 'GET') return await readBooth(url, bucket);
    if (request.method === 'POST') return await writeBooth(request, url, bucket);
    return json({ error: 'Metodo non consentito' }, 405);
  } catch {
    return json({ error: 'Archivio foto non raggiungibile' }, 503);
  }
}
