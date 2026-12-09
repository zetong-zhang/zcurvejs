'use strict';

// The database endpoints over HTTP, against a temporary index.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { after, before, describe, it } = require('node:test');

const { createServer } = require('../server');

const RECORDS = [
  {
    accession: 'GCF_000005845.2',
    organism: 'Escherichia coli str. K-12 substr. MG1655',
    species: 'Escherichia coli',
    kingdom: 'bacteria',
    length: 4641652,
    gc: 50.79,
    features: 8955,
    replicons: 1,
    level: 'complete',
    grade: 'A',
    typeStrain: false,
    release: '2013-09-26'
  },
  {
    accession: 'GCF_000009965.1',
    organism: 'Thermococcus kodakarensis KOD1',
    species: 'Thermococcus kodakarensis',
    kingdom: 'archaea',
    length: 2088737,
    gc: 52,
    features: 4666,
    replicons: 1,
    level: 'complete',
    grade: 'A',
    typeStrain: true,
    release: '2019-12-04'
  }
];

let root;
let server;
let base;

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-db-api-'));
  fs.writeFileSync(path.join(root, 'index.json.gz'), zlib.gzipSync(JSON.stringify(RECORDS)));
  fs.writeFileSync(
    path.join(root, 'lineage.json.gz'),
    zlib.gzipSync(JSON.stringify({
      'GCF_000009965.1': [
        'cellular organisms',
        'Archaea',
        'Thermoproteati',
        'Thermococcota',
        'Thermococci',
        'Thermococcales',
        'Thermococcaceae',
        'Thermococcus',
        'Thermococcus kodakarensis'
      ]
    }))
  );
  fs.writeFileSync(
    path.join(root, 'vshape.json.gz'),
    zlib.gzipSync(JSON.stringify({
      records: {
        'GCF_000005845.2': { vShape: true, vType: 'MK-V' },
        'GCF_000009965.1': { vShape: false, vType: 'Neither' }
      }
    }))
  );
  fs.mkdirSync(path.join(root, 'genbank-origins'));
  fs.writeFileSync(
    path.join(root, 'genbank-origins', 'index.json.gz'),
    zlib.gzipSync(
      JSON.stringify({
        version: 1,
        source: 'NCBI GenBank/RefSeq',
        feature: 'rep_origin',
        scope: 'bacteriophages',
        records: {
          'NC_006624.1': {
            replicon: 'NC_006624.1',
            accession: 'NC_006624.1',
            organism: 'Thermococcus kodakarensis KOD1',
            host: '',
            origins: [{ start: 101, end: 200 }]
          }
        }
      })
    )
  );

  // one genome on disk, with two replicons and one gap run
  fs.mkdirSync(path.join(root, 'genomes'));
  fs.writeFileSync(path.join(root, 'genomes', 'GCF_000009965.1.seq'), Buffer.alloc(522185));
  fs.writeFileSync(
    path.join(root, 'genomes', 'GCF_000009965.1.json.gz'),
    zlib.gzipSync(
      JSON.stringify({
        accession: 'GCF_000009965.1',
        length: 2088737,
        gaps: [[1000, 1099]],
        replicons: [
          { name: 'NC_006624.1', offset: 0, length: 2088737, topology: 'circular' },
          { name: 'NC_006625.1', offset: 2088737, length: 1, topology: 'linear' }
        ],
        features: [
          // a gene annotated either side of the circular junction, and one that
          // sits in the middle: the first must not become a whole-genome box
          {
            key: 'g',
            strand: -1,
            intervals: [[2088700, 2088737], [1, 40]],
            qualifiers: { locus_tag: 'TK0001', gene: 'wrapped' },
            replicon: 0
          },
          {
            key: 'g',
            strand: 1,
            intervals: [[1000, 1300]],
            qualifiers: { locus_tag: 'TK0002', gene: 'plain' },
            replicon: 0
          }
        ]
      })
    )
  );
  process.env.ZCURVE_DB = root;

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

describe('database endpoints', () => {
  it('serves the status', async () => {
    const response = await fetch(base + '/api/database');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.configured, true);
    assert.equal(body.genomes, 2);
    assert.deepEqual(body.vShape.byType, { 'MK-V': 1, 'Neither': 1 });
  });

  it('searches with query parameters', async () => {
    const response = await fetch(base + '/api/database/search?q=coli&pageSize=5');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.total, 1);
    assert.equal(body.items[0].accession, 'GCF_000005845.2');
  });

  it('searches complete taxonomic lineages', async () => {
    const response = await fetch(base + '/api/database/search?q=thermococcota');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.total, 1);
    assert.equal(body.items[0].accession, 'GCF_000009965.1');
  });

  it('filters by kingdom', async () => {
    const response = await fetch(base + '/api/database/search?kingdom=archaea');
    const body = await response.json();
    assert.equal(body.total, 1);
    assert.equal(body.items[0].organism, 'Thermococcus kodakarensis KOD1');
  });

  it('filters by the stored V-shape result', async () => {
    const response = await fetch(base + '/api/database/search?vShape=yes');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.total, 1);
    assert.equal(body.items[0].accession, 'GCF_000005845.2');
    assert.equal(body.items[0].vShape, true);
    assert.equal(body.items[0].vType, 'MK-V');
  });

  it('returns one genome', async () => {
    const response = await fetch(base + '/api/database/genome/GCF_000009965.1');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.length, 2088737);
    assert.equal(body.lineage.at(-1), 'Thermococcus kodakarensis');
    assert.equal(body.typeStrain, true);
    assert.equal(body.vShape, false);
    assert.equal(body.vType, 'Neither');
    assert.equal(body.genbankOrigins.source, 'NCBI GenBank/RefSeq');
    assert.equal(body.genbankOrigins.replicons[0].origins.length, 1);
  });

  // the page opens a genome from a list row, which carries neither of these:
  // the detail response must, or the page draws one replicon named after the
  // accession until it is reloaded
  it('carries the parts the detail page needs', async () => {
    const response = await fetch(base + '/api/database/genome/GCF_000009965.1');
    const body = await response.json();
    assert.ok(Array.isArray(body.repliconTable), 'repliconTable is an array');
    assert.equal(body.repliconTable.length, 2);
    assert.equal(body.repliconTable[0].name, 'NC_006624.1');
    assert.equal(body.repliconTable[1].offset, 2088737);
    assert.deepEqual(body.gaps, [[1000, 1099]]);
    // no curated origins beside this store: the field is null, never a guess
    assert.equal(body.doric, null);
    assert.equal(body.orifinderarch, null);
    assert.equal(body.genbankOrigins.replicons[0].name, 'NC_006624.1');
  });

  // a gene across the circular junction used to be sent as one span from base 0
  // to the end of the molecule, which the track drew as a box over everything
  it('sends a wrapping gene as its own segments', async () => {
    const response = await fetch(base + '/api/database/features/GCF_000009965.1');
    const body = await response.json();
    assert.equal(response.status, 200);
    const wrapped = body.features.find((feature) => feature.label === 'wrapped');
    const plain = body.features.find((feature) => feature.label === 'plain');
    assert.deepEqual(wrapped.segments, [
      [0, 40],
      [2088699, 2088737]
    ]);
    assert.deepEqual(plain.segments, [[999, 1300]]);
  });

  it('404s on an unknown accession', async () => {
    const response = await fetch(base + '/api/database/genome/GCF_000000000.0');
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.match(body.error, /no genome/);
  });

  it('rejects a write', async () => {
    const response = await fetch(base + '/api/database/search', { method: 'POST' });
    assert.equal(response.status, 405);
  });
});
