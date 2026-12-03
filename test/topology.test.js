'use strict';

// Topology completions are optional and only fill missing values.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { describe, it } = require('node:test');

const topology = require('../server/topology');

function folder(records) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-topology-'));
  if (records) {
    fs.mkdirSync(path.join(root, 'topology'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'topology', 'index.json.gz'),
      zlib.gzipSync(
        JSON.stringify({
          source: 'NCBI Nucleotide Entrez ESummary',
          generatedAt: '2026-12-03T00:00:00.000Z',
          resolved: 1,
          unresolved: 2,
          records
        })
      )
    );
  }
  return root;
}

describe('topology completions', () => {
  it('leave records unchanged when the optional table is absent', () => {
    const root = folder(null);
    try {
      const replicons = [{ name: 'NC_000001.1', topology: '' }];
      assert.equal(topology.apply(root, 'NC_000001.1', replicons), replicons);
      assert.equal(topology.status(root).configured, false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('fill only missing topology and preserve stored values', () => {
    const root = folder({
      'NC_000001.1': {
        replicon: 'NC_000001.1',
        topology: 'circular',
        molecule: 'DNA'
      }
    });
    try {
      assert.deepEqual(
        topology.apply(root, 'NC_000001.1', [
          { name: 'NC_000001.1', topology: '', molecule: '' }
        ]),
        [{ name: 'NC_000001.1', topology: 'circular', molecule: 'DNA' }]
      );
      assert.deepEqual(
        topology.apply(root, 'NC_000001.1', [
          { name: 'NC_000001.1', topology: 'linear', molecule: 'DNA' }
        ]),
        [{ name: 'NC_000001.1', topology: 'linear', molecule: 'DNA' }]
      );
      assert.deepEqual(topology.status(root), {
        configured: true,
        source: 'NCBI Nucleotide Entrez ESummary',
        generatedAt: '2026-12-03T00:00:00.000Z',
        resolved: 1,
        unresolved: 2
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('survive a damaged completion table', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-topology-broken-'));
    try {
      fs.mkdirSync(path.join(root, 'topology'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'topology', 'index.json.gz'),
        Buffer.from('not gzip')
      );
      assert.equal(topology.status(root).configured, false);
      const replicons = [{ name: 'NC_000001.1', topology: '' }];
      assert.equal(topology.apply(root, 'NC_000001.1', replicons), replicons);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
