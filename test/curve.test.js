'use strict';

// The curve layer against the core: whatever the database draws must be the
// series the core returns for the same sequence.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const zcurvejs = require('..');
const curve = require('../server/curve');

const LENGTH = 5000;
const GAP = [1200, 1299];
const CODES = { A: 0, C: 1, G: 2, T: 3 };

let dir;
let seqPath;
let genome;
let packed;

function pack(text) {
  const bases = [];
  for (const base of text) if (CODES[base] !== undefined) bases.push(CODES[base]);
  const bytes = Buffer.alloc(Math.ceil(bases.length / 4));
  for (let i = 0; i < bases.length; i++) bytes[i >> 2] |= bases[i] << (6 - 2 * (i & 3));
  return bytes;
}

before(() => {
  let seed = 7;
  const bases = [];
  for (let i = 0; i < LENGTH; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    bases.push(i >= GAP[0] && i <= GAP[1] ? 'N' : 'ACGT'[seed % 4]);
  }
  genome = bases.join('');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-curve-'));
  seqPath = path.join(dir, 'genome.seq');
  packed = pack(genome);
  fs.writeFileSync(seqPath, packed);
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the curve of a stored genome', () => {
  it('counts the same bases as the decoded file', () => {
    const round = curve.packedIndex([]);
    assert.equal(round(10), 10);
    const mapped = curve.packedIndex([GAP]);
    assert.equal(mapped(GAP[0]), GAP[0]);
    assert.equal(mapped(GAP[0] + 1), GAP[0]);
    assert.equal(mapped(GAP[1] + 1), GAP[1] + 1 - (GAP[1] - GAP[0] + 1));
  });

  for (const strategy of ['counted', 'walked']) {
    it('answers z(n) like the core, ' + strategy, () => {
      for (let component = 0; component < 5; component++) {
        const cursor =
          strategy === 'walked'
            ? curve.walkedCursor({ seqPath, length: LENGTH, gaps: [GAP] })
            : curve.countedCursor({ seqPath, length: LENGTH, gaps: [GAP] });
        try {
          const core = zcurvejs.zcurve(genome, component);
          for (let n = 1; n <= LENGTH; n++) {
            const value = cursor.z(n)[component];
            assert.ok(
              Math.abs(value - core[n - 1]) < 1e-9,
              strategy + ' component ' + component + ' at ' + n + ': ' + value + ' vs ' + core[n - 1]
            );
          }
        } finally {
          cursor.close();
        }
      }
    });

    it('detrends a range like the core, ' + strategy, () => {
      const from = 800;
      const to = 3200;
      const slice = genome.slice(from, to);
      for (let component = 0; component < 5; component++) {
        const core = zcurvejs.zcurve(slice, component, true);
        const drawn = curve.curveOf({ seqPath, length: LENGTH, gaps: [GAP], zero: from, from, to, prime: true, strategy });
        try {
          for (let n = from + 1; n <= to; n++) {
            const value = drawn.at(n)[component];
            assert.ok(
              Math.abs(value - core[n - from - 1]) < 1e-9,
              strategy + ' component ' + component + ' at ' + n + ': ' + value + ' vs ' + core[n - from - 1]
            );
          }
        } finally {
          drawn.close();
        }
      }
    });

    it('closes on the range it detrends, ' + strategy, () => {
      for (const [from, to] of [[0, LENGTH], [800, 3200]]) {
        const drawn = curve.curveOf({ seqPath, length: LENGTH, gaps: [GAP], zero: from, from, to, prime: true, strategy });
        try {
          const first = drawn.at(from + 1);
          drawn.at(to - 1);
          const last = drawn.at(to);
          for (let c = 0; c < 5; c++) {
            assert.ok(Math.abs(last[c] - first[c]) < 1e-9, strategy + ' ' + from + '-' + to + ' c' + c);
          }
        } finally {
          drawn.close();
        }
      }
    });
  }

  for (const rotation of [1, 777, GAP[0], LENGTH - 1]) {
    for (const prime of [false, true]) {
      it('reads a ring from base ' + rotation + (prime ? ' primed' : ''), () => {
        const rotated = genome.slice(rotation) + genome.slice(0, rotation);
        for (let component = 0; component < 5; component++) {
          const drawn = curve.ringCurveOf({
            seqPath,
            length: LENGTH,
            gaps: [GAP],
            ringStart: 0,
            ringLength: LENGTH,
            rotation,
            prime
          });
          try {
            const core = zcurvejs.zcurve(rotated, component, prime);
            for (let n = 1; n <= LENGTH; n += 97) {
              const value = drawn.at(n)[component];
              assert.ok(
                Math.abs(value - core[n - 1]) < 1e-9,
                'rotation ' + rotation + ' component ' + component + ' at ' + n +
                  ': ' + value + ' vs ' + core[n - 1]
              );
            }
            assert.ok(Math.abs(drawn.at(LENGTH)[component] - core[LENGTH - 1]) < 1e-9);
          } finally {
            drawn.close();
          }
        }
      });
    }
  }
});
