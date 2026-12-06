export const boothHeaders = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
const maxBytes = 4 * 1024 * 1024;
const boothId = /^(?:[\w-]{16}|[a-f0-9]{32})$/;
const photo = /^data:image\/jpeg;base64,\/[A-Za-z0-9+/]+={0,2}$/;
const json = (body, status = 200) => Response.json(body, { status, headers: boothHeaders });
const city = value => typeof value === 'string' ? value.trim().slice(0, 40) : '';

async function readJson(request, limit = maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Empty request');
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new RangeError('Photos are too large');
    }
    chunks.push(value);
  }
  return new Response(new Blob(chunks)).json();
}

function randomKey(size) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_');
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
    date: owner.date ?? null,
    archiveOnCompletion: Boolean(owner.album)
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
    const id = randomKey(12);
    const date = new Date().toISOString();
    const album = typeof input.album === 'string' && albumKey.test(input.album) &&
      await bucket.head('albums/' + input.album + '/album') ? input.album : null;
    await bucket.put('host/' + id, JSON.stringify({ frames: input.frames, city: city(input.city), date, album }));
    return json({ id, date }, 201);
  }

  if (input.role !== 'guest' || typeof input.id !== 'string' || !boothId.test(input.id)) {
    return json({ error: 'Invito non valido' }, 400);
  }
  const hostKey = 'host/' + input.id;
  const host = input.archive ? await bucket.get(hostKey) : await bucket.head(hostKey);
  if (!host) return json({ error: 'Invito non trovato' }, 404);
  const { y, s } = input.heart || {};
  const heart = Number.isFinite(y) && y > 0 && y < 1 && Number.isFinite(s) && s > 0 && s < 1 ? { y, s } : null;
  const saved = await bucket.put('guest/' + input.id, JSON.stringify({ frames: input.frames, heart, city: city(input.city) }), {
    onlyIf: { etagDoesNotMatch: '*' }
  });
  if (!saved) return json({ error: 'Questa striscia è già stata completata' }, 409);
  if (input.archive) {
    try {
      const owner = await host.json();
      if (typeof owner.album === 'string' && albumKey.test(owner.album)) {
        await addToAlbum({
          id: input.id, date: owner.date, hostCity: owner.city, guestCity: input.city,
          thumb: input.archive.thumb, image: input.archive.image
        }, 'albums/' + owner.album + '/', bucket);
      }
    } catch { /* The completed booth remains available if album storage is temporarily unavailable. */ }
  }
  return json({ ok: true });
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

const albumKey = /^[\w-]{24}$/;
const albumAuth = /^Bearer ([\w-]{24})$/;
const albumEntry = /^\d{13}-[\w-]{16,32}$/;
const onlyNew = { onlyIf: { etagDoesNotMatch: '*' } };
const maxAlbumImage = 2_500_000;

async function readAlbum(url, root, bucket) {
  const entry = url.searchParams.get('entry');
  if (entry !== null) {
    if (!albumEntry.test(entry)) return json({ error: 'Ricordo non valido' }, 400);
    const image = await bucket.get(root + 'images/' + entry + '.jpg');
    return image ? new Response(image.body, {
      headers: { ...boothHeaders, 'content-type': 'image/jpeg' }
    }) : json({ error: 'Ricordo non trovato' }, 404);
  }

  const cursor = url.searchParams.get('cursor') || undefined;
  const page = await bucket.list(root + 'entries/', cursor);
  const entries = await Promise.all(page.keys.map(async key => {
    const object = await bucket.get(key);
    return object ? object.json() : null;
  }));
  return json({ entries: entries.filter(Boolean), cursor: page.cursor });
}

async function addToAlbum(input, root, bucket) {
  const time = typeof input.date === 'string' ? Date.parse(input.date) : NaN;
  if (!boothId.test(String(input.id || '')) || !Number.isFinite(time) ||
      time < Date.UTC(2000, 0, 1) || time > Date.now() + 86400000 ||
      typeof input.thumb !== 'string' || input.thumb.length > 64_000 || !photo.test(input.thumb) ||
      typeof input.image !== 'string' || input.image.length > maxAlbumImage || !photo.test(input.image)) {
    return json({ error: 'Striscia non valida' }, 400);
  }
  const id = String(9_999_999_999_999 - time).padStart(13, '0') + '-' + input.id;
  const key = root + 'entries/' + id;
  if (await bucket.head(key)) return json({ id });

  const bytes = Uint8Array.from(atob(input.image.split(',')[1]), byte => byte.charCodeAt(0));
  await bucket.put(root + 'images/' + id + '.jpg', bytes, { ...onlyNew, contentType: 'image/jpeg' });
  await bucket.put(key, JSON.stringify({
    id, date: new Date(time).toISOString(), hostCity: city(input.hostCity),
    guestCity: city(input.guestCity), thumb: input.thumb
  }), onlyNew);
  return json({ id }, 201);
}

export async function serveAlbum(request, bucket) {
  if (!bucket) return json({ error: 'Album non disponibile' }, 503);
  const url = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  try {
    let input;
    if (request.method === 'POST') {
      if (request.headers.get('origin') !== url.origin) return json({ error: 'Origine della richiesta non valida' }, 403);
      if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'Formato della richiesta non valido' }, 415);
      try { input = await readJson(request); }
      catch (error) { return json({ error: 'Dati dell’album non validi' }, error instanceof RangeError ? 413 : 400); }
      if (input?.action === 'create') {
        const token = randomKey(18);
        await bucket.put('albums/' + token + '/album', '{}', onlyNew);
        return json({ token }, 201);
      }
    }

    const token = albumAuth.exec(request.headers.get('authorization') || '')?.[1];
    if (!token) return json({ error: 'Link dell’album non valido' }, 401);
    const root = 'albums/' + token + '/';
    if (!await bucket.head(root + 'album')) return json({ error: 'Album non trovato' }, 404);
    if (request.method === 'GET') return await readAlbum(url, root, bucket);
    if (input?.action !== 'add') return json({ error: 'Operazione non valida' }, 400);
    return await addToAlbum(input, root, bucket);
  } catch {
    return json({ error: 'Album non raggiungibile' }, 503);
  }
}
