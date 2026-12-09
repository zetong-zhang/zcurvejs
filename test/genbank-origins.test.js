'use strict';

// GenBank/RefSeq rep_origin features stay separate from curated and predicted
// origins.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { describe, it } = require('node:test');

const genbankOrigins = require('../server/genbank-origins');

function folder(records) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-genbank-origins-'));
  if (records) {
    fs.mkdirSync(path.join(root, 'genbank-origins'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'genbank-origins', 'index.json.gz'),
      zlib.gzipSync(
        JSON.stringify({
          version: 1,
          source: 'NCBI GenBank/RefSeq',
          feature: 'rep_origin',
          scope: 'bacteriophages',
          generatedAt: '2026-12-08T00:00:00.000Z',
          records
        })
      )
    );
  }
  return root;
}

describe('the GenBank/RefSeq origin table', () => {
  it('is absent until a table is installed', () => {
    const root = folder(null);
    try {
      assert.equal(genbankOrigins.status(root).configured, false);
      assert.equal(genbankOrigins.lookup(root, 'NC_001341.1'), null);
      assert.equal(
        genbankOrigins.forReplicons(root, [{ name: 'NC_001341.1' }]),
        null
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('matches replicons without requiring a version suffix', () => {
    const root = folder({
      'NC_001341.1': {
        replicon: 'NC_001341.1',
        accession: 'NC_001341.1',
        organism: 'Acholeplasma phage MV-L51',
        host: 'Acholeplasma laidlawii',
        origins: [{ start: 3650, end: 3750, raw: '3650..3750' }]
      }
    });
    try {
      const result = genbankOrigins.forReplicons(root, [
        { name: 'NC_001341' },
        { name: 'NC_999999.1' }
      ]);
      assert.equal(result.source, 'NCBI GenBank/RefSeq');
      assert.equal(result.feature, 'rep_origin');
      assert.equal(result.replicons.length, 1);
      assert.equal(result.replicons[0].name, 'NC_001341');
      assert.equal(result.replicons[0].origins[0].id, 'NC_001341.1:rep_origin-1');
      assert.equal(genbankOrigins.status(root).origins, 1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps every deposited origin for a replicon', () => {
    const root = folder({
      'NC_000866.4': {
        replicon: 'NC_000866.4',
        accession: 'NC_000866.4',
        origins: [
          { start: 16763, end: 16763 },
          { start: 79355, end: 79355 },
          { start: 115321, end: 115321 },
          { start: 152947, end: 152947 }
        ]
      }
    });
    try {
      assert.equal(genbankOrigins.lookup(root, 'NC_000866').origins.length, 4);
      assert.equal(genbankOrigins.status(root).origins, 4);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('survives a damaged table', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-genbank-origins-broken-'));
    try {
      fs.mkdirSync(path.join(root, 'genbank-origins'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'genbank-origins', 'index.json.gz'),
        Buffer.from('not gzip')
      );
      assert.equal(genbankOrigins.status(root).configured, false);
      assert.equal(genbankOrigins.forReplicons(root, [{ name: 'NC_000866' }]), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
