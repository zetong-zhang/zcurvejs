'use strict';

// The database figure: the curve of one window, binned into columns.
//
// The curve itself is not defined here. `server/curve.js` owns it -- the same
// cumulative values the core returns for the sequence, detrended over the
// replicon on screen -- and this module only decides where to look: one point per
// column boundary, and a few dozen samples inside each column for its envelope.
//
// That split is the point. An earlier version carried its own accumulation, its
// own detrend and its own gap arithmetic beside the core's, and the three drifted
// apart: the slope came from the assembly while the window was a chromosome, the
// distance was counted in packed positions while the length was the genome's, and
// the drawn curve started one column in. Now there is one definition of the
// curve and one place to change it.

const curveModule = require('./curve');
const indexModule = require('./genome-index');

const CACHE_LIMIT = 8;
const CACHE = new Map();

// samples inside one column: enough for the envelope, few enough that a window of
// a quarter of a gigabase costs a fraction of a second. The screen cannot show
// more than a few dozen values per column anyway.
const SAMPLES = 32;

function round(value) {
  return Math.round(value * 1e6) / 1e6;
}

function cached(key) {
  if (!CACHE.has(key)) return null;
  const value = CACHE.get(key);
  CACHE.delete(key);
  CACHE.set(key, value);
  return value;
}

function remember(key, value) {
  CACHE.set(key, value);
  while (CACHE.size > CACHE_LIMIT) CACHE.delete(CACHE.keys().next().value);
}

function clampBase(value, fallback, length) {
  if (value === undefined || value === null) return fallback;
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(length, number));
}

// One binning answers every component of one window, so the key leaves the
// component out: the four curves of one figure are one computation.
function windowKey(options) {
  const span = options.end - options.start;
  const count = Math.max(1, Math.min(options.width, span));
  const rotation =
    Number.isInteger(options.rotation)
      ? options.rotation + ':' + (options.ringStart || 0) + ':' + (options.ringLength || options.length)
      : '';
  return [
    options.seqPath,
    options.start,
    options.end,
    count,
    options.prime ? 'p' : 'r',
    // a primed curve is detrended over its replicon, so the same window in two
    // molecules is two pictures
    options.prime ? clampBase(options.primeStart, options.start, options.length) + '-' +
      clampBase(options.primeEnd, options.end, options.length) : '',
    options.strategy || '',
    rotation
  ].join(':');
}

function columns(options) {
  const { seqPath, length, gaps, start, end, width } = options;
  const prime = Boolean(options.prime);
  const span = end - start;
  const count = Math.max(1, Math.min(width, span));
  const key = windowKey(options);

  const hit = cached(key);
  if (hit) return { ...hit, cached: true };

  // the range the curve belongs to, and the range it is detrended over
  const primeFrom = clampBase(options.primeStart, start, length);
  const primeTo = Math.max(primeFrom + 2, clampBase(options.primeEnd, end, length));
  const strategy =
    options.strategy || (span / count >= indexModule.BLOCK ? 'counted' : 'walked');

  const baselineBase = clampBase(options.baseline, 0, length);
  const rotated = Number.isInteger(options.rotation);
  const curve = rotated
    ? curveModule.ringCurveOf({
        seqPath,
        length,
        gaps,
        ringStart: options.ringStart,
        ringLength: options.ringLength,
        rotation: options.rotation,
        prime
      })
    : curveModule.curveOf({
        seqPath,
        length,
        gaps,
        zero: baselineBase,
        from: primeFrom,
        to: primeTo,
        prime,
        strategy
      });

  const min = [];
  const max = [];
  const sample = [];
  for (let c = 0; c < curveModule.COMPONENTS; c++) {
    min.push(new Float64Array(count + 1).fill(Infinity));
    max.push(new Float64Array(count + 1).fill(-Infinity));
    sample.push(new Float64Array(count + 1));
  }

  try {
    // the first point is the value after the window's first base: a curve starts
    // on a base, not before one
    const firstBase = Math.min(end, start + 1);
    const firstValue = curve.at(firstBase);
    for (let c = 0; c < curveModule.COMPONENTS; c++) {
      sample[c][0] = firstValue[c];
      min[c][0] = firstValue[c];
      max[c][0] = firstValue[c];
    }

    let previous = firstBase;
    for (let j = 1; j <= count; j++) {
      const boundary = Math.max(
        previous,
        Math.min(end, start + Math.round((j * span) / count))
      );

      // the envelope of the stretch that ends here: its two ends and a fixed
      // number of samples between them
      const spanHere = boundary - previous;
      const steps = spanHere > 1 ? Math.min(SAMPLES, spanHere - 1) : 0;

      // the stretch opens where the previous one closed, and that value belongs
      // to this envelope as much as the ones inside
      const opening = curve.at(previous);
      for (let c = 0; c < curveModule.COMPONENTS; c++) {
        if (opening[c] < min[c][j]) min[c][j] = opening[c];
        if (opening[c] > max[c][j]) max[c][j] = opening[c];
      }
      for (let step = 1; step <= steps; step++) {
        const position = previous + Math.round((step * spanHere) / (steps + 1));
        if (position <= previous || position >= boundary) continue;
        const values = curve.at(position);
        for (let c = 0; c < curveModule.COMPONENTS; c++) {
          if (values[c] < min[c][j]) min[c][j] = values[c];
          if (values[c] > max[c][j]) max[c][j] = values[c];
        }
      }

      const values = curve.at(boundary);
      for (let c = 0; c < curveModule.COMPONENTS; c++) {
        sample[c][j] = values[c];
        if (values[c] < min[c][j]) min[c][j] = values[c];
        if (values[c] > max[c][j]) max[c][j] = values[c];
      }
      previous = boundary;
    }
  } finally {
    curve.close();
  }

  const result = {
    start,
    end,
    length,
    columns: count + 1,
    prime,
    strategy,
    min: min.map((values) => Array.from(values, round)),
    max: max.map((values) => Array.from(values, round)),
    sample: sample.map((values) => Array.from(values, round)),
    // the extremes of the drawn window, without the opening level
    stats: min.map((values, c) => ({
      min: round(Math.min(...Array.from(values).slice(1))),
      max: round(Math.max(...Array.from(max[c]).slice(1)))
    }))
  };

  remember(key, result);
  return result;
}

// ------------------------------------------------------------------ workers

const POOL_SIZE = 2;
const workers = [];
const waiting = new Map();
let nextId = 1;
const queue = [];
const IDLE_SHUTDOWN = 5000;
let idleTimer = null;

function armIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!queue.length && !waiting.size) closeWorkers();
  }, IDLE_SHUTDOWN);
}

function spawn() {
  const { Worker } = require('node:worker_threads');
  const worker = new Worker(require.resolve('./plot-worker.js'));
  worker.unref();
  worker.on('message', (message) => {
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(message.error));
    pending.worker.busy = false;
    drain();
  });
  worker.on('error', (error) => {
    for (const [id, pending] of waiting) {
      if (pending.worker === worker) {
        waiting.delete(id);
        pending.reject(error);
      }
    }
    const index = workers.indexOf(worker);
    if (index >= 0) workers.splice(index, 1);
    drain();
  });
  worker.busy = false;
  workers.push(worker);
  return worker;
}

function drain() {
  while (queue.length) {
    let worker = workers.find((candidate) => !candidate.busy);
    if (!worker && workers.length < POOL_SIZE) worker = spawn();
    if (!worker) return;
    const job = queue.shift();
    worker.busy = true;
    job.worker = worker;
    waiting.set(job.id, job);
    worker.postMessage({ id: job.id, options: job.options });
  }
  armIdle();
}

const running = new Map();

// The page asks for one component per request, and one figure is four of them.
// Without this the same window is binned four times.
function columnsAsync(options) {
  const key = windowKey(options);

  const hit = cached(key);
  if (hit) return Promise.resolve({ ...hit, cached: true });

  const inFlight = running.get(key);
  if (inFlight) return inFlight;

  const promise = new Promise((resolve, reject) => {
    queue.push({ id: nextId++, options, resolve, reject, worker: null });
    drain();
  }).finally(() => {
    running.delete(key);
  });

  running.set(key, promise);
  return promise;
}

function closeWorkers() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  for (const worker of workers.splice(0)) worker.terminate();
}

module.exports = { columns, columnsAsync, closeWorkers };
