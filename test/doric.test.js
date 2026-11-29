'use strict';

// The curated origins table: present or absent, matched or not, and never
// guessed when it is absent.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { describe, it } = require('node:test');

const doric = require('../server/doric');

// each case gets its own folder: the module caches by folder, and a shared one
// would let one case answer for the next
function folder(records, version = '12.0') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-doric-'));
  if (records) {
    fs.mkdirSync(path.join(root, 'doric'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'doric', 'index.json.gz'),
      zlib.gzipSync(JSON.stringify({ version, records }))
    );
  }
  return root;
}

describe('the curated origins table', () => {
  it('is absent until a table is put there', () => {
    const root = folder(null);
    try {
      assert.equal(doric.configured(root), false);
      assert.equal(doric.status(root).configured, false);
      assert.equal(doric.lookup(root, 'NC_000913.3'), null);
      assert.equal(doric.forReplicons(root, [{ name: 'NC_000913.3' }]), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('answers with the record of a replicon, and only that replicon', () => {
    const root = folder([
      { replicon: 'NC_000913.3', accession: 'GCF_000005845.2', oriC: [3925744, 3926151], ter: [1550000, 1560000] },
      { replicon: 'NC_002695.2', accession: 'GCF_000008865.2', oriC: [4700000, 4700400] }
    ]);
    try {
      const entry = doric.lookup(root, 'NC_000913.3');
      assert.deepEqual(entry.oriC, [3925744, 3926151]);
      assert.deepEqual(entry.ter, [1550000, 1560000]);
      assert.equal(doric.lookup(root, 'NC_999999.1'), null);

      const status = doric.status(root);
      assert.equal(status.configured, true);
      assert.equal(status.entries, 2);
      assert.equal(status.version, '12.0');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports the entries of the replicons an assembly carries', () => {
    const root = folder([{ replicon: 'NC_000913.3', accession: 'GCF_000005845.2', oriC: [3925744, 3926151] }]);
    try {
      const assembly = doric.forReplicons(root, [{ name: 'NC_000913.3' }, { name: 'NC_000914.1' }]);
      assert.equal(assembly.source, 'DoriC');
      assert.equal(assembly.version, '12.0');
      assert.equal(assembly.replicons.length, 1);
      assert.equal(assembly.replicons[0].name, 'NC_000913.3');
      assert.equal(assembly.replicons[0].ter, null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps every candidate origin and marks the best one', () => {
    const origins = [
      { id: 'ORI1', start: 100, end: 180, evidenceLevel: 'Not linked', comparativeSupport: 'Strong' },
      { id: 'ORI2', start: 900, end: 980, evidenceLevel: 'Linked', comparativeSupport: 'Strong' }
    ];
    const root = folder([
      {
        replicon: 'NC_000913.3',
        accession: 'GCF_000005845.2',
        oriC: [899, 980],
        bestId: 'ORI2',
        origins
      }
    ], '14.0');
    try {
      const entry = doric.lookup(root, 'NC_000913.3');
      assert.equal(entry.bestId, 'ORI2');
      assert.deepEqual(entry.origins, origins);
      assert.equal(doric.status(root).origins, 2);
      assert.equal(doric.forReplicons(root, [{ name: 'NC_000913.3' }]).replicons[0].origins.length, 2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('survives a table it cannot read', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-doric-broken-'));
    try {
      fs.mkdirSync(path.join(root, 'doric'), { recursive: true });
      fs.writeFileSync(path.join(root, 'doric', 'index.json.gz'), Buffer.from('not gzip'));
      assert.equal(doric.configured(root), true);
      assert.equal(doric.status(root).configured, false);
      assert.equal(doric.forReplicons(root, [{ name: 'NC_000913.3' }]), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
