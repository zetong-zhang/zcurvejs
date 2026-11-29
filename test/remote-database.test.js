'use strict';

// Remote database mode: the local server forwards the database API to a
// ZCURVEDB host while keeping the browser on one origin.

const assert = require('node:assert/strict');
const http = require('node:http');
const { after, before, describe, it } = require('node:test');

const { createServer } = require('../server');
const {
  DEFAULT_DATABASE_URL,
  normalizeDatabaseUrl
} = require('../server/remote-database');

let remote;
let local;
let remoteBase;
let localBase;
const calls = [];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

before(async () => {
  remote = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const body = await readBody(req);
    calls.push({ method: req.method, path: url.pathname, query: url.search, body });

    if (url.pathname === '/zcurve/api/database/drop') {
      req.socket.destroy();
      return;
    }
    if (url.pathname === '/zcurve/api/database/sequence/ACC') {
      const data = Buffer.from([1, 2, 3, 4]);
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': data.length,
        'content-disposition': 'attachment; filename="ACC.bin"'
      });
      res.end(data);
      return;
    }

    const status = url.pathname.endsWith('/missing') ? 404 : 200;
    const value = {
      configured: true,
      source: 'remote',
      method: req.method,
      path: url.pathname,
      query: url.search,
      body: body ? JSON.parse(body) : null
    };
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  });
  await new Promise((resolve) => remote.listen(0, '127.0.0.1', resolve));
  remoteBase = 'http://127.0.0.1:' + remote.address().port + '/zcurve';

  local = createServer({ databaseUrl: remoteBase });
  await new Promise((resolve) => local.listen(0, '127.0.0.1', resolve));
  localBase = 'http://127.0.0.1:' + local.address().port;
});

after(async () => {
  local.closeAllConnections();
  remote.closeAllConnections();
  await Promise.all([
    new Promise((resolve) => local.close(resolve)),
    new Promise((resolve) => remote.close(resolve))
  ]);
});

describe('remote database URLs', () => {
  it('uses the hosted ZCURVEDB by default and recognises the local switch', () => {
    assert.equal(DEFAULT_DATABASE_URL, 'https://tubic.tju.edu.cn/zcurve');
    assert.equal(normalizeDatabaseUrl(), DEFAULT_DATABASE_URL);
    assert.equal(normalizeDatabaseUrl('https://host.example/zcurve/'), 'https://host.example/zcurve');
    assert.equal(normalizeDatabaseUrl('LOCAL'), null);
    assert.throws(() => normalizeDatabaseUrl('file:///tmp/database'), /http\(s\) URL/);
  });
});

describe('remote database requests', () => {
  it('forwards status and search requests with their query', async () => {
    const status = await fetch(localBase + '/api/database');
    assert.equal(status.status, 200);
    assert.equal((await status.json()).source, 'remote');

    const search = await fetch(localBase + '/api/database/search?q=coli&page=2');
    const body = await search.json();
    assert.equal(body.path, '/zcurve/api/database/search');
    assert.equal(body.query, '?q=coli&page=2');
  });

  it('forwards a JSON POST and its body', async () => {
    const response = await fetch(localBase + '/api/database/plot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accession: 'ACC', component: 1 })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.method, 'POST');
    assert.deepEqual(body.body, { accession: 'ACC', component: 1 });
  });

  it('streams binary downloads and response headers', async () => {
    const response = await fetch(localBase + '/api/database/sequence/ACC');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.match(response.headers.get('content-disposition'), /ACC\.bin/);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3, 4]);
  });

  it('preserves remote errors and reports an unreachable remote', async () => {
    const missing = await fetch(localBase + '/api/database/missing');
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).source, 'remote');

    const failed = await fetch(localBase + '/api/database/drop');
    assert.equal(failed.status, 502);
    assert.match((await failed.json()).error, /remote ZCURVEDB database/);
  });

  it('does not proxy unrelated local API routes', async () => {
    const response = await fetch(localBase + '/api/health');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.name, 'ZCURVEDB');
    assert.equal(body.source, undefined);
  });
});
