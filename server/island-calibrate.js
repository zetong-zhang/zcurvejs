'use strict';

// Choosing the island finder's parameters.
//
// A complete bacterial or archaeal chromosome uses the plotter defaults, so a
// reader can reproduce its islands by entering those three numbers. Other
// molecules choose their scale from the genome itself, as described below.
//
// The finder accepts a stretch when the correlation of the smoothed cumulative
// curve with the position — Pearson r, the core's `correlation()` — reaches
// `minR` over `window` points. So "the linearity is significant" has a precise
// meaning: the stretch's r must beat what this genome produces by chance at the
// same scale. The chance level is measured here, on the same genome, by fitting
// the same statistic to many random windows of the same length; `minR` becomes
// that distribution's 99th percentile.
//
// An island is a stretch whose composition departs in either direction, so the
// search runs twice at every scale: once for the rising stretches of the primed
// WS curve, which are AT-rich, and once on the same curve negated, which are
// GC-rich. Both use the same two-sided chance level -- the 99th percentile of the
// absolute correlation of random windows -- so neither direction is favoured.
//
// With significance fixed that way, `window` decides how long an island can be: a
// window that only just clears the chance level has no room to persist, so the
// finder's regions come out about one window long. Measured on *E. coli* K-12,
// median island length tracks the window (5 kb -> 5.4 kb, 20 kb -> 21 kb,
// 80 kb -> 102 kb), and the threshold barely moves it (at 20 kb, minR from 0.99 to
// 0.95 changes 8 islands to 47 but their median only from 20.8 to 22.5 kb).
// Fragment length is therefore a property of the window, not of the threshold.
//
// The scales run from 5 kb, which keeps molecules as short as a plasmid in play,
// up to a fiftieth of the molecule: an island covering more than a fiftieth of the
// genome is a trend rather than a feature, and the largest scale that still reports
// several islands is preferred, which is what makes islands long. The finder's
// sigma stays at its default, because a ten-point kernel is ten bases. The table of
// what each scale yields is kept, so the choice can be revisited without
// recomputing anything.

const fs = require('node:fs');

const z = require('..');
const shape = require('./genome-shape');
const { compositionOfRanges } = require('./fasta');
const { gcSegments } = require('./island-segments');

const ALPHA = 0.01; // the significance level: a random window passes 1% of the time
const SAMPLES = 200; // random windows per scale, enough for a 99th percentile
const MIN_WINDOW = 5000;
const MAX_WINDOW = 200000;
const WINDOW_FRACTION = 1 / 50; // an island is at most a fiftieth of the molecule
// A genome whose largest replicon exceeds this holds too many points to keep in
// one array; those molecules are reported as not calibrated.
const MAX_BASES = 64_000_000;
// Written into every cached entry: a batch resumes past what this policy built and
// recomputes anything older. Bump it whenever the scales, the rule or the statistic
// change, so a cache never mixes two grids and calls them one.
const POLICY = 'islands-v4';
const PLOTTER_POLICY = 'plotter-defaults-v3';
const PLOTTER_DEFAULTS = Object.freeze({ window: 20000, sigma: 3, minR: 0.97 });

// The core's smoothing is in points of the curve and its kernel is 6*ceil(sigma)+1
// taps, capped at sigma = 10; with one point per base that is ten bases, which
// cannot smooth anything at island scale. The parameter is therefore kept at the
// finder's default and not searched: a scale of a hundred kilobases is set by
// window, not by the kernel.
const SIGMA = 3;

function sigmaFor() {
  return SIGMA;
}

// Scales advance by a factor of four: 5, 20, 80, 320 kb. The finder runs twice at
// every scale, so the step is also half the cost of a calibration, and the scale
// that wins is the same one a doubling grid picks on the genomes checked.
function windowsFor(length) {
  const ceiling = Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, Math.floor(length * WINDOW_FRACTION)));
  const windows = [];
  for (let window = MIN_WINDOW; window <= ceiling; window *= 4) windows.push(window);
  if (!windows.length) windows.push(Math.min(MIN_WINDOW, Math.max(500, Math.floor(length / 20))));
  return windows;
}

// The core's statistic, as `test/island-calibrate.test.js` pins it: detrend the
// ring through its endpoints, smooth circularly with a Gaussian, then correlate
// the window's values with their position.
function filteredCurve(values, sigma) {
  const n = values.length;
  const origin = Float64Array.from(values);
  if (n > 1) {
    const slope = (origin[n - 1] - origin[0]) / (n - 1);
    for (let i = 1; i < n; i++) origin[i] -= slope * i;
  }

  const half = 3 * Math.ceil(sigma);
  const taps = 2 * half + 1;
  const weights = new Float64Array(taps);
  let total = 0;
  for (let j = 0; j < taps; j++) {
    const x = j - half;
    weights[j] = Math.exp((-0.5 * x * x) / (sigma * sigma));
    total += weights[j];
  }
  for (let j = 0; j < taps; j++) weights[j] /= total;

  const filtered = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < taps; j++) {
      let index = (i - half + j) % n;
      if (index < 0) index += n;
      sum += origin[index] * weights[j];
    }
    filtered[i] = sum;
  }
  return filtered;
}

// The finder's own statistic, mirrored from the core's correlation(): not the
// plain Pearson r but the same scaled form, constant included, so that a level
// measured here can be compared with minR there.
const CORRELATION_SCALE = 3.4641016151; // 2*sqrt(3), truncated as the original

function correlationAt(filtered, begin, window) {
  const n = filtered.length;
  const count = window;
  let xy = 0;
  let y = 0;
  let y2 = 0;
  let index = begin % n;
  for (let i = 0; i < count; i++) {
    const value = filtered[index];
    xy += i * value;
    y += value;
    y2 += value * value;
    index++;
    if (index === n) index = 0;
  }
  const lxy = xy / (count - 1) - y / 2;
  const variance = y2 - (y * y) / count;
  if (!(variance > 0)) return 0;
  return (CORRELATION_SCALE * lxy) / Math.sqrt(variance) / Math.sqrt(count);
}

function percentile(sorted, fraction) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))));
  return sorted[index];
}

// The level a random window of this length reaches, on this genome. The
// statistic is taken in absolute value, so the same level serves the AT-rich and
// the GC-rich search: a window is significant when its linearity, in either
// direction, beats what the genome produces at random.
//
// The windows are laid one window apart, so they do not overlap: overlapping
// samples are not independent, and a tail estimated from them is a tail of fewer
// values than it appears to be. On a molecule too short to hold many windows the
// count falls with the molecule, and a sample of twenty stands in.
function chanceLevel(filtered, window, samples) {
  const n = filtered.length;
  const independent = Math.max(20, Math.floor(n / window));
  const count = Math.min(samples || SAMPLES, independent);
  const values = [];
  for (let i = 0; i < count; i++) {
    const begin = (i * window) % n;
    values.push(Math.abs(correlationAt(filtered, begin, window)));
  }
  values.sort((left, right) => left - right);
  return percentile(values, 1 - ALPHA);
}

function negated(values) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = -values[i];
  return out;
}

// the islands of one direction, with their lengths clipped to the molecule
function islandsOf(values, window, sigma, minR, bases, kind) {
  const result = z.findIsland(values, { window, sigma, minR });
  return result.islands.map((island) => ({
    kind,
    start: island.start,
    end: island.end,
    length: Math.min(island.end, bases) - island.start,
    slope: island.slope
  }));
}

// An island that crosses the end of a circular molecule contributes bases from
// both ends of the replicon. Measure the composition once when the cache is
// built so every later response can show the island's GC content.
function islandsWithComposition(sequence, islands) {
  const length = sequence.length;
  return islands.map((island) => {
    const ranges =
      island.end <= length
        ? [[island.start, island.end]]
        : [[island.start, length], [0, island.end - length]];
    const stats = compositionOfRanges(sequence, ranges);
    return {
      ...island,
      gc: stats.gc,
      gcSkew: stats.gcSkew,
      atSkew: stats.atSkew
    };
  });
}

function describe(islands, parameters) {
  const lengths = islands.map((island) => island.length).sort((left, right) => left - right);
  return {
    ...parameters,
    count: islands.length,
    atRich: islands.filter((island) => island.kind === 'AT-rich').length,
    gcRich: islands.filter((island) => island.kind === 'GC-rich').length,
    medianLength: lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0,
    longest: lengths.length ? lengths[lengths.length - 1] : 0,
    covered: islands.reduce((sum, island) => sum + island.length, 0)
  };
}

// The database record page and the plotter should mean the same thing when they
// use the same defaults. The calibration is useful for plasmids and fragmented
// assemblies, but a complete prokaryotic chromosome gets the explicit parameters
// a reader would enter in the plotter.
function isPlotterChromosome(record, replicon, replicons) {
  if (!record || !replicon || !Array.isArray(replicons) || !replicons.length) return false;
  if (record.kingdom !== 'bacteria' && record.kingdom !== 'archaea') return false;
  if (record.level !== 'complete' && record.level !== 'chromosome') return false;
  const primary = replicons.reduce((largest, candidate) =>
    candidate.length > largest.length ? candidate : largest
  );
  return replicon.name === primary.name;
}

// Islands of one chromosome at the plotter's defaults. Both directions are
// searched, as the database figure shades both AT-rich and GC-rich stretches.
function plotterDefaults(options) {
  const { seqPath, length, gaps, replicon } = options;
  const bases = replicon && replicon.length ? replicon.length : length;
  const sequence = replica(seqPath, replicon, length, gaps);
  const primed = z.zcurve(sequence, 2, true);
  const drawn = new Float64Array(primed.length);
  for (let i = 0; i < primed.length; i++) drawn[i] = -primed[i];

  const parameters = PLOTTER_DEFAULTS;
  const gcRich = islandsOf(
    drawn,
    parameters.window,
    parameters.sigma,
    parameters.minR,
    bases,
    'GC-rich'
  );
  const atRich = islandsOf(
    negated(drawn),
    parameters.window,
    parameters.sigma,
    parameters.minR,
    bases,
    'AT-rich'
  );
  const islands = islandsWithComposition(
    sequence,
    atRich.concat(gcRich).sort((left, right) => left.start - right.start)
  );
  const chosen = describe(islands, parameters);

  return {
    length: bases,
    alpha: null,
    policy: PLOTTER_POLICY,
    table: [chosen],
    chosen,
    reason: 'The Plotter defaults: window 20,000 bp, sigma 3, minR 0.97.',
    islands,
    segments: gcSegments(sequence, islands)
  };
}

// Islands of one molecule, with the parameters chosen from the molecule itself.
function calibrate(options) {
  const { seqPath, length, gaps, replicon } = options;
  const samples = options.samples || SAMPLES;
  const alpha = options.alpha || ALPHA;

  const bases = replicon && replicon.length ? replicon.length : length;
  if (bases > MAX_BASES) {
    return { skipped: 'replicon longer than 64 Mb', length: bases, table: [] };
  }

  const sequence =
    replica(seqPath, replicon, length, gaps);
  const primed = z.zcurve(sequence, 2, true);
  // the figure draws the primed WS curve flipped, so a GC-rich stretch rises.
  // The primed array is dropped here: on a large molecule it is tens of megabytes
  // and every byte counts when several calibrations run at once.
  const drawn = new Float64Array(primed.length);
  for (let i = 0; i < primed.length; i++) drawn[i] = -primed[i];
  primed.fill(0);
  const flipped = negated(drawn);

  // The smoothing does not depend on the scale -- sigma is the finder's default
  // everywhere -- so the smoothed ring is built once for the molecule instead of
  // once per scale.
  const filtered = filteredCurve(drawn, SIGMA);

  const table = [];
  for (const window of windowsFor(bases)) {
    if (window > bases / 4) continue;
    const sigma = SIGMA;
    const minR = chanceLevel(filtered, window, samples);

    // The finder's statistic has a ceiling: a perfectly straight ramp scores
    // sqrt((W+1)/(W-1)) times a correlation, so on a short ring even random
    // windows of this length come close to it. When the chance level reaches the
    // ceiling, the scale cannot tell an island from noise, and it is reported as
    // unusable rather than run at a threshold the finder would reject.
    if (!(minR < 1)) {
      table.push({
        window,
        sigma,
        minR: null,
        usable: false,
        count: 0,
        atRich: 0,
        gcRich: 0,
        medianLength: 0,
        longest: 0,
        covered: 0,
        islands: []
      });
      continue;
    }

    // The drawn profile is the negated cumulative (A+T)-(G+C): its slope is the
    // local GC content relative to the average, so a stretch that rises on it is
    // GC-rich and one that falls is AT-rich. The two searches therefore take the
    // drawn curve for GC-rich and its negation for AT-rich.
    const gcRich = islandsOf(drawn, window, sigma, minR, bases, 'GC-rich');
    const atRich = islandsOf(flipped, window, sigma, minR, bases, 'AT-rich');
    const islands = atRich.concat(gcRich).sort((left, right) => left.start - right.start);
    const summary = describe(islands, { window, sigma, minR });
    table.push({
      ...summary,
      usable: true,
      islands
    });
  }

  const result = choose(table);
  if (result.islands) result.islands = islandsWithComposition(sequence, result.islands);
  return {
    length: bases,
    alpha,
    policy: POLICY,
    table,
    ...result,
    ...(result.islands ? { segments: gcSegments(sequence, result.islands) } : {})
  };
}

// Among the scales where the linearity is significant by construction, take the
// largest one that still reports several islands. The count is a floor, not a
// target: five is the smallest set that shows a distribution of lengths rather
// than one or two anecdotes, and a genome that cannot reach it at any scale falls
// back to three, then to a single island. Preferring the largest such scale is what
// keeps the islands long. The whole table is kept beside the choice, so a different
// rule costs no recomputation.
const CROWDED = 5;
const SPARSE = 3;

function choose(table) {
  const distinguishable = table.filter((entry) => entry.usable !== false);
  const tiers = [
    distinguishable.filter((entry) => entry.count >= CROWDED),
    distinguishable.filter((entry) => entry.count >= SPARSE),
    distinguishable.filter((entry) => entry.count >= 1)
  ];
  const pool = tiers.find((tier) => tier.length);
  if (!pool) {
    return {
      chosen: null,
      reason: distinguishable.length
        ? 'no scale produced a significant island'
        : 'the molecule is too short for any scale to tell an island from noise'
    };
  }
  let best = pool[0];
  for (const entry of pool) {
    if (entry.window > best.window) best = entry;
  }
  const floor = pool[0].count >= CROWDED ? CROWDED : pool[0].count >= SPARSE ? SPARSE : 1;
  return {
    chosen: {
      window: best.window,
      sigma: best.sigma,
      minR: best.minR,
      count: best.count,
      atRich: best.atRich,
      gcRich: best.gcRich,
      medianLength: best.medianLength,
      longest: best.longest,
      covered: best.covered
    },
    islands: best.islands,
    reason: 'The largest scale that still reports at least ' + floor + ' islands.'
  };
}

function replica(seqPath, replicon, length, gaps) {
  if (replicon && replicon.offset !== undefined && replicon.length) {
    return shape.repliconSequence(seqPath, replicon, gaps || []);
  }
  return shape.decodePacked(fs.readFileSync(seqPath), length, gaps || []);
}

module.exports = {
  ALPHA,
  POLICY,
  PLOTTER_POLICY,
  PLOTTER_DEFAULTS,
  SAMPLES,
  MIN_WINDOW,
  MAX_WINDOW,
  MAX_BASES,
  islandsWithComposition,
  sigmaFor,
  windowsFor,
  filteredCurve,
  correlationAt,
  chanceLevel,
  negated,
  islandsOf,
  isPlotterChromosome,
  plotterDefaults,
  calibrate,
  choose
};
