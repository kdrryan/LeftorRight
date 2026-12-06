'use strict';

const MAX_IMAGE_BYTES = 1_400_000;
const MAX_TOTAL_IMAGE_BYTES = 400 * 1024 * 1024;
const encoder = new TextEncoder();
const schemaPromises = new WeakMap();
const rateBuckets = new Map();

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, category TEXT NOT NULL, description TEXT DEFAULT '', image TEXT NOT NULL, rating REAL DEFAULT 1000, votes INTEGER DEFAULT 0, active INTEGER DEFAULT 1, created TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS idx_entries_active_rating ON entries(active, rating DESC, votes DESC)",
  "CREATE TABLE IF NOT EXISTS votes (id INTEGER PRIMARY KEY AUTOINCREMENT, voter TEXT NOT NULL, pair TEXT NOT NULL, selected_id INTEGER, UNIQUE(voter, pair))",
  "CREATE TABLE IF NOT EXISTS images (key TEXT PRIMARY KEY, content_type TEXT NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS display_history (voter TEXT NOT NULL, round_no INTEGER NOT NULL, entry_id INTEGER NOT NULL, PRIMARY KEY(voter, round_no, entry_id))",
  "CREATE INDEX IF NOT EXISTS idx_display_history_recent ON display_history(voter, round_no DESC)"
].join(';') + ';';

async function ensureSchema(db) {
  let pending = schemaPromises.get(db);
  if (!pending) {
    pending = (async () => {
      await db.exec(SCHEMA);
      const columns = await db.prepare('PRAGMA table_info(votes)').all();
      if (!columns.results.some(column => column.name === 'selected_id')) {
        await db.exec('ALTER TABLE votes ADD COLUMN selected_id INTEGER');
        // Old totals counted match appearances, not actual selections.
        await db.exec('UPDATE entries SET votes = 0');
      }
      const indexes = await db.prepare('PRAGMA index_list(votes)').all();
      if (indexes.results.some(index => index.unique)) {
        await db.exec(
          'CREATE TABLE votes_new (id INTEGER PRIMARY KEY AUTOINCREMENT, voter TEXT NOT NULL, pair TEXT NOT NULL, selected_id INTEGER);' +
          'INSERT INTO votes_new(id, voter, pair, selected_id) SELECT id, voter, pair, selected_id FROM votes;' +
          'DROP TABLE votes;' +
          'ALTER TABLE votes_new RENAME TO votes;'
        );
      }
    })();
    schemaPromises.set(db, pending);
  }
  await pending;
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders }
  });
}

function secure(response, voterCookie = null) {
  const headers = new Headers(response.headers);
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  if (voterCookie) headers.append('Set-Cookie', voterCookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function cookieValue(request, wanted) {
  const raw = request.headers.get('Cookie') || '';
  for (const item of raw.split(';')) {
    const part = item.trim();
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at) !== wanted) continue;
    try { return decodeURIComponent(part.slice(at + 1)); } catch { return ''; }
  }
  return '';
}

function setCookie(name, value, maxAge, httpOnly = true) {
  return name + '=' + encodeURIComponent(value) + '; Path=/; SameSite=Lax; Max-Age=' + maxAge + (httpOnly ? '; HttpOnly' : '') + '; Secure';
}

function rateLimited(key, max, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start > windowMs) bucket = { start: now, count: 0 };
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (rateBuckets.size > 5000) {
    for (const [k, value] of rateBuckets) if (now - value.start > 60 * 60 * 1000) rateBuckets.delete(k);
  }
  return bucket.count > max;
}

function clientKey(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

function toHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function hmac(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
}

async function isAdmin(request, env) {
  const token = cookieValue(request, 'admin');
  const parts = token.split('.');
  if (parts.length !== 3 || !env.ADMIN_SESSION_SECRET || env.ADMIN_SESSION_SECRET.length < 32) return false;
  const issued = Number(parts[0]);
  if (!Number.isFinite(issued) || issued > Date.now() + 60_000 || Date.now() - issued > 12 * 60 * 60 * 1000) return false;
  const expected = await hmac(parts[0] + '.' + parts[1], env.ADMIN_SESSION_SECRET);
  return bytesEqual(encoder.encode(expected), encoder.encode(parts[2]));
}

function imageType(bytes) {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

async function handleApi(request, env, url, voterId) {
  const route = url.pathname;
  const method = request.method;
  const db = env.DB;
  if (!db) return json({ error: 'The database binding is not ready yet. Finish the Cloudflare setup and redeploy.' }, 503);
  await ensureSchema(db);

  if (['POST', 'PATCH', 'DELETE'].includes(method)) {
    const origin = request.headers.get('Origin');
    if (origin && new URL(origin).host !== url.host) return json({ error: 'Origin rejected.' }, 403);
  }

  if (method === 'GET' && route === '/api/state') {
    const row = await db.prepare('SELECT COUNT(*) AS count FROM entries WHERE active = 1').first();
    return json({ count: row.count });
  }

  if (method === 'GET' && route === '/api/pair') {
    // Each successful pair is one round. Exclude every photo shown in the
    // previous three rounds for this browser, then choose uniformly at random.
    const roundRow = await db.prepare(
      'SELECT COALESCE(MAX(round_no), 0) + 1 AS next_round FROM display_history WHERE voter = ?'
    ).bind(voterId).first();
    const roundNo = Number(roundRow.next_round);
    const cooldownFrom = roundNo - 3;
    const result = await db.prepare(
      'SELECT id, title, description, image FROM entries ' +
      'WHERE active = 1 AND id NOT IN (' +
      'SELECT entry_id FROM display_history WHERE voter = ? AND round_no >= ?' +
      ') ORDER BY RANDOM() LIMIT 2'
    ).bind(voterId, cooldownFrom).all();

    if (result.results.length !== 2) {
      return json({ pair: null, reason: 'cooldown' });
    }

    await db.batch([
      db.prepare('INSERT INTO display_history(voter, round_no, entry_id) VALUES(?, ?, ?)')
        .bind(voterId, roundNo, result.results[0].id),
      db.prepare('INSERT INTO display_history(voter, round_no, entry_id) VALUES(?, ?, ?)')
        .bind(voterId, roundNo, result.results[1].id),
      // Keep only the three most recent rounds; older appearances are eligible again.
      db.prepare('DELETE FROM display_history WHERE voter = ? AND round_no < ?')
        .bind(voterId, roundNo - 2)
    ]);
    return json({ pair: result.results, round: roundNo });
  }

  if (method === 'GET' && route === '/api/leaderboard') {
    const result = await db.prepare('SELECT id, title, image, rating, votes, votes * 10 AS points FROM entries WHERE active = 1 AND votes > 0 ORDER BY votes DESC, id ASC LIMIT 30').all();
    return json({ entries: result.results });
  }

  if (method === 'POST' && route === '/api/vote') {
    const voter = cookieValue(request, 'voter');
    if (!voter) return json({ error: 'Refresh and try again.' }, 400);
    const body = await request.json().catch(() => ({}));
    const ids = [Number(body.left), Number(body.right), Number(body.selected)];
    if (!ids.every(Number.isInteger) || ids.some(id => id < 1) || ids[0] === ids[1] || !ids.slice(0, 2).includes(ids[2])) {
      return json({ error: 'Invalid vote.' }, 400);
    }
    const rows = await db.prepare('SELECT id, rating, active FROM entries WHERE id IN (?, ?)').bind(ids[0], ids[1]).all();
    if (rows.results.length !== 2 || rows.results.some(row => !row.active)) return json({ error: 'This pair is no longer available.' }, 409);
    const byId = new Map(rows.results.map(row => [row.id, row]));
    const pair = ids.slice(0, 2).sort((a, b) => a - b).join(':');
    const winner = byId.get(ids[2]);
    const loser = byId.get(ids[0] === ids[2] ? ids[1] : ids[0]);
    const expectedWinner = 1 / (1 + Math.pow(10, (loser.rating - winner.rating) / 400));
    try {
      await db.batch([
        db.prepare('INSERT INTO votes(voter, pair, selected_id) VALUES(?, ?, ?)').bind(voter, pair, winner.id),
        db.prepare('UPDATE entries SET rating = rating + ?, votes = votes + 1 WHERE id = ?').bind(32 * (1 - expectedWinner), winner.id),
        db.prepare('UPDATE entries SET rating = rating + ? WHERE id = ?').bind(-32 * expectedWinner, loser.id)
      ]);
    } catch (error) {
      throw error;
    }
    return json({ ok: true, pointsEarned: 10 });
  }

  if (method === 'POST' && route === '/api/admin/login') {
    if (rateLimited('login:' + clientKey(request), 8, 15 * 60_000)) return json({ error: 'Too many attempts. Try later.' }, 429);
    if (!env.ADMIN_PASSWORD || !env.ADMIN_SESSION_SECRET || env.ADMIN_SESSION_SECRET.length < 32) {
      return json({ error: 'Set ADMIN_PASSWORD and a 32-character ADMIN_SESSION_SECRET in Cloudflare settings.' }, 503);
    }
    const body = await request.json().catch(() => ({}));
    const supplied = await sha256(String(body.password || ''));
    const expected = await sha256(env.ADMIN_PASSWORD);
    if (!bytesEqual(supplied, expected)) return json({ error: 'Incorrect password.' }, 401);
    const payload = Date.now() + '.' + crypto.randomUUID();
    const signed = payload + '.' + await hmac(payload, env.ADMIN_SESSION_SECRET);
    const response = json({ ok: true });
    response.headers.append('Set-Cookie', setCookie('admin', signed, 12 * 60 * 60));
    return response;
  }

  if (route.startsWith('/api/admin/')) {
    if (!await isAdmin(request, env)) return json({ error: 'Administrator sign-in required.' }, 401);

    if (method === 'POST' && route === '/api/admin/logout') {
      const response = json({ ok: true });
      response.headers.append('Set-Cookie', setCookie('admin', '', 0));
      return response;
    }

    if (method === 'GET' && route === '/api/admin/list') {
      const result = await db.prepare('SELECT id, title, description, image, rating, votes, active, created FROM entries ORDER BY created DESC LIMIT 300').all();
      return json({ entries: result.results });
    }

    if (method === 'POST' && route === '/api/admin/upload') {
      const length = Number(request.headers.get('Content-Length') || 0);
      if (length > MAX_IMAGE_BYTES + 30_000) return json({ error: 'Image too large. The maximum is 1.4 MB.' }, 413);
      const form = await request.formData();
      const title = String(form.get('title') || '').trim().slice(0, 70);
      const description = String(form.get('description') || '').trim().slice(0, 180);
      const permission = form.get('permission');
      const content = form.get('content');
      const file = form.get('image');

      if (title.length < 2 || permission !== 'yes' || content !== 'yes') {
        return json({ error: 'Complete all fields and confirm image permissions.' }, 400);
      }
      if (!file || typeof file.arrayBuffer !== 'function' || !file.size || file.size > MAX_IMAGE_BYTES) {
        return json({ error: 'Choose an image up to 1.4 MB.' }, 400);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = imageType(bytes);
      if (!type) return json({ error: 'Use a valid JPG, PNG, or WEBP image.' }, 400);

      const used = await db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes FROM images').first();
      if (Number(used.bytes) + bytes.length > MAX_TOTAL_IMAGE_BYTES) {
        return json({ error: 'Image storage is full. Delete old pictures before adding more.' }, 507);
      }

      const key = crypto.randomUUID();
      await db.batch([
        db.prepare('INSERT INTO images(key, content_type, data, size) VALUES(?, ?, ?, ?)').bind(key, type, bytes, bytes.length),
        db.prepare('INSERT INTO entries(title, category, description, image) VALUES(?, ?, ?, ?)').bind(title, '', description, '/uploads/' + key)
      ]);
      return json({ ok: true }, 201);
    }

    const match = route.match(/^\/api\/admin\/entry\/(\d+)$/);
    if (match && method === 'PATCH') {
      const body = await request.json().catch(() => ({}));
      await db.prepare('UPDATE entries SET active = ? WHERE id = ?').bind(body.active ? 1 : 0, Number(match[1])).run();
      return json({ ok: true });
    }

    if (match && method === 'DELETE') {
      const row = await db.prepare('SELECT image FROM entries WHERE id = ?').bind(Number(match[1])).first();
      if (row) {
        const key = String(row.image).slice('/uploads/'.length);
        await db.batch([
          db.prepare('DELETE FROM entries WHERE id = ?').bind(Number(match[1])),
          db.prepare('DELETE FROM images WHERE key = ?').bind(key)
        ]);
      }
      return json({ ok: true });
    }
  }

  return json({ error: 'Not found.' }, 404);
}

async function handleImage(request, url, env) {
  const match = url.pathname.match(/^\/uploads\/([0-9a-f-]{36})$/i);
  if (!match) return new Response('Not found', { status: 404 });
  if (!env.DB) return new Response('Database is not ready', { status: 503 });
  await ensureSchema(env.DB);
  // Require a visitor cookie or an authenticated admin session for image delivery.
  const visitor = cookieValue(request, 'voter');
  const admin = await isAdmin(request, env);
  if (!visitor && !admin) return new Response('Not found', { status: 404 });
  const row = await env.DB.prepare(
    'SELECT images.content_type, images.data FROM images ' +
    'JOIN entries ON entries.image = ? WHERE images.key = ? AND (entries.active = 1 OR ? = 1) LIMIT 1'
  ).bind('/uploads/' + match[1], match[1], admin ? 1 : 0).first();
  if (!row) return new Response('Not found', { status: 404 });
  let bytes;
  if (row.data instanceof ArrayBuffer) {
    bytes = new Uint8Array(row.data);
  } else if (ArrayBuffer.isView(row.data)) {
    bytes = new Uint8Array(row.data.buffer, row.data.byteOffset, row.data.byteLength);
  } else if (Array.isArray(row.data)) {
    // D1 converts BLOB values to JavaScript number arrays when reading them.
    bytes = Uint8Array.from(row.data);
  } else if (typeof row.data === 'string') {
    const binary = atob(row.data);
    bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  } else {
    return new Response('Stored image data is unreadable', { status: 500 });
  }
  if (!bytes.byteLength) return new Response('Stored image is empty', { status: 500 });
  return new Response(bytes, {
    headers: {
      'Content-Type': row.content_type,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const voter = cookieValue(request, 'voter');
    const effectiveVoter = voter || crypto.randomUUID();
    const newVoterCookie = voter ? null : setCookie('voter', effectiveVoter, 365 * 24 * 60 * 60);

    try {
      let response;
      if (url.pathname.startsWith('/api/')) {
        if (request.method === 'OPTIONS') response = new Response(null, { status: 204 });
        else response = await handleApi(request, env, url, effectiveVoter);
      } else if (url.pathname.startsWith('/uploads/')) {
        response = request.method === 'GET' ? await handleImage(request, url, env) : new Response('Method not allowed', { status: 405 });
      } else if (env.ASSETS) {
        response = await env.ASSETS.fetch(request);
      } else {
        response = new Response('Not found', { status: 404 });
      }
      return secure(response, newVoterCookie);
    } catch (error) {
      console.error('Request failed:', error);
      return secure(json({ error: 'Request failed. Check the Cloudflare Worker logs.' }, 500), newVoterCookie);
    }
  }
};