'use strict';

// Getting the data out: FASTA, GFF3 and CSV over HTTP.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { after, before, describe, it } = require('node:test');

const { createServer } = require('../server');

const accession = 'GCF_920000001.1';
const RECORD = {
  accession,
  organism: 'Export test bacterium',
  species: 'Testus export',
  kingdom: 'bacteria',
  group: 'bacteria',
  length: 260,
  gc: 50,
  features: 4,
  replicons: 1,
  level: 'complete',
  grade: 'A',
  typeStrain: false,
  release: '2026-01-01'
};

function pack(sequence) {
  const codes = { A: 0, C: 1, G: 2, T: 3 };
  const bytes = Buffer.alloc(Math.ceil(sequence.length / 4));
  for (let i = 0; i < sequence.length; i++) {
    bytes[i >> 2] |= (codes[sequence[i]] ?? 0) << (6 - 2 * (i & 3));
  }
  return bytes;
}

let root;
let server;
let base;
let sequence;

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-export-'));
  fs.writeFileSync(path.join(root, 'index.json.gz'), zlib.gzipSync(JSON.stringify([RECORD])));
  fs.writeFileSync(
    path.join(root, 'vshape.json.gz'),
    zlib.gzipSync(JSON.stringify({
      records: {
        [accession]: { vShape: true, vType: 'Full-V' }
      }
    }))
  );
  fs.mkdirSync(path.join(root, 'genomes'));

  // 260 bases: ACGT repeated, with a ten-base gap at 100..109 that the packed
  // file leaves out, which is what the store does
  sequence = 'ACGTTGCA'.repeat(33).slice(0, 260);
  const packedBases = sequence.slice(0, 100) + sequence.slice(110);
  fs.writeFileSync(path.join(root, 'genomes', accession + '.seq'), pack(packedBases));
  fs.writeFileSync(
    path.join(root, 'genomes', accession + '.json.gz'),
    zlib.gzipSync(
      JSON.stringify({
        accession,
        length: sequence.length,
        gaps: [[100, 109]],
        replicons: [{ name: 'NC_920000.1', offset: 0, length: sequence.length, topology: 'circular' }],
        features: [
          { key: 'c', strand: 1, intervals: [[1, 60]], qualifiers: { locus_tag: 'A', gene: 'a', product: 'first' }, replicon: 0 },
          { key: 'c', strand: -1, intervals: [[61, 120]], qualifiers: { locus_tag: 'B' }, replicon: 0 },
          { key: 'g', strand: 1, intervals: [[130, 200], [210, 240]], qualifiers: { locus_tag: 'C' }, replicon: 0 },
          { key: 's', strand: 1, intervals: [[1, 260]], qualifiers: {}, replicon: 0 }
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

describe('getting the data out', () => {
  it('writes a FASTA record per replicon, wrapped and with the gap as N', async () => {
    const response = await fetch(base + '/api/database/sequence/' + accession + '?format=fasta');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition'), new RegExp(accession + '\\.fasta'));
    const text = await response.text();
    const lines = text.trim().split('\n');
    assert.match(lines[0], /^>GCF_920000001\.1 Export test bacterium \| NC_920000\.1 circular 260 bp$/);
    const bases = lines.slice(1).join('');
    assert.equal(bases.length, 260);
    assert.equal(bases.slice(0, 100), sequence.slice(0, 100));
    assert.equal(bases.slice(100, 110), 'N'.repeat(10));
    assert.equal(bases.slice(110, 120), sequence.slice(110, 120));
    for (const line of lines.slice(1)) assert.ok(line.length <= 60);
  });

  it('writes one GFF3 row per interval, with the coordinates of the store', async () => {
    const response = await fetch(base + '/api/database/features/' + accession + '?format=gff3');
    assert.equal(response.status, 200);
    const text = await response.text();
    const rows = text.trim().split('\n');
    assert.equal(rows[0], '##gff-version 3');
    const body = rows.filter((row) => !row.startsWith('#'));
    assert.equal(body.length, 4); // three features, one with two intervals
    assert.equal(body[0].split('\t')[0], 'NC_920000.1');
    assert.equal(body[0].split('\t')[3], '1');
    assert.equal(body[0].split('\t')[4], '60');
    assert.equal(body[0].split('\t')[6], '+');
    assert.match(body[0], /locus_tag=A/);
    assert.equal(body[1].split('\t')[6], '-');
    // the spliced gene keeps one ID across its two rows
    const third = body[2].split('\t');
    const fourth = body[3].split('\t');
    assert.equal(third[8], fourth[8]);
    assert.equal(third[3], '130');
    assert.equal(fourth[3], '210');
  });

  it('writes the selected replicon from a rotated origin as FASTA', async () => {
    const response = await fetch(
      base + '/api/database/sequence/' + accession +
      '?format=fasta&replicon=NC_920000.1&rotation=100'
    );
    assert.equal(response.status, 200);
    const text = await response.text();
    const lines = text.trim().split('\n');
    assert.match(lines[0], /rotated; original base 101 is base 1/);
    const bases = lines.slice(1).join('');
    assert.equal(
      bases,
      'N'.repeat(10) + sequence.slice(110) + sequence.slice(0, 100)
    );
  });

  it('shifts and splits GFF3 intervals after rotation', async () => {
    const response = await fetch(
      base + '/api/database/features/' + accession +
      '?format=gff3&replicon=NC_920000.1&rotation=100'
    );
    assert.equal(response.status, 200);
    const body = (await response.text())
      .split('\n')
      .filter((row) => row && !row.startsWith('#'));
    assert.equal(body.length, 5);
    assert.deepEqual(body.slice(0, 3).map((row) => {
      const cells = row.split('\t');
      return [cells[3], cells[4]];
    }), [['161', '220'], ['1', '20'], ['221', '260']]);
    assert.equal(body[1].split('\t')[8], body[2].split('\t')[8]);
  });

  it('writes the filtered list as CSV', async () => {
    const response = await fetch(base + '/api/database/search?format=csv&q=export');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/csv/);
    const text = await response.text();
    const rows = text.trim().split('\n');
    const columns = rows[0].split(',');
    assert.equal(columns[0], 'accession');
    assert.ok(columns.includes('vShape'));
    assert.ok(columns.includes('vType'));
    assert.equal(rows.length, 2);
    assert.match(rows[1], /^GCF_920000001\.1,/);
    assert.ok(rows[1].split(',').includes('true'));
    assert.ok(rows[1].split(',').includes('Full-V'));
  });

  it('keeps the unstyled responses as they were', async () => {
    const binary = await fetch(base + '/api/database/sequence/' + accession);
    assert.match(binary.headers.get('content-type'), /application\/octet-stream/);
    const features = await fetch(base + '/api/database/features/' + accession);
    const body = await features.json();
    assert.ok(Array.isArray(body.features));
  });

  it('404s a FASTA request for a genome with no sequence on disk', async () => {
    fs.writeFileSync(
      path.join(root, 'index.json.gz'),
      zlib.gzipSync(JSON.stringify([RECORD, { ...RECORD, accession: 'GCF_920000002.1' }]))
    );
    const response = await fetch(base + '/api/database/sequence/GCF_920000002.1?format=fasta');
    assert.equal(response.status, 404);
    fs.writeFileSync(path.join(root, 'index.json.gz'), zlib.gzipSync(JSON.stringify([RECORD])));
  });
});
