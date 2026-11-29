'use strict';

// The shape of a cumulative Z-curve, read as the number of monotone runs.
//
// RY and MK are classified independently from their cumulative curves. CDS
// skew is used only as a fallback when neither forms a V.
//
// A bacterial chromosome has one replication origin and one terminus, so its
// MK disparity falls from one to the other and climbs back: a V, two
// runs. A genome whose curve carries two maxima and two minima turns four times
// and is reported as a Z; drawn as a line it shows three strokes, because the
// reading starts inside one of the four runs and splits it in two.
//
// Runs on a ring always come in pairs -- up, down, up, down -- so an odd count
// is not a shape, it is a cut. The series is therefore rotated to begin at its
// maximum before the runs are counted, which makes the count independent of
// where the sequence happens to start.
//
// Anything that is neither two nor four runs is left unclassified rather than
// forced into a label: the label decides whether the reader is told the curve
// can be read for an origin at all.

const SAMPLES = 2000;
const SMOOTH_FRACTION = 0.01;
const DEADBAND = 0.2;
const MIN_AMPLITUDE = 0.15;
const MIN_QUALITY = 0.8;
const ORIENTATION_CORRELATION = 0.1;
const cdsSkew = require('../web/cds-skew');

// A cumulative disparity need not return to its starting value: the whole
// sequence may carry a net skew. Closing the series through its endpoints
// removes that drift before the ring is examined. Without this step, the jump
// across the cut can be the steepest change in the series and make every real
// slope look flat.
function closeEndpoints(values) {
  const n = values.length;
  const out = Float64Array.from(values);
  if (n < 2) return out;
  const drift = (values[n - 1] - values[0]) / (n - 1);
  for (let i = 0; i < n; i++) out[i] -= drift * i;
  return out;
}

function decimate(values, count = SAMPLES) {
  const n = values.length;
  if (n <= count) return Float64Array.from(values);
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * n) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * n) / count));
    let sum = 0;
    for (let j = from; j < to; j++) sum += values[j];
    out[i] = sum / (to - from);
  }
  return out;
}

// circular moving average, so the ends of a chromosome are not special
function smooth(values, taps) {
  const n = values.length;
  if (taps <= 1 || n === 0) return Float64Array.from(values);
  const half = Math.floor(taps / 2);
  const at = (index) => values[((index % n) + n) % n];
  const out = new Float64Array(n);
  let sum = 0;
  for (let i = -half; i <= half; i++) sum += at(i);
  for (let i = 0; i < n; i++) {
    out[i] = sum / taps;
    sum += at(i + half + 1) - at(i - half);
  }
  return out;
}

// start the series at its highest point, so the first run goes down and the
// count does not depend on where the sequence was cut
function rotateToMaximum(values) {
  const n = values.length;
  let peak = 0;
  for (let i = 1; i < n; i++) if (values[i] > values[peak]) peak = i;
  const out = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) out[i] = values[(peak + i) % n];
  return out;
}

function range(values) {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return { low, high, span: high - low };
}

function extremaOf(values) {
  let peak = 0;
  let trough = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[peak]) peak = i;
    if (values[i] < values[trough]) trough = i;
  }
  return { peak, trough };
}

function basePosition(index, length, samples) {
  if (!length || !samples) return null;
  return Math.min(length - 1, Math.floor(((index + 0.5) * length) / samples));
}

// the runs of one sign, with a dead band that keeps rounding noise flat
function runsOf(values, deadband) {
  const runs = [];
  for (let i = 0; i + 1 < values.length; i++) {
    const delta = values[i + 1] - values[i];
    const sign = delta > deadband ? 1 : delta < -deadband ? -1 : 0;
    if (sign === 0) continue;
    const last = runs[runs.length - 1];
    if (last && last.sign === sign) {
      last.to = i + 1;
      continue;
    }
    runs.push({ sign, from: i, to: i + 1 });
  }
  return runs;
}

// how far the series travels inside a run
function amplitudeOf(values, run) {
  let low = Infinity;
  let high = -Infinity;
  for (let i = run.from; i <= run.to && i < values.length; i++) {
    const value = values[i];
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return high - low;
}

// how much of the curve the straight lines through the turn points explain
function qualityOf(values, turns) {
  if (turns.length < 2) return 0;
  let mean = 0;
  for (const value of values) mean += value;
  mean /= values.length;

  let residual = 0;
  let total = 0;
  for (let i = 0; i < turns.length; i++) {
    const from = turns[i];
    const to = i + 1 < turns.length ? turns[i + 1] : values.length - 1;
    if (to <= from) continue;
    const start = values[from];
    const end = values[to];
    for (let step = from; step <= to; step++) {
      const t = (step - from) / (to - from);
      const fitted = start + (end - start) * t;
      residual += (values[step] - fitted) ** 2;
      total += (values[step] - mean) ** 2;
    }
  }
  if (total === 0) return 0;
  return Math.max(0, 1 - residual / total);
}

// Pearson correlation of two cumulative series after the same endpoint closing
// used for shape classification. A positive Full-V correlation means that the
// MK peak and the RY trough no longer identify the same end of the chromosome.
function correlation(left, right, options = {}) {
  const count = options.samples || SAMPLES;
  const length = Math.min(left.length, right.length);
  if (length < 2) return null;
  const x = decimate(closeEndpoints(left.slice(0, length)), count);
  const y = decimate(closeEndpoints(right.slice(0, length)), count);
  const size = Math.min(x.length, y.length);

  let meanX = 0;
  let meanY = 0;
  for (let index = 0; index < size; index++) {
    meanX += x[index];
    meanY += y[index];
  }
  meanX /= size;
  meanY /= size;

  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let index = 0; index < size; index++) {
    const dx = x[index] - meanX;
    const dy = y[index] - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }
  const denominator = Math.sqrt(varianceX * varianceY);
  return denominator > 0 ? covariance / denominator : null;
}

function classify(series, options = {}) {
  const samples = options.samples || SAMPLES;
  const decimated = decimate(closeEndpoints(series), samples);
  if (decimated.length < 16) {
    return {
      shape: 'other',
      runs: 0,
      turns: [],
      amplitude: 0,
      quality: 0,
      peak: null,
      trough: null,
      samples: decimated.length
    };
  }
  const taps = Math.max(3, Math.round(decimated.length * SMOOTH_FRACTION) | 1);
  const smoothedBase = smooth(decimated, taps);
  const extrema = extremaOf(smoothedBase);
  const peak = basePosition(extrema.peak, series.length, decimated.length);
  const trough = basePosition(extrema.trough, series.length, decimated.length);
  const smoothed = rotateToMaximum(smoothedBase);
  const { span } = range(smoothed);
  if (!(span > 0)) {
    return {
      shape: 'other',
      runs: 0,
      turns: [],
      amplitude: 0,
      quality: 0,
      peak,
      trough,
      samples: decimated.length
    };
  }

  // the dead band is a share of the steepest step, not of the whole range: a
  // curve that crosses its range in a thousand samples moves a thousandth of it
  // per sample, and a range-sized band would call every step flat
  let steepest = 0;
  for (let i = 0; i + 1 < smoothed.length; i++) {
    const delta = Math.abs(smoothed[i + 1] - smoothed[i]);
    if (delta > steepest) steepest = delta;
  }
  const raw = runsOf(smoothed, steepest * DEADBAND);
  const kept = raw.filter((run) => amplitudeOf(smoothed, run) >= span * MIN_AMPLITUDE);

  const merged = [];
  for (const run of kept) {
    const last = merged[merged.length - 1];
    if (last && last.sign === run.sign) last.to = run.to;
    else merged.push({ sign: run.sign, from: run.from, to: run.to });
  }

  const turns = merged.map((run) => run.from);
  const quality = qualityOf(smoothed, turns);
  const labelled = merged.length === 2 ? 'V' : merged.length === 4 ? 'Z' : 'other';

  return {
    shape: quality >= MIN_QUALITY ? labelled : 'other',
    runs: merged.length,
    turns,
    amplitude: span,
    quality,
    peak,
    trough,
    samples: decimated.length
  };
}

function vTypeFor(ryShape, mkShape, cdsShape = 'other') {
  const ry = ryShape === 'V';
  const mk = mkShape === 'V';
  if (ry && mk) return 'Full-V';
  if (ry) return 'RY-V';
  if (mk) return 'MK-V';
  if (cdsShape === 'V') return 'CDS-V';
  return 'Neither';
}

function summarizeVTypes(types) {
  if (!types.length) return 'Neither';
  const unique = new Set(types);
  if (unique.size === 1) return types[0];
  const hasV = types.some((type) => type !== 'Neither');
  return hasV ? 'Mixed' : 'Neither';
}

function vPointsFor(ry, mk, cds = null, ryMkCorrelation = null) {
  if (
    ry.shape === 'V' &&
    mk.shape === 'V' &&
    Number.isFinite(ryMkCorrelation) &&
    ryMkCorrelation > ORIENTATION_CORRELATION
  ) {
    return { source: 'MK', pORI: mk.trough, pTER: mk.peak };
  }
  if (mk.shape === 'V') {
    return { source: 'MK', pORI: mk.peak, pTER: mk.trough };
  }
  if (ry.shape === 'V') {
    return { source: 'RY', pORI: ry.trough, pTER: ry.peak };
  }
  if (cds && cds.shape === 'V') {
    return { source: 'CDS', pORI: cds.trough, pTER: cds.peak };
  }
  return { source: null, pORI: null, pTER: null };
}

function vPointsForGenome(chromosomes) {
  const chromosome =
    chromosomes.find((entry) => entry.MK && entry.MK.shape === 'V') ||
    chromosomes.find((entry) => entry.RY && entry.RY.shape === 'V') ||
    chromosomes.find((entry) => entry.CDS && entry.CDS.shape === 'V') ||
    null;
  if (!chromosome) {
    return { chromosome: null, source: null, pORI: null, pTER: null };
  }
  return {
    chromosome,
    ...vPointsFor(
      chromosome.RY,
      chromosome.MK,
      chromosome.CDS,
      chromosome.ryMkCorrelation
    )
  };
}

// the 2-bit payload the store keeps: A=0 C=1 G=2 T=3, gaps left out
function decodePacked(buffer, length, gaps = []) {
  const bytes = new Uint8Array(buffer);
  const codes = 'ACGT';
  const out = Buffer.allocUnsafe(length);
  let gapIndex = 0;
  let packed = 0;
  for (let position = 0; position < length; position++) {
    if (gapIndex < gaps.length && position > gaps[gapIndex][1]) gapIndex++;
    if (gapIndex < gaps.length && position >= gaps[gapIndex][0]) {
      out[position] = 0x4e; // N
      continue;
    }
    const byte = bytes[packed >> 2];
    out[position] = codes.charCodeAt((byte >> (6 - 2 * (packed & 3))) & 3);
    packed++;
  }
  return out;
}

// Where a genome position sits in the packed stream, gaps removed. Gaps are
// sorted and disjoint, so the walk is short and monotone.
function packedBefore(gaps, position) {
  let packed = position;
  for (const [from, to] of gaps) {
    if (from >= position) break;
    packed -= Math.min(to, position - 1) - from + 1;
  }
  return packed;
}

// The bases of one replicon, without touching the rest of the file.
//
// The whole-genome decode this replaces allocated a buffer the size of the
// genome -- three gigabytes for a mammal -- inside the request handler, which
// blocks the event loop while the page is waiting for its curves. Here only the
// bytes that cover the replicon are read, and only its own bases are written
// out.
function repliconSequence(seqPath, replicon, gaps = []) {
  const fs = require('node:fs');
  const codes = 'ACGT';

  const from = replicon.offset;
  const to = from + replicon.length;
  const inside = gaps.filter(([start, end]) => end >= from && start < to);

  const firstPacked = packedBefore(gaps, from);
  let absent = 0;
  for (const [start, end] of inside) {
    absent += Math.min(end, to - 1) - Math.max(start, from) + 1;
  }
  const packedLength = to - from - absent;
  const byteStart = Math.floor(firstPacked / 4);
  const byteEnd = Math.ceil((firstPacked + packedLength) / 4);

  const bytes = Buffer.allocUnsafe(Math.max(0, byteEnd - byteStart));
  if (bytes.length) {
    const fd = fs.openSync(seqPath, 'r');
    try {
      let read = 0;
      while (read < bytes.length) {
        const got = fs.readSync(fd, bytes, read, bytes.length - read, byteStart + read);
        if (got <= 0) break;
        read += got;
      }
      if (read < bytes.length) bytes.fill(0x4e, read); // a truncated file reads as N
    } finally {
      fs.closeSync(fd);
    }
  }

  const out = Buffer.allocUnsafe(to - from);
  let packed = firstPacked;
  let gap = 0;
  for (let position = from, i = 0; position < to; position++, i++) {
    while (gap < inside.length && position > inside[gap][1]) gap++;
    if (gap < inside.length && position >= inside[gap][0]) {
      out[i] = 0x4e;
      continue;
    }
    const index = (packed >> 2) - byteStart;
    const byte = index >= 0 && index < bytes.length ? bytes[index] : 0;
    out[i] = codes.charCodeAt((byte >> (6 - 2 * (packed & 3))) & 3);
    packed++;
  }
  return out;
}

module.exports = {
  cdsSkew,
  classify,
  closeEndpoints,
  correlation,
  decodePacked,
  repliconSequence,
  summarizeVTypes,
  vPointsForGenome,
  vPointsFor,
  vTypeFor,
  SAMPLES,
  SMOOTH_FRACTION,
  DEADBAND,
  MIN_AMPLITUDE,
  MIN_QUALITY,
  ORIENTATION_CORRELATION
};
