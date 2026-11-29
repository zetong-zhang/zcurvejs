'use strict';

// The calibration: the statistic it measures is the one the finder compares with
// minR, the level comes from the genome itself, and the table is cached.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const zcurvejs = require('..');
const calibrate = require('../server/island-calibrate');
const islandCache = require('../server/island-cache');

// a stretched block that is AT-rich on both sides of a GC-rich middle
function threeBlocks(size) {
  let seed = 11;
  const random = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const third = size / 3;
  const text = [];
  for (let i = 0; i < size; i++) {
    const gc = i < third || i >= 2 * third ? 0.35 : 0.65;
    const pair = random() < gc ? ['g', 'c'] : ['a', 't'];
    text.push(pair[Math.floor(random() * 2)]);
  }
  return Buffer.from(text.join(''), 'latin1');
}

// packed four bases a byte, the way the sequence store keeps them
function pack(sequence) {
  const codes = { a: 0, c: 1, g: 2, t: 3 };
  const bytes = Buffer.alloc(Math.ceil(sequence.length / 4));
  for (let i = 0; i < sequence.length; i++) {
    bytes[i >> 2] |= codes[String.fromCharCode(sequence[i]).toLowerCase()] << (6 - 2 * (i & 3));
  }
  return bytes;
}

// a tent: rising to the middle, then falling
function tent(length) {
  const values = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    values[i] = i < length / 2 ? i * 0.5 : (length - i) * 0.5;
  }
  return values;
}

describe('the calibrated island parameters', () => {
  it('measures the finder\'s own statistic', () => {
    // no variance, no correlation
    const flat = calibrate.filteredCurve(new Float64Array(5000), 3);
    assert.equal(calibrate.correlationAt(flat, 0, 2000), 0);

    // a window inside the rising stretch of a tent is almost perfectly linear
    const filtered = calibrate.filteredCurve(tent(20000), 3);
    const rising = calibrate.correlationAt(filtered, 0, 2000);
    assert.ok(rising > 0.9, 'a rising stretch: ' + rising);

    // the chance level sits inside the sampled range
    const level = calibrate.chanceLevel(filtered, 2000, 200);
    assert.ok(level > 0 && level < 1.2, 'chance level: ' + level);
  });

  it('accepts what the finder accepts at that level', () => {
    // a stricter level cannot find more islands
    const values = tent(20000);
    const loose = zcurvejs.findIsland(values, { window: 2000, sigma: 3, minR: 0.9 });
    const strict = zcurvejs.findIsland(values, { window: 2000, sigma: 3, minR: 0.999 });
    assert.ok(loose.islands.length >= 1);
    assert.ok(loose.islands.length >= strict.islands.length);
  });

  it('labels a GC-rich block as GC-rich', () => {
    // the drawn profile is the negated cumulative (A+T)-(G+C), so the stretch that
    // rises on it is the GC-rich one; this pins the label to the arithmetic
    const size = 3_000_000;
    const third = size / 3;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-blocks-'));
    try {
      const seqPath = path.join(root, 'blocks.seq');
      fs.writeFileSync(seqPath, pack(threeBlocks(size)));
      const result = calibrate.calibrate({
        seqPath,
        length: size,
        gaps: [],
        replicon: { offset: 0, length: size }
      });
      assert.ok(result.chosen, 'a scale was chosen');

      // every island whose middle lies in the GC-rich third must say so
      const middle = result.islands.filter((island) => {
        const centre = (island.start + island.end) / 2;
        return centre > third && centre < 2 * third;
      });
      assert.ok(middle.length >= 1, 'islands inside the GC-rich third');
      for (const island of middle) assert.equal(island.kind, 'GC-rich');

      // and the GC-rich islands cover that third, not the AT-rich ones
      const gcRich = result.islands.filter((island) => island.kind === 'GC-rich');
      const covered = gcRich.reduce((sum, island) => sum + island.length, 0);
      assert.ok(covered > third / 2, 'GC-rich islands cover the middle: ' + covered);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('scales the window with the genome and keeps the finder\'s sigma', () => {
    assert.deepEqual(calibrate.windowsFor(4_600_000), [5000, 20000, 80000]);
    assert.equal(calibrate.sigmaFor(), 3);
    assert.ok(calibrate.windowsFor(200_000_000).pop() <= calibrate.MAX_WINDOW);
  });

  it('uses the plotter defaults for a primary prokaryotic chromosome', () => {
    const replicons = [
      { name: 'NC_CHROMOSOME', length: 3_000_000 },
      { name: 'NC_PLASMID', length: 50_000 }
    ];
    for (const record of [
      { kingdom: 'bacteria', level: 'complete' },
      { kingdom: 'archaea', level: 'chromosome' }
    ]) {
      assert.equal(calibrate.isPlotterChromosome(record, replicons[0], replicons), true);
      assert.equal(calibrate.isPlotterChromosome(record, replicons[1], replicons), false);
    }
    assert.equal(
      calibrate.isPlotterChromosome(
        { kingdom: 'bacteria', level: 'scaffold' },
        replicons[0],
        replicons
      ),
      false
    );
    assert.equal(
      calibrate.isPlotterChromosome(
        { kingdom: 'eukaryota', level: 'complete' },
        replicons[0],
        replicons
      ),
      false
    );
  });

  it('records both directions at the exact plotter defaults', () => {
    const size = 600_000;
    const sequence = threeBlocks(size);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-default-islands-'));
    try {
      const seqPath = path.join(root, 'blocks.seq');
      fs.writeFileSync(seqPath, pack(sequence));
      const result = calibrate.plotterDefaults({
        seqPath,
        length: size,
        gaps: [],
        replicon: { offset: 0, length: size }
      });

      assert.equal(result.policy, calibrate.PLOTTER_POLICY);
      assert.equal(result.chosen.window, 20000);
      assert.equal(result.chosen.sigma, 3);
      assert.equal(result.chosen.minR, 0.97);
      assert.equal(result.chosen.count, result.islands.length);
      assert.equal(
        result.chosen.atRich,
        result.islands.filter((island) => island.kind === 'AT-rich').length
      );
      assert.equal(
        result.chosen.gcRich,
        result.islands.filter((island) => island.kind === 'GC-rich').length
      );
      const lengths = result.islands.map((island) => island.length).sort((a, b) => a - b);
      assert.equal(result.chosen.medianLength, lengths[Math.floor(lengths.length / 2)]);
      assert.equal(result.chosen.longest, lengths[lengths.length - 1]);
      assert.equal(result.chosen.covered, lengths.reduce((sum, length) => sum + length, 0));
      assert.equal(result.table.length, 1);
      assert.ok(
        result.islands.every((island) => Number.isFinite(island.gc)),
        'cached islands carry their GC content'
      );
      assert.ok(result.segments.length > 0, 'the boundary-defined GC segments are cached');
      assert.ok(result.islands.some((island) => island.kind === 'GC-rich'));
      assert.ok(result.islands.some((island) => island.kind === 'AT-rich'));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('chooses the largest scale that still reports several islands', () => {
    const chosen = calibrate.choose([
      { window: 5000, sigma: 3, minR: 0.99, count: 41, atRich: 30, gcRich: 11, medianLength: 5300, longest: 10400, covered: 100, islands: [] },
      { window: 20000, sigma: 3, minR: 0.98, count: 15, atRich: 10, gcRich: 5, medianLength: 20800, longest: 41274, covered: 300, islands: [] },
      { window: 80000, sigma: 3, minR: 0.97, count: 1, atRich: 1, gcRich: 0, medianLength: 90000, longest: 90000, covered: 90000, islands: [] }
    ]);
    assert.equal(chosen.chosen.window, 20000);
    assert.match(chosen.reason, /at least 5 islands/);
  });

  it('keeps the table and the islands beside the genome', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-islands-'));
    try {
      islandCache.put(root, 'GCF_TEST.1', 'NC_TEST.1', {
        length: 20000,
        alpha: 0.01,
        policy: 'islands-v4',
        chosen: { window: 10000, sigma: 3, minR: 0.98, count: 3, atRich: 2, gcRich: 1, medianLength: 10000, longest: 12000, covered: 30000 },
        reason: 'largest scale with at least three islands',
        table: [{ window: 10000, sigma: 3, minR: 0.98, count: 3, atRich: 2, gcRich: 1, medianLength: 10000, longest: 12000, covered: 30000 }],
        islands: [
          { kind: 'AT-rich', start: 0, end: 12000, length: 12000, slope: 0.05 },
          { kind: 'GC-rich', start: 20000, end: 30000, length: 10000, slope: 0.04 }
        ]
      });
      const entry = islandCache.lookup(root, 'GCF_TEST.1', 'NC_TEST.1');
      assert.equal(entry.islands.length, 2);
      assert.equal(entry.islands[1].kind, 'GC-rich');
      assert.equal(entry.policy, 'islands-v4');
      assert.equal(entry.chosen.window, 10000);
      assert.equal(islandCache.lookup(root, 'GCF_TEST.1', 'NC_OTHER.1'), null);
      assert.ok(fs.existsSync(islandCache.filePath(root, 'GCF_TEST.1')));
      assert.equal(islandCache.status(root).files, 1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
