'use strict';

// The counting path against the core: the curve drawn from the block counts
// must be the curve the addon returns, at every column boundary.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const zcurvejs = require('..');
const { columns } = require('../server/database-plot');
const index = require('../server/genome-index');

const CODES = { A: 0, C: 1, G: 2, T: 3 };
const LENGTH = 200_000;

let dir;
let seqPath;
let sequence;
let packed;

function pack(text) {
  const bytes = Buffer.alloc(Math.ceil(text.length / 4));
  for (let i = 0; i < text.length; i++) bytes[i >> 2] |= CODES[text[i]] << (6 - 2 * (i & 3));
  return bytes;
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-plot-'));
  seqPath = path.join(dir, 'genome.seq');
  // four base types in a pattern that gives every component something to do
  let text = '';
  for (let i = 0; i < LENGTH; i++) {
    const at = (i * 7 + Math.floor(i / 13)) % 4;
    text += 'ACGT'[at];
  }
  sequence = Buffer.from(text, 'latin1');
  packed = pack(text);
  fs.writeFileSync(seqPath, packed);
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the counting path of the database figure', () => {
  it('builds an index whose totals are the base counts', () => {
    const built = index.build(seqPath, LENGTH, []);
    assert.equal(built.blocks, Math.ceil(LENGTH / index.BLOCK));
    const sums = index.totals(built);
    const expected = [0, 0, 0, 0];
    for (const base of 'ACGT') {
      let count = 0;
      for (let i = 0; i < sequence.length; i++) if (sequence[i] === base.charCodeAt(0)) count++;
      expected[CODES[base]] = count;
    }
    assert.deepEqual(Array.from(sums), expected);
    // every block total equals its own count of bases
    let seen = 0;
    for (let b = 0; b < built.blocks; b++) {
      const total = built.counts[b * 4] + built.counts[b * 4 + 1] + built.counts[b * 4 + 2] + built.counts[b * 4 + 3];
      seen += total;
      assert.equal(total, Math.min(index.BLOCK, LENGTH - b * index.BLOCK));
    }
    assert.equal(seen, LENGTH);
  });

  it('puts the same curve at every column boundary as the core does', () => {
    const width = 12; // 16 666 bases a column, so the counting path serves it
    const span = LENGTH;
    const options = { seqPath, length: LENGTH, gaps: [], start: 0, end: span, width, prime: false };
    const result = columns(options);
    // one point per boundary: w columns, w + 1 points
    assert.equal(result.columns, width + 1);

    const core = [0, 1, 2, 3, 4].map((component) => zcurvejs.zcurve(sequence, component));
    const boundary = (j) => Math.round((j * span) / width);

    // the first point is the value after the window's first base
    assert.equal(result.sample[2][0], core[2][0]);
    for (let j = 1; j <= width; j++) {
      for (let c = 0; c < 5; c++) {
        const expected = core[c][boundary(j) - 1];
        assert.ok(
          Math.abs(result.sample[c][j] - expected) < 1e-6,
          'boundary ' + j + ' component ' + c + ': ' + result.sample[c][j] + ' vs ' + expected
        );
        assert.ok(result.min[c][j] <= result.sample[c][j] + 1e-6);
        assert.ok(result.max[c][j] >= result.sample[c][j] - 1e-6);
      }
    }
  });

  it('detrends a primed curve over the replicon, not the assembly', () => {
    const width = 12;
    const options = { seqPath, length: LENGTH, gaps: [], start: 0, end: LENGTH, width, prime: true };
    const result = columns(options);
    const core = zcurvejs.zcurve(sequence, 2);

    const sums = index.totals(index.build(seqPath, LENGTH, []));
    const total = sums[0] + sums[3] - (sums[2] + sums[1]);
    const k = (total - 1) / (LENGTH - 1); // the first base is an A here

    assert.equal(result.sample[2][0], zcurvejs.zcurve(sequence, 2, true)[0]);
    for (let j = 1; j <= width; j++) {
      const to = Math.round((j * LENGTH) / width);
      const expected = core[to - 1] - k * (to - 1);
      assert.ok(
        Math.abs(result.sample[2][j] - expected) < 1e-6,
        'boundary ' + j + ': ' + result.sample[2][j] + ' vs ' + expected
      );
    }
  });

  it('agrees with the core on a narrow window, which is walked exactly', () => {
    // columns shorter than a block take the exact path, so this pins the two
    // paths to the same convention
    const width = 400; // 200 000 / 400 = 500 bases a column
    const result = columns({ seqPath, length: LENGTH, gaps: [], start: 0, end: LENGTH, width, prime: false });
    const core = zcurvejs.zcurve(sequence, 2);
    for (let j = 1; j <= width; j++) {
      const to = Math.round((j * LENGTH) / width);
      assert.ok(
        Math.abs(result.sample[2][j] - core[to - 1]) < 1e-6,
        'boundary ' + j + ': ' + result.sample[2][j] + ' vs ' + core[to - 1]
      );
    }
  });

  it('detrends a narrow window the way the core does', () => {
    const width = 400;
    const result = columns({ seqPath, length: LENGTH, gaps: [], start: 0, end: LENGTH, width, prime: true });
    const primed = zcurvejs.zcurve(sequence, 2, true);
    for (let j = 1; j <= width; j++) {
      const to = Math.round((j * LENGTH) / width);
      assert.ok(
        Math.abs(result.sample[2][j] - primed[to - 1]) < 1e-6,
        'boundary ' + j + ': ' + result.sample[2][j] + ' vs ' + primed[to - 1]
      );
    }
  });

  it('keeps the index beside the genome and reads it back', () => {
    const built = index.build(seqPath, LENGTH, []);
    index.save(seqPath, built);
    assert.ok(fs.existsSync(index.indexPathFor(seqPath)));
    const loaded = index.load(seqPath);
    assert.deepEqual(Array.from(loaded.counts), Array.from(built.counts));
    assert.equal(loaded.blocks, built.blocks);
  });
});
