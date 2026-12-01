'use strict';

// OriFinderArch predictions are optional and are never merged with curated
// DoriC records.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { describe, it } = require('node:test');

const orifinderarch = require('../server/orifinderarch');

function folder(records) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-orifinderarch-'));
  if (records) {
    fs.mkdirSync(path.join(root, 'orifinderarch'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'orifinderarch', 'index.json.gz'),
      zlib.gzipSync(
        JSON.stringify({
          program: 'OriFinderArch',
          programVersion: '1.0.0',
          generatedAt: '2026-12-01T00:00:00.000Z',
          records
        })
      )
    );
  }
  return root;
}

describe('the OriFinderArch prediction table', () => {
  it('is absent until a table is installed', () => {
    const root = folder(null);
    try {
      assert.equal(orifinderarch.configured(root), false);
      assert.equal(orifinderarch.status(root).configured, false);
      assert.equal(orifinderarch.lookup(root, 'NC_000001.1'), null);
      assert.equal(orifinderarch.forReplicons(root, [{ name: 'NC_000001.1' }]), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps all candidates and their provenance for each replicon', () => {
    const root = folder({
      'NC_000001.1': {
        accession: 'GCF_000000001.1',
        replicon: 'NC_000001.1',
        length: 1000,
        candidates: [
          {
            id: 'NC_000001.1:OriFinderArch-1',
            start: 100,
            end: 180,
            wraps: false,
            type: 'Type I (RIP-adjacent)',
            rip: 'CDC6',
            segments: [[99, 180]]
          },
          {
            id: 'NC_000001.1:OriFinderArch-2',
            start: 990,
            end: 20,
            wraps: true,
            type: 'Type III (Structural)',
            rip: 'WhiP',
            segments: [[989, 1000], [0, 20]]
          }
        ]
      }
    });
    try {
      const entry = orifinderarch.lookup(root, 'NC_000001.1');
      assert.equal(entry.candidates.length, 2);
      assert.equal(entry.candidates[1].wraps, true);

      const status = orifinderarch.status(root);
      assert.equal(status.configured, true);
      assert.equal(status.version, '1.0.0');
      assert.equal(status.replicons, 1);
      assert.equal(status.candidates, 2);

      const result = orifinderarch.forReplicons(root, [
        { name: 'NC_000000.1' },
        { name: 'NC_000001.1' }
      ]);
      assert.equal(result.source, 'OriFinderArch');
      assert.equal(result.version, '1.0.0');
      assert.equal(result.replicons.length, 1);
      assert.equal(result.replicons[0].name, 'NC_000001.1');
      assert.equal(result.replicons[0].candidates.length, 2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('survives a damaged table', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-orifinderarch-broken-'));
    try {
      fs.mkdirSync(path.join(root, 'orifinderarch'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'orifinderarch', 'index.json.gz'),
        Buffer.from('not gzip')
      );
      assert.equal(orifinderarch.configured(root), true);
      assert.equal(orifinderarch.status(root).configured, false);
      assert.equal(orifinderarch.forReplicons(root, [{ name: 'NC_000001.1' }]), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
