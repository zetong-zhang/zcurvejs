'use strict';

// Plant a GC-rich island in an AT-rich background and find it again with
// findIsland().  This is the shape of a horizontally transferred region: a long
// stretch whose composition is skewed one way.

const { findIsland, zcurve } = require('..');

const LENGTH = 20000;
const ISLAND = { start: 8000, end: 11000 };

function randomSequence(length, weights, seed) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
  const bases = 'ACGT';
  const total = weights.reduce((a, b) => a + b, 0);
  let out = '';
  while (out.length < length) {
    let pick = next() * total;
    for (let b = 0; b < 4; b++) {
      pick -= weights[b];
      if (pick < 0) {
        out += bases[b];
        break;
      }
    }
  }
  return out;
}

function withIsland() {
  // AT-biased background, GC-biased island
  const head = randomSequence(ISLAND.start, [40, 10, 10, 40], 7);
  const island = randomSequence(
    ISLAND.end - ISLAND.start,
    [15, 10, 65, 10],
    11
  );
  const tail = randomSequence(LENGTH - ISLAND.end, [40, 10, 10, 40], 13);
  return head + island + tail;
}

function gcPercent(sequence, from, to) {
  let gc = 0;
  for (let i = from; i < to; i++) {
    const base = sequence[i];
    if (base === 'G' || base === 'C') gc += 1;
  }
  return (100 * gc) / (to - from);
}

const sequence = withIsland();
const values = zcurve(sequence, 4);

console.log(
  'sequence: ' + sequence.length + ' bases, GC content ' + gcPercent(sequence, 0, LENGTH).toFixed(1) + '%'
);
console.log('the island sits at ' + ISLAND.start + '..' + ISLAND.end + '\n');

const started = process.hrtime.bigint();
const { islands } = findIsland(values, { window: 100, sigma: 3, minR: 0.98 });
const elapsed = Number(process.hrtime.bigint() - started) / 1e6;

console.log('islands on the GC disparity (window=100, sigma=3, minR=0.98):');
console.log('   start     end  length   slope   GC inside   GC outside');
for (const { start, end, slope } of islands) {
  const inside = gcPercent(sequence, start, end);
  const outside = gcPercent(sequence, 0, start);
  console.log(
    String(start).padStart(8) +
      String(end).padStart(8) +
      String(end - start).padStart(8) +
      slope.toFixed(3).padStart(8) +
      (inside.toFixed(1) + '%').padStart(12) +
      (outside.toFixed(1) + '%').padStart(13)
  );
}
console.log('\nsearch took ' + elapsed.toFixed(1) + ' ms');
