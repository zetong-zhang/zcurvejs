'use strict';

// The database plot: the binned profile must agree with the core on a decoded
// sequence, window or not, gaps or not.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { after, before, describe, it } = require('node:test');

const zcurvejs = require('..');
const { createServer } = require('../server');
const { compositionOfRanges } = require('../server/fasta');
const islandCache = require('../server/island-cache');
const cpgProfile = require('../web/cpg-profile');

const LENGTH = 4000;
const GAP = [1200, 1299];
const CDS = Array.from({ length: 100 }, (_, index) => ({
  key: 'c',
  replicon: 0,
  strand: index < 50 ? -1 : 1,
  intervals: [[index * 38 + 10, index * 38 + 80]],
  qualifiers: { locus_tag: 'cds' + index }
}));

function makeSequence() {
  const codes = 'ACGT';
  let seed = 11;
  const bases = [];
  for (let i = 0; i < LENGTH; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    if (i >= GAP[0] && i <= GAP[1]) bases.push('N');
    else bases.push(codes[seed % 4]);
  }
  return bases.join('');
}

function pack(sequence) {
  const bytes = [];
  let pending = 0;
  let bits = 0;
  for (const base of sequence) {
    const code = { A: 0, C: 1, G: 2, T: 3 }[base];
    if (code === undefined) continue;
    pending = (pending << 2) | code;
    bits += 2;
    if (bits === 8) {
      bytes.push(pending);
      pending = 0;
      bits = 0;
    }
  }
  if (bits > 0) bytes.push(pending << (8 - bits));
  return Buffer.from(bytes);
}

function expected(sequence, component, start, end, prime = false) {
  const curve = zcurvejs.zcurve(sequence, component, prime);
  let low = Infinity;
  let high = -Infinity;
  for (let i = start; i < end; i++) {
    if (curve[i] < low) low = curve[i];
    if (curve[i] > high) high = curve[i];
  }
  return { low, high };
}

const SEQUENCE = makeSequence();
let root;
let server;
let base;

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-db-plot-'));
  fs.mkdirSync(path.join(root, 'genomes'));
  fs.writeFileSync(path.join(root, 'genomes', 'GCF_TEST.1.seq'), pack(SEQUENCE));
  fs.writeFileSync(
    path.join(root, 'genomes', 'GCF_TEST.1.json.gz'),
    zlib.gzipSync(
      JSON.stringify({
        accession: 'GCF_TEST.1',
        length: LENGTH,
        gaps: [GAP],
        replicons: [
          { name: 'NC_TEST.1', offset: 0, length: LENGTH, topology: 'circular' }
        ],
        features: CDS
      })
    )
  );
  fs.writeFileSync(
    path.join(root, 'index.json.gz'),
    zlib.gzipSync(
      JSON.stringify([
        {
          accession: 'GCF_TEST.1',
          organism: 'Test organism',
          species: 'Test organism',
          kingdom: 'bacteria',
          length: LENGTH,
          gc: 50,
          features: 10,
          replicons: 1,
          level: 'complete',
          grade: 'A',
          typeStrain: false,
          release: '2026-01-01'
        }
      ])
    )
  );
  process.env.ZCURVE_DB = root;
  delete require.cache[require.resolve('../server/database')];

  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.ZCURVE_DB;
});

async function plot(body) {
  const response = await fetch(base + '/api/database/plot', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

describe('database plot', () => {
  it('bins the whole genome like the core does', async () => {
    const { status, body } = await plot({ accession: 'GCF_TEST.1', component: 0, width: 100 });
    assert.equal(status, 200);
    // one point per column boundary: 100 columns, 101 points
    assert.equal(body.columns, 101);
    assert.equal(body.length, LENGTH);

    const want = expected(SEQUENCE, 0, 0, LENGTH);
    assert.equal(body.stats.min, want.low);
    assert.equal(body.stats.max, want.high);
  });

  it('bins a window like the core does', async () => {
    const start = 800;
    const end = 2400;
    const { body } = await plot({ accession: 'GCF_TEST.1', component: 2, start, end, width: 60 });
    const want = expected(SEQUENCE, 2, start, end);
    assert.equal(body.stats.min, want.low);
    assert.equal(body.stats.max, want.high);
  });

  it('keeps the running sums across a gap', async () => {
    const { body } = await plot({ accession: 'GCF_TEST.1', component: 0, width: 40 });
    const curve = zcurvejs.zcurve(SEQUENCE, 0);
    assert.equal(body.sample[body.columns - 1], curve[curve.length - 1]);
  });

  it('draws every composition curve from a rotated replicon origin', async () => {
    const rotation = 1000;
    const rotated = SEQUENCE.slice(rotation) + SEQUENCE.slice(0, rotation);
    for (const [component, prime] of [[0, false], [1, false], [2, true], [3, false], [4, false]]) {
      const { status, body } = await plot({
        accession: 'GCF_TEST.1',
        component,
        prime,
        replicon: 'NC_TEST.1',
        rotation,
        start: 0,
        end: LENGTH,
        width: 80
      });
      assert.equal(status, 200);
      assert.equal(body.length, LENGTH);
      assert.equal(body.start, 0);
      assert.equal(body.end, LENGTH);
      const want = expected(rotated, component, 0, LENGTH, prime);
      assert.ok(Math.abs(body.stats.min - want.low) < 1e-6);
      assert.ok(Math.abs(body.stats.max - want.high) < 1e-6);
    }
  });

  it('bins CDS Skew from the stored annotations', async () => {
    const { status, body } = await plot({
      accession: 'GCF_TEST.1',
      component: 5,
      replicon: 'NC_TEST.1',
      width: 40
    });
    assert.equal(status, 200);
    assert.equal(body.strategy, 'cds');
    assert.equal(body.columns, 41);
    assert.equal(body.length, LENGTH);
    assert.ok(body.stats.min < 0);
    assert.ok(body.stats.max > body.stats.min);
  });

  it('bins the cumulative CpG profile', async () => {
    const { status, body } = await plot({
      accession: 'GCF_TEST.1',
      component: 6,
      start: 0,
      end: LENGTH,
      baseline: 0,
      primeStart: 0,
      primeEnd: LENGTH,
      prime: false,
      width: 40
    });
    assert.equal(status, 200);
    assert.equal(body.strategy, 'cpg');
    assert.equal(body.columns, 41);
    assert.ok(Number.isFinite(body.stats.min));
    assert.ok(Number.isFinite(body.stats.max));
  });

  it('rotates CDS Skew and the CpG Profile with the composition curves', async () => {
    const rotation = 1000;
    const rotated = SEQUENCE.slice(rotation) + SEQUENCE.slice(0, rotation);
    const cds = await plot({
      accession: 'GCF_TEST.1',
      component: 5,
      replicon: 'NC_TEST.1',
      rotation,
      start: 0,
      end: LENGTH,
      width: 60
    });
    assert.equal(cds.status, 200);
    assert.equal(cds.body.length, LENGTH);
    assert.equal(cds.body.start, 0);
    assert.equal(cds.body.end, LENGTH);

    const cpg = await plot({
      accession: 'GCF_TEST.1',
      component: 6,
      prime: true,
      replicon: 'NC_TEST.1',
      rotation,
      start: 0,
      end: LENGTH,
      width: 60
    });
    const profile = cpgProfile.curve(rotated, true);
    assert.equal(cpg.status, 200);
    assert.equal(cpg.body.length, LENGTH);
    assert.ok(
      Math.abs(cpg.body.sample[cpg.body.sample.length - 1] - profile[profile.length - 1]) < 1e-6
    );
  });

  it('finds only rising CpG Profile islands', async () => {
    const response = await fetch(
      base + '/api/database/cpg-islands/GCF_TEST.1?' +
      'replicon=NC_TEST.1&window=500&sigma=3&minR=0.5'
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.calibrated, true);
    assert.equal(body.chosen.window, 500);
    assert.ok(Array.isArray(body.segments));
    assert.ok(body.segments.length > 0);
    for (const island of body.islands) {
      assert.equal(island.kind, 'CpG-rich');
      assert.ok(island.slope > 0);
    }
  });

  it('caps the CpG window for sequences shorter than the genome-scale default', async () => {
    const response = await fetch(
      base + '/api/database/cpg-islands/GCF_TEST.1?' +
      'replicon=NC_TEST.1&window=20000&sigma=3&minR=0.5'
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.calibrated, true);
    assert.equal(body.chosen.window, LENGTH / 4);
    assert.ok(Array.isArray(body.islands));
  });

  it('adds the GC content of cached GC Profile islands', async () => {
    islandCache.put(root, 'GCF_TEST.1', 'NC_TEST.1', {
      length: LENGTH,
      policy: 'plotter-defaults-v3',
      chosen: { window: 20000, sigma: 3, minR: 0.97, count: 1 },
      islands: [
        {
          kind: 'GC-rich',
          start: 3800,
          end: 4200,
          length: 200,
          slope: 0.1
        }
      ]
    });
    const response = await fetch(
      base + '/api/database/islands/GCF_TEST.1?replicon=NC_TEST.1'
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.replicon, 'NC_TEST.1');
    assert.equal(body.islands.length, 1);
    const expected = compositionOfRanges(Buffer.from(SEQUENCE), [
      [3800, LENGTH],
      [0, 200]
    ]);
    assert.equal(body.islands[0].gc, expected.gc);
    assert.equal(body.islands[0].gcSkew, expected.gcSkew);
    assert.equal(body.islands[0].atSkew, expected.atSkew);
    assert.deepEqual(
      body.segments.map((segment) => [segment.start, segment.end]),
      [[0, 200], [200, 3800], [3800, 4000]]
    );
    const firstSegment = compositionOfRanges(Buffer.from(SEQUENCE), [[0, 200]]);
    assert.equal(body.segments[0].gc, firstSegment.gc);
  });

  it('answers 404 for an unknown accession', async () => {
    const { status } = await plot({ accession: 'GCF_NOPE.1' });
    assert.equal(status, 404);
  });

  it('requires an accession', async () => {
    const { status, body } = await plot({});
    assert.equal(status, 400);
    assert.match(body.error, /accession/);
  });

  it('rejects a GET', async () => {
    const response = await fetch(base + '/api/database/plot');
    assert.equal(response.status, 405);
  });
});
