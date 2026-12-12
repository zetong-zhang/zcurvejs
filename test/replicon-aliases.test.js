'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { after, before, it } = require('node:test');

const { buildRepliconAliases, normalize } = require('../server/build-replicon-aliases');

let root;

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-replicon-aliases-'));
  fs.mkdirSync(path.join(root, 'genomes'));
  fs.writeFileSync(
    path.join(root, 'index.json.gz'),
    zlib.gzipSync(JSON.stringify([
      { accession: 'GCF_000000001.1' },
      { accession: 'GCF_000000002.1' }
    ]))
  );
  fs.writeFileSync(
    path.join(root, 'genomes', 'GCF_000000001.1.meta.json'),
    JSON.stringify({
      accession: 'GCF_000000001.1',
      replicons: [{ name: 'NC_000001' }, { name: 'NZ_CP000002.2' }]
    })
  );
  fs.writeFileSync(
    path.join(root, 'genomes', 'GCF_000000002.1.meta.json'),
    JSON.stringify({ accession: 'GCF_000000002.1', replicons: [] })
  );
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

it('normalizes replicon accessions without their version suffix', () => {
  assert.equal(normalize('nc_000001.4'), 'NC_000001');
});

it('maps every replicon accession to its assembly', () => {
  const result = buildRepliconAliases(root);
  assert.equal(result.aliases, 2);
  assert.equal(result.repliconMappings, 2);
  assert.equal(result.missingMetadata, 1);

  const table = JSON.parse(
    zlib.gunzipSync(fs.readFileSync(path.join(root, 'replicon-aliases.json.gz'))).toString('utf8')
  );
  assert.deepEqual(table.records.NC_000001, ['GCF_000000001.1']);
  assert.deepEqual(table.records.NZ_CP000002, ['GCF_000000001.1']);
});
