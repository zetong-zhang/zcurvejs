'use strict';

// The parameters of a sequence and of a stretch of it, over HTTP and in the page.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { createServer } = require('../server');

let server;
let base;

async function open(sequence) {
  const response = await fetch(base + '/api/open', {
    method: 'POST',
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: sequence
  });
  const meta = await response.json();
  return meta.id;
}

async function parameters(id, extra = {}) {
  const response = await fetch(base + '/api/parameters', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, ...extra })
  });
  return { status: response.status, body: await response.json() };
}

describe('the parameters of a stretch', () => {
  it('reports x, y and z of the whole sequence', async () => {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    try {
      const id = await open('AAAACCCC');
      const { status, body } = await parameters(id);
      assert.equal(status, 200);
      assert.equal(body.start, 0);
      assert.equal(body.end, 8);
      assert.equal(body.total, 8);
      assert.equal(body.counts.A, 4);
      assert.equal(body.counts.C, 4);
      // four A and four C: x = 0, y = 8, z = 0
      assert.equal((body.counts.A + body.counts.G) - (body.counts.C + body.counts.T), 0);
      assert.equal((body.counts.A + body.counts.C) - (body.counts.G + body.counts.T), 8);
      assert.equal((body.counts.A + body.counts.T) - (body.counts.G + body.counts.C), 0);

      const part = await parameters(id, { start: 0, end: 4 });
      assert.equal(part.body.counts.A, 4);
      assert.equal(part.body.counts.C, 0);
      assert.equal(part.body.length, 4);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('clamps a stretch to the sequence', async () => {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    try {
      const id = await open('ACGTACGT');
      const { body } = await parameters(id, { start: -5, end: 999 });
      assert.equal(body.start, 0);
      assert.equal(body.end, 8);
      assert.equal(body.length, 8);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
