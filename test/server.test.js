import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';

test('list edits, validation, origin restrictions, and persistence', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'blog-list-'));
  let server;
  let url;
  async function start() {
    server = createApp(dir);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port;
  }
  function stop() { return new Promise(resolve => server.close(resolve)); }
  t.after(async () => { await stop(); await rm(dir, { recursive: true, force: true }); });
  await start();
  function request(method, suffix = '', data, headers = {}) {
    return fetch(url + '/api/items' + suffix, {
      method, headers: { 'Content-Type': 'application/json', origin: url, ...headers },
      body: JSON.stringify(data),
    });
  }
  assert.deepEqual(await (await request('GET')).json(), { items: [] });
  const first = (await (await request('POST', '', { text: ' First ', author: 'A Writer', url: 'https://example.org/story' })).json()).items[0];
  assert.equal(first.text, 'First');
  assert.equal(first.author, 'A Writer');
  assert.equal(first.url, 'https://example.org/story');
  assert.equal((await request('POST', '', { text: 'Bad', url: 'javascript:void(0)' })).status, 400);
  assert.equal(first.read, false);
  assert.equal(first.list, 'reading');
  const rows = (await (await request('POST', '', { text: 'Second', list: 'listening' })).json()).items;
  assert.deepEqual(rows.map(row => row.text), ['Second', 'First']);
  assert.equal(rows[0].list, 'listening');
  assert.equal((await request('POST', '', { text: 'Third', list: 'other' })).status, 400);
  const path = '/' + first.id;
  assert.equal((await request('PATCH', path, { text: 'Edited', read: true })).status, 200);
  assert.equal((await request('PATCH', path, { read: 'false' })).status, 400);
  assert.equal((await request('POST', '', { text: ' ' })).status, 400);
  assert.equal((await request('DELETE', path, undefined, { origin: 'https://elsewhere.example' })).status, 403);
  await stop();
  await start();
  assert.deepEqual((await (await request('GET')).json()).items[1], { ...first, text: 'Edited', read: true });
  assert.deepEqual((await (await request('DELETE', path)).json()).items, [rows[0]]);
  assert.equal((await request('DELETE', path)).status, 404);
  assert.equal((await fetch(url + '/server.js')).status, 404);
});
