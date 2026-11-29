'use strict';

// The shape classifier: a cumulative curve is read as V, Z or neither, and the
// label decides whether the page may offer a reading of its origin.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const zcurvejs = require('..');
const shape = require('../server/genome-shape');

// a ring built from straight ramps between the given heights; piece i runs from
// heights[i] to heights[i + 1], and the last piece closes the ring
function ring(heights, lengths) {
  const k = heights.length;
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const values = new Float64Array(total);
  let position = 0;
  for (let i = 0; i < k; i++) {
    const from = heights[i];
    const to = heights[(i + 1) % k];
    for (let step = 0; step < lengths[i]; step++) {
      values[position++] = from + ((to - from) * step) / lengths[i];
    }
  }
  return values;
}

describe('the shape of a cumulative curve', () => {
  it('reads a single origin and terminus as a V', () => {
    const values = ring([0, -1000], [2000, 2000]);
    const result = shape.classify(values);
    assert.equal(result.shape, 'V');
    assert.equal(result.runs, 2);
    assert.ok(result.quality > 0.99);
    assert.ok(result.peak < 100 || result.peak > 3900);
    assert.ok(Math.abs(result.trough - 2000) < 100);
  });

  it('reads two maxima and two minima as a Z', () => {
    const values = ring([0, -800, -200, -900], [1000, 1000, 1000, 1000]);
    const result = shape.classify(values);
    assert.equal(result.runs, 4);
    assert.equal(result.shape, 'Z');
  });

  it('leaves a curve with too many turns unclassified', () => {
    const values = ring([0, -800, 0, -800, 0, -800], [700, 700, 700, 700, 700, 700]);
    assert.equal(shape.classify(values).shape, 'other');
  });

  it('leaves a straight ramp unclassified', () => {
    const linear = new Float64Array(4000);
    for (let i = 0; i < linear.length; i++) linear[i] = i;
    assert.equal(shape.classify(linear).shape, 'other');
  });

  it('leaves a flat curve unclassified', () => {
    assert.equal(shape.classify(new Float64Array(4000)).shape, 'other');
  });

  it('is not fooled by noise on a V', () => {
    const values = ring([0, -1000], [2000, 2000]);
    let seed = 7;
    for (let i = 0; i < values.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      values[i] += (seed / 0x7fffffff - 0.5) * 6;
    }
    assert.equal(shape.classify(values).shape, 'V');
  });

  it('closes a V whose endpoints differ before judging its shape', () => {
    const values = new Float64Array(4000);
    for (let i = 0; i < 2000; i++) {
      values[i] = -i * 0.5;
      values[2000 + i] = -1000 + i * 0.35;
    }
    assert.equal(shape.classify(values).shape, 'V');
  });

  it('distinguishes RY-V, MK-V and Full-V', () => {
    assert.equal(shape.vTypeFor('V', 'V'), 'Full-V');
    assert.equal(shape.vTypeFor('V', 'other'), 'RY-V');
    assert.equal(shape.vTypeFor('other', 'V'), 'MK-V');
    assert.equal(shape.vTypeFor('other', 'other', 'V'), 'CDS-V');
    assert.equal(shape.vTypeFor('V', 'other', 'V'), 'RY-V');
    assert.equal(shape.vTypeFor('Z', 'other'), 'Neither');
  });

  it('keeps a mixed set of chromosome V-types distinct', () => {
    assert.equal(shape.summarizeVTypes(['Full-V', 'Full-V']), 'Full-V');
    assert.equal(shape.summarizeVTypes(['RY-V', 'RY-V']), 'RY-V');
    assert.equal(shape.summarizeVTypes(['RY-V', 'MK-V']), 'Mixed');
    assert.equal(shape.summarizeVTypes(['Neither', 'Neither']), 'Neither');
  });

  it('chooses one pORI and pTER pair, preferring MK', () => {
    const ry = { shape: 'V', peak: 10, trough: 90 };
    const mk = { shape: 'V', peak: 20, trough: 80 };
    assert.deepEqual(shape.vPointsFor(ry, mk), { source: 'MK', pORI: 20, pTER: 80 });
    assert.deepEqual(shape.vPointsFor(ry, { shape: 'other' }), {
      source: 'RY',
      pORI: 90,
      pTER: 10
    });
    assert.deepEqual(shape.vPointsFor({ shape: 'other' }, { shape: 'Z' }), {
      source: null,
      pORI: null,
      pTER: null
    });
    assert.deepEqual(
      shape.vPointsFor(
        { shape: 'other' },
        { shape: 'other' },
        { shape: 'V', peak: 70, trough: 30 }
      ),
      { source: 'CDS', pORI: 30, pTER: 70 }
    );
  });

  it('reverses the MK extrema when a Full-V correlation reverses polarity', () => {
    const ry = { shape: 'V', peak: 10, trough: 90 };
    const mk = { shape: 'V', peak: 20, trough: 80 };
    assert.deepEqual(shape.vPointsFor(ry, mk, null, 0.5), {
      source: 'MK',
      pORI: 80,
      pTER: 20
    });
    assert.deepEqual(shape.vPointsFor(ry, mk, null, -0.5), {
      source: 'MK',
      pORI: 20,
      pTER: 80
    });
    assert.deepEqual(shape.vPointsFor(ry, mk, null, 0.05), {
      source: 'MK',
      pORI: 20,
      pTER: 80
    });
    assert.deepEqual(
      shape.vPointsFor(ry, { shape: 'other' }, null, 0.5),
      { source: 'RY', pORI: 90, pTER: 10 }
    );
  });

  it('measures the endpoint-closed RY and MK correlation', () => {
    const shapeOf = (direction) =>
      Float64Array.from(
        { length: 100 },
        (_, index) => direction * index * (99 - index)
      );
    const rising = shapeOf(1);
    const falling = shapeOf(-1);
    const flat = new Float64Array(100);
    assert.equal(shape.correlation(rising, rising), 1);
    assert.equal(shape.correlation(rising, falling), -1);
    assert.equal(shape.correlation(rising, flat), null);
  });

  it('prefers MK across the whole chromosome set', () => {
    const selected = shape.vPointsForGenome([
      { name: 'primary', RY: { shape: 'V', peak: 10, trough: 90 }, MK: { shape: 'other' } },
      { name: 'secondary', RY: { shape: 'other' }, MK: { shape: 'V', peak: 20, trough: 80 } }
    ]);
    assert.equal(selected.chromosome.name, 'secondary');
    assert.deepEqual(
      { source: selected.source, pORI: selected.pORI, pTER: selected.pTER },
      { source: 'MK', pORI: 20, pTER: 80 }
    );
  });

  it('uses the corrected orientation across the whole chromosome set', () => {
    const selected = shape.vPointsForGenome([
      {
        name: 'primary',
        RY: { shape: 'V', peak: 10, trough: 90 },
        MK: { shape: 'V', peak: 20, trough: 80 },
        ryMkCorrelation: 0.7
      }
    ]);
    assert.equal(selected.chromosome.name, 'primary');
    assert.deepEqual(
      { source: selected.source, pORI: selected.pORI, pTER: selected.pTER },
      { source: 'MK', pORI: 80, pTER: 20 }
    );
  });

  it('uses CDS skew only after no chromosome has an RY or MK V', () => {
    const selected = shape.vPointsForGenome([
      {
        name: 'primary',
        RY: { shape: 'other' },
        MK: { shape: 'other' },
        CDS: { shape: 'V', peak: 70, trough: 30 }
      },
      {
        name: 'secondary',
        RY: { shape: 'other' },
        MK: { shape: 'other' },
        CDS: { shape: 'other' }
      }
    ]);
    assert.equal(selected.chromosome.name, 'primary');
    assert.deepEqual(
      { source: selected.source, pORI: selected.pORI, pTER: selected.pTER },
      { source: 'CDS', pORI: 30, pTER: 70 }
    );
  });

  it('classifies the bundled chromosome', () => {
    const raw = fs.readFileSync(
      path.join(__dirname, '..', 'web', 'examples', 'escherichia-coli-k12-mg1655.gb'),
      'utf8'
    );
    const origin = raw.indexOf('ORIGIN');
    const sequence = (origin >= 0 ? raw.slice(origin) : raw)
      .toUpperCase()
      .replace(/[^ACGT]/g, '');
    const result = shape.classify(zcurvejs.zcurve(sequence, 1));
    assert.ok(['V', 'Z', 'other'].includes(result.shape));
    assert.ok(result.samples > 0);
    assert.ok(result.quality >= 0 && result.quality <= 1);
  });
});

// The replicon reader exists so that a request never decodes a whole genome: it
// must produce exactly the bases of one replicon, with its gaps as N, from a
// packed file that holds several molecules.
describe('reading one replicon out of a packed genome', () => {
  const codes = { A: 0, C: 1, G: 2, T: 3 };

  function pack(text) {
    const bytes = Buffer.alloc(Math.ceil(text.length / 4));
    for (let i = 0; i < text.length; i++) {
      bytes[i >> 2] |= codes[text[i]] << (6 - 2 * (i & 3));
    }
    return bytes;
  }

  // a genome with a gap: the gap bases are absent from the packed stream
  function store(dir, genome, gaps) {
    let packed = '';
    for (let i = 0; i < genome.length; i++) {
      const inGap = gaps.some(([from, to]) => i >= from && i <= to);
      if (!inGap) packed += genome[i];
    }
    const file = path.join(dir, 'genome.seq');
    fs.writeFileSync(file, pack(packed));
    return file;
  }

  it('decodes a replicon that starts after another, gap included', () => {
    const dir = fs.mkdtempSync(path.join(__dirname, 'replicon-'));
    try {
      const genome = 'ACGTACGTAC' + 'TTTTGGGGCC' + 'AAAAAAAAAA';
      const gaps = [[20, 21]];
      const file = store(dir, genome, gaps);

      const first = shape.repliconSequence(file, { offset: 0, length: 10 }, gaps);
      assert.equal(first.toString('latin1'), 'ACGTACGTAC');

      const second = shape.repliconSequence(file, { offset: 10, length: 10 }, gaps);
      assert.equal(second.toString('latin1'), 'TTTTGGGGCC');

      // the last replicon carries the gap: its two bases read as N and the rest
      // is unchanged
      const third = shape.repliconSequence(file, { offset: 20, length: 10 }, gaps);
      assert.equal(third.toString('latin1'), 'NNAAAAAAAA');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('matches the whole-genome decode, which it replaces', () => {
    const dir = fs.mkdtempSync(path.join(__dirname, 'replicon-'));
    try {
      const genome = 'ACGTTGCA'.repeat(40);
      const gaps = [[100, 109], [250, 251]];
      const file = store(dir, genome, gaps);
      const whole = shape.decodePacked(fs.readFileSync(file), genome.length, gaps);

      const first = shape.repliconSequence(file, { offset: 0, length: 120 }, gaps);
      assert.equal(first.toString('latin1'), whole.subarray(0, 120).toString('latin1'));

      const second = shape.repliconSequence(file, { offset: 120, length: 200 }, gaps);
      assert.equal(second.toString('latin1'), whole.subarray(120, 320).toString('latin1'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
