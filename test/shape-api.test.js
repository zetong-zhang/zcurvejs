'use strict';

// The shape endpoint: what a chromosome's MK Disparity curve looks like, and when
// the question is not worth asking.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { after, before, describe, it } = require('node:test');

const { createServer } = require('../server');

const RECORDS = [
  {
    accession: 'GCF_900000001.1',
    organism: 'V-shape test bacterium',
    species: 'Testus vee',
    kingdom: 'bacteria',
    group: 'bacteria',
    length: 8000,
    gc: 50,
    features: 10,
    replicons: 1,
    level: 'complete',
    grade: 'A',
    typeStrain: false,
    release: '2026-01-01'
  },
  {
    accession: 'GCF_900000002.1',
    organism: 'Eukaryote test organism',
    species: 'Testus euk',
    kingdom: 'eukaryota',
    group: 'animals',
    length: 8000,
    gc: 50,
    features: 10,
    replicons: 1,
    level: 'complete',
    grade: 'A',
    typeStrain: false,
    release: '2026-01-01'
  },
  {
    accession: 'GCF_900000003.1',
    organism: 'Multi replicon test bacterium',
    species: 'Testus duo',
    kingdom: 'bacteria',
    group: 'bacteria',
    length: 8000,
    gc: 50,
    features: 10,
    replicons: 3,
    level: 'complete',
    grade: 'A',
    typeStrain: false,
    release: '2026-01-01'
  },
  {
    accession: 'GCF_900000004.1',
    organism: 'CDS skew fallback test bacterium',
    species: 'Testus cds',
    kingdom: 'bacteria',
    group: 'bacteria',
    length: 20000,
    gc: 50,
    features: 200,
    replicons: 1,
    level: 'complete',
    grade: 'A',
    typeStrain: false,
    release: '2026-01-01'
  }
];

// A=0 C=1 G=2 T=3, four bases per byte, high bits first
function pack(sequence) {
  const codes = { A: 0, C: 1, G: 2, T: 3 };
  const bytes = Buffer.alloc(Math.ceil(sequence.length / 4));
  for (let i = 0; i < sequence.length; i++) {
    const code = codes[sequence[i]] ?? 0;
    bytes[i >> 2] |= code << (6 - 2 * (i & 3));
  }
  return bytes;
}

function writeGenome(root, accession, sequence, replicons, repliconTypes, features = []) {
  fs.writeFileSync(path.join(root, 'genomes', accession + '.seq'), pack(sequence));
  const detail = {
    accession,
    length: sequence.length,
    gaps: [],
    replicons,
    features,
    featureBreakdown: { genes: 0, cdss: 0, sources: replicons.length }
  };
  fs.writeFileSync(
    path.join(root, 'genomes', accession + '.json.gz'),
    zlib.gzipSync(JSON.stringify({ ...detail, repliconTypes }))
  );
  if (repliconTypes) {
    fs.writeFileSync(
      path.join(root, 'genomes', accession + '.meta.json'),
      JSON.stringify({ ...detail, repliconTypes })
    );
  }
}

// a V on MK Disparity: A adds one and T subtracts one, so the series climbs to
// the middle and falls back. GC Disparity is flat on this sequence, which makes
// the test fail if the endpoint ever substitutes another component.
function vSequence(length = 8000) {
  const half = length / 2;
  return 'A'.repeat(half) + 'T'.repeat(half);
}

let root;
let server;
let base;

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-shape-'));
  fs.writeFileSync(path.join(root, 'index.json.gz'), zlib.gzipSync(JSON.stringify(RECORDS)));
  fs.mkdirSync(path.join(root, 'genomes'));

  const sequence = vSequence();
  writeGenome(root, 'GCF_900000001.1', sequence, [
    { name: 'NC_900001.1', offset: 0, length: sequence.length, topology: 'circular' }
  ]);
  writeGenome(root, 'GCF_900000002.1', sequence, [
    { name: 'NC_900002.1', offset: 0, length: sequence.length, topology: 'circular' }
  ]);
  writeGenome(
    root,
    'GCF_900000003.1',
    vSequence(4000) + 'GC'.repeat(1000) + 'AT'.repeat(1000),
    [
      { name: 'NC_900003.1', offset: 0, length: 4000, topology: 'circular' },
      { name: 'NC_900003.2', offset: 4000, length: 2000, topology: 'circular' },
      { name: 'NC_900003.3', offset: 6000, length: 2000, topology: 'circular' }
    ],
    [
      {
        refseq_accession: 'NC_900003.1',
        assigned_molecule_location_type: 'Chromosome',
        role: 'assembled-molecule'
      },
      {
        refseq_accession: 'NC_900003.2',
        assigned_molecule_location_type: 'Chromosome',
        role: 'assembled-molecule',
        sort_order: 2
      },
      {
        refseq_accession: 'NC_900003.3',
        assigned_molecule_location_type: 'Plasmid',
        role: 'assembled-molecule',
        sort_order: 3
      }
    ]
  );
  writeGenome(
    root,
    'GCF_900000004.1',
    'ACGT'.repeat(5000),
    [{ name: 'NC_900004.1', offset: 0, length: 20000, topology: 'circular' }],
    null,
    Array.from({ length: 200 }, (_, index) => ({
      key: 'c',
      replicon: 0,
      strand: index < 100 ? -1 : 1,
      intervals: [[index * 90 + 10, index * 90 + 80]],
      qualifiers: { locus_tag: 'CDS' + String(index + 1).padStart(4, '0') }
    }))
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

async function shapeOf(accession) {
  const response = await fetch(base + '/api/database/shape', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accession })
  });
  return { status: response.status, body: await response.json() };
}

describe('the shape endpoint', () => {
  it('reads a V from a single circular prokaryotic chromosome', async () => {
    const { status, body } = await shapeOf('GCF_900000001.1');
    assert.equal(status, 200);
    assert.equal(body.applicable, true);
    assert.equal(body.vType, 'Full-V');
    assert.equal(body.shape, 'V');
    assert.equal(body.runs, 2);
    assert.equal(body.component, 1);
    assert.equal(body.replicon, 'NC_900001.1');
    assert.ok(body.quality > 0.9);
    const chromosome = body.chromosomes[0];
    assert.ok(chromosome.ryMkCorrelation > 0);
    assert.equal(chromosome.pointSource, 'MK');
    assert.equal(chromosome.pORI, chromosome.MK.trough);
    assert.equal(chromosome.pTER, chromosome.MK.peak);
    assert.equal(body.pORI, chromosome.pORI);
    assert.equal(body.pTER, chromosome.pTER);
    assert.equal(body.pointSource, 'MK');
    assert.ok(body.ryMkCorrelation > 0);
  });

  it('refuses a eukaryote and says why', async () => {
    const { body } = await shapeOf('GCF_900000002.1');
    assert.equal(body.applicable, false);
    assert.match(body.reason, /prokaryotic/);
    assert.equal(body.shape, undefined);
  });

  it('reads primary and secondary chromosomes and excludes the plasmid', async () => {
    const { body } = await shapeOf('GCF_900000003.1');
    assert.equal(body.applicable, true);
    assert.equal(body.vType, 'Mixed');
    assert.deepEqual(
      body.chromosomes.map(({ name, role, vType }) => ({ name, role, vType })),
      [
        { name: 'NC_900003.1', role: 'primary', vType: 'Full-V' },
        { name: 'NC_900003.2', role: 'secondary', vType: 'Neither' }
      ]
    );
    assert.equal(body.chromosomes[0].pointSource, 'MK');
    assert.ok(body.chromosomes[0].ryMkCorrelation > 0);
    assert.equal(body.chromosomes[1].pointSource, null);
    assert.deepEqual(body.excluded, [
      {
        name: 'NC_900003.3',
        type: 'Plasmid',
        role: 'assembled-molecule',
        topology: 'circular'
      }
    ]);
  });

  it('uses CDS skew when neither RY nor MK is V-shaped', async () => {
    const { status, body } = await shapeOf('GCF_900000004.1');
    assert.equal(status, 200);
    assert.equal(body.applicable, true);
    assert.equal(body.vType, 'CDS-V');
    assert.equal(body.pointSource, 'CDS');
    assert.ok(Number.isInteger(body.pORI));
    assert.ok(Number.isInteger(body.pTER));
    assert.equal(body.chromosomes[0].CDS.shape, 'V');
    assert.ok(body.chromosomes[0].CDS.quality > 0.99);
  });

  it('404s on an unknown accession', async () => {
    const { status } = await shapeOf('GCF_000000000.0');
    assert.equal(status, 404);
  });

  it('rejects a GET', async () => {
    const response = await fetch(base + '/api/database/shape');
    assert.equal(response.status, 405);
  });
});
