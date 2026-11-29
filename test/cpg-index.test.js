'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const cpgIndex = require('../server/cpg-index');

function pack(sequence) {
  const codes = { A: 0, C: 1, G: 2, T: 3 };
  const bytes = Buffer.alloc(Math.ceil(sequence.length / 4));
  for (let i = 0; i < sequence.length; i++) {
    bytes[i >> 2] |= codes[sequence[i]] << (6 - 2 * (i & 3));
  }
  return bytes;
}

let root;

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-cpg-'));
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the CpG counting index', () => {
  it('answers the cumulative profile at genome positions', () => {
    const sequence = 'CGCGAAAA';
    const file = path.join(root, 'plain.seq');
    fs.writeFileSync(file, pack(sequence));
    const reader = cpgIndex.reader({
      seqPath: file,
      length: sequence.length,
      gaps: [],
      zero: 0,
      from: 0,
      to: sequence.length,
      prime: false
    });
    try {
      assert.deepEqual(
        Array.from({ length: sequence.length }, (_, i) => reader.at(i + 1)),
        [1, 0, 1, 0, -1, -2, -3, -4]
      );
    } finally {
      reader.close();
    }
  });

  it('keeps gaps flat and never invents a CpG across one', () => {
    const packed = 'CACCGAAA';
    const gaps = [[4, 7]];
    const file = path.join(root, 'gapped.seq');
    fs.writeFileSync(file, pack(packed));
    const reader = cpgIndex.reader({
      seqPath: file,
      length: 12,
      gaps,
      zero: 0,
      from: 0,
      to: 12,
      prime: false
    });
    try {
      assert.equal(reader.at(4), -4);
      assert.equal(reader.at(8), -4);
      assert.equal(reader.at(9), -5);
      assert.equal(reader.at(12), -8);
    } finally {
      reader.close();
    }
  });

  it('counts a CpG that crosses a block boundary once', () => {
    const length = 5000;
    const bases = new Array(length).fill('A');
    bases[10] = 'C';
    bases[11] = 'G';
    bases[4095] = 'C';
    bases[4096] = 'G';
    const file = path.join(root, 'boundary.seq');
    fs.writeFileSync(file, pack(bases.join('')));
    const reader = cpgIndex.reader({
      seqPath: file,
      length,
      gaps: [],
      zero: 0,
      from: 0,
      to: length,
      prime: false
    });
    try {
      assert.equal(reader.at(4097), 2 * 2 - 4097);
      assert.equal(reader.at(length), 2 * 2 - length);
    } finally {
      reader.close();
    }
  });
});
