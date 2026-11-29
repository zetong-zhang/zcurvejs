'use strict';

// Rough timings for the three hot paths.  Run with: npm run bench

const { findIsland, zcurve } = require('..');

function randomBytes(length, seed = 1) {
  let state = seed >>> 0 || 1;
  const out = Buffer.allocUnsafe(length);
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    out[i] = 'ACGT'.charCodeAt(state & 3);
  }
  return out;
}

function time(label, runs, work) {
  let best = Infinity;
  for (let run = 0; run < runs; run++) {
    const started = process.hrtime.bigint();
    work();
    const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
    if (elapsed < best) best = elapsed;
  }
  console.log('  ' + label.padEnd(34) + best.toFixed(1) + ' ms');
  return best;
}

console.log('zcurvejs ' + require('../package.json').version + ' on node ' + process.version);

for (const length of [1_000_000, 10_000_000]) {
  const sequence = randomBytes(length);
  console.log('\n' + (length / 1e6) + ' Mbase');
  const raw = time('zcurve (one component)', 3, () => zcurve(sequence, 0));
  time('zcurve (prime)', 3, () => zcurve(sequence, 0, true));
  console.log('  ' + (length / raw / 1e3).toFixed(0) + ' Mbase/s');
}

const sequence = randomBytes(5_000_000, 7);
const values = zcurve(sequence, 0);
console.log('\n5 Mbase series');
time('findIsland (window 60)', 3, () => findIsland(values, { window: 60 }));
