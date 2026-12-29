import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const publicDir = fileURLToPath(new URL('./public', import.meta.url));
const mime = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
}));

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function body(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    fail(415, 'Send application/json.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 65536) fail(413, 'Request is too large.');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString()); }
  catch { fail(400, 'Invalid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'Expected an object.');
  return value;
}

function checkOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Cross-origin request denied.');
  if (req.headers.origin !== undefined) {
    const host = req.headers.host;
    if (![ `https://${host}`, `http://${host}` ].includes(req.headers.origin)) {
      fail(403, 'Cross-origin request denied.');
    }
  }
}

export function createApp(dataDir) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(resolve(dataDir, 'items.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS items (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
    text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0)`);
  if (!db.prepare('PRAGMA table_info(items)').all().some(column => column.name === 'list')) {
    db.exec("ALTER TABLE items ADD COLUMN list TEXT NOT NULL DEFAULT 'reading' CHECK(list IN ('reading', 'listening'))");
  }
  const columns = db.prepare('PRAGMA table_info(items)').all();
  for (const field of ['author', 'url']) {
    if (!columns.some(column => column.name === field)) db.exec(`ALTER TABLE items ADD COLUMN ${field} TEXT`);
  }
  const list = db.prepare('SELECT id, text, read, list, author, url FROM items ORDER BY seq DESC');
  const add = db.prepare('INSERT INTO items(id,text,list,author,url) VALUES(?,?,?,?,?)');
  const edit = db.prepare('UPDATE items SET text=coalesce(?,text), read=coalesce(?,read) WHERE id=?');
  const remove = db.prepare('DELETE FROM items WHERE id=?');

  const server = createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path.startsWith('/api/')) {
        const match = /^\/api\/items(?:\/([a-zA-Z0-9-]+))?$/.exec(path);
        if (!match) fail(404, 'Unknown endpoint.');
        const id = match[1];
        const method = req.method;
        if (!(id ? ['PATCH', 'DELETE'] : ['GET', 'POST']).includes(method)) fail(405, 'Method unavailable.');
        if (method !== 'GET') checkOrigin(req);
        if (method === 'POST' || method === 'PATCH') {
          const data = await body(req);
          const keys = Object.keys(data);
          const allowed = id ? ['text', 'read'] : ['text', 'list', 'author', 'url'];
          if (!keys.length || keys.some(key => !allowed.includes(key))) fail(400, 'Invalid fields.');
          if (!id && !('text' in data)) fail(400, 'Enter some text.');
          if ('list' in data && !['reading', 'listening'].includes(data.list)) fail(400, 'Invalid list.');
          if ('text' in data && (typeof data.text !== 'string' || !data.text.trim())) fail(400, 'Enter some text.');
          if ('read' in data && typeof data.read !== 'boolean') fail(400, 'Invalid read status.');
          if ('author' in data && (typeof data.author !== 'string' || !data.author.trim())) fail(400, 'Invalid author.');
          if ('url' in data && (typeof data.url !== 'string' || !URL.canParse(data.url) ||
              !['https:', 'http:'].includes(new URL(data.url).protocol))) fail(400, 'Invalid URL.');
          const text = data.text?.trim() ?? null;
          if (id) {
            if (!edit.run(text, 'read' in data ? Number(data.read) : null, id).changes) fail(404, 'Item missing.');
          } else add.run(randomUUID(), text, data.list ?? 'reading', data.author?.trim() ?? null, data.url ?? null);
        }
        if (method === 'DELETE' && !remove.run(id).changes) fail(404, 'Item missing.');
        return json(200, { items: list.all().map(item => ({ ...item, read: Boolean(item.read) })) });
      }
      if (!['GET', 'HEAD'].includes(req.method)) fail(405, 'Method unavailable.');
      if (path === '/5' || path === '/5/') {
        res.writeHead(308, { Location: '/' });
        return res.end();
      }
      let decoded;
      try { decoded = decodeURIComponent(path); } catch { fail(400, 'Invalid path.'); }
      const file = resolve(publicDir, '.' + (decoded === '/' ? '/index.html' : decoded));
      const type = mime.get(extname(file));
      if (!file.startsWith(resolve(publicDir) + sep) || !type || decoded.includes('\0')) fail(404, 'File missing.');
      const content = await readFile(file);
      res.writeHead(200, { 'Content-Type': type });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (err) {
      const status = err.status || (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(err.code) ? 404 : 500);
      if (status === 500) console.error(err);
      json(status, { error: err.status ? err.message : status === 404 ? 'File missing.' : 'Server error.' });
    }
  });
  server.once('close', () => db.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createApp(process.env.DATA_DIR || fileURLToPath(new URL('./.local', import.meta.url)));
  server.listen(Number(process.env.PORT || 5187), '127.0.0.1', () => {
    console.log(`Listening at http://127.0.0.1:${server.address().port}`);
  });
}
