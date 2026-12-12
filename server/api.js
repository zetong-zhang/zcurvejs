'use strict';

// The JSON and binary endpoints.  Everything heavy is a call into the addon;
// this file only validates arguments, keeps sequences alive between requests,
// and picks a response shape.

const fs = require('node:fs');
const database = require('./database');
const databasePlot = require('./database-plot');
const genomeShape = require('./genome-shape');
const cpgIndex = require('./cpg-index');
const repliconRoles = require('./replicon-roles');
const doric = require('./doric');
const orifinderarch = require('./orifinderarch');
const genbankOrigins = require('./genbank-origins');
const topology = require('./topology');
const exporter = require('./export');
const islandCache = require('./island-cache');
const { gcSegments } = require('./island-segments');
const cdsSkew = require('../web/cds-skew');
const cpgProfile = require('../web/cpg-profile');
const { composition, compositionOfRanges, parseAll } = require('./fasta');
const { encodeRecords } = require('./encode');
const zcurvejs = require('..');

const MAX_BASES = 50_000_000;
const MAX_BODY = 64 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'the request body is larger than 64 MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = (await readBody(req)).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  try {
    const value = JSON.parse(raw);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new HttpError(400, 'the body must be a JSON object');
    }
    return value;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'the body is not valid JSON');
  }
}

// The stored table keeps genes and CDSs; the plotter wants one row per feature
// with a CDS folded into its parent gene, which is what the GenBank parser does.
// Coordinates are replicon-local in the store and concatenated in the sequence,
// so each replicon's offset is added here.
// Some products in the store kept the opening quote of the GenBank qualifier
// and lost the line after it. The quote is dropped on the way out; the missing
// tail cannot be invented here.
function cleanQualifier(value) {
  return String(value || '').replace(/^"+/, '').replace(/"+$/, '').trim();
}

function plotterFeatures(features, replicons) {
  const genes = features.filter((feature) => feature.key === 'g');
  const geneKeys = new Set(genes.map((feature) => feature.qualifiers.locus_tag).filter(Boolean));
  const cdss = features.filter((feature) => feature.key === 'c');
  const cdsByLocus = new Map(
    cdss.filter((feature) => feature.qualifiers.locus_tag)
      .map((feature) => [feature.qualifiers.locus_tag, feature])
  );
  const cdsBySpan = new Map(
    cdss.map((feature) => {
      let end = 0;
      for (const [, to] of feature.intervals) if (to > end) end = to;
      let start = Infinity;
      for (const [from] of feature.intervals) if (from < start) start = from;
      return [start - 1 + ':' + end, feature];
    })
  );
  const geneSpans = new Set(
    genes.flatMap((feature) => feature.intervals.map(([from, to]) => from - 1 + ':' + to))
  );

  const visible = [];
  for (const feature of features) {
    if (feature.key === 's') continue;
    if (!feature.intervals.length) continue;
    let end = 0;
    for (const [, to] of feature.intervals) if (to > end) end = to;
    let start = Infinity;
    for (const [from] of feature.intervals) if (from < start) start = from;
    const span = start - 1 + ':' + end;

    if (feature.key === 'c') {
      const tag = feature.qualifiers.locus_tag;
      if (tag && geneKeys.has(tag)) continue;
      if (geneSpans.has(span)) continue;
    }

    // a gene that a CDS describes keeps the CDS's product: the reader wants one
    // row per feature, and the name of the protein is on the CDS
    const qualifiers = { ...feature.qualifiers };
    let cds = null;
    let partner = null;
    if (feature.key === 'g') {
      const tag = qualifiers.locus_tag;
      cds = tag ? cdsByLocus.get(tag) : null;
      if (cds && cds.qualifiers) {
        if (!qualifiers.product && cds.qualifiers.product) qualifiers.product = cds.qualifiers.product;
      }
      partner = cdsBySpan.get(span);
      if (partner && partner.qualifiers && !qualifiers.product && partner.qualifiers.product) {
        qualifiers.product = partner.qualifiers.product;
      }
    }

    const offset =
      replicons && replicons[feature.replicon] ? replicons[feature.replicon].offset : 0;
    const replicon = replicons && replicons[feature.replicon] ? replicons[feature.replicon].name : '';
    // A gene on a circular molecule can be annotated as two intervals, one at
    // each end. Taking the smallest start and the largest end would make it a
    // single box across the whole sequence, so every interval travels as its
    // own segment and the page draws each of them.
    const segments = feature.intervals
      .map(([from, to]) => [from - 1 + offset, to + offset])
      .sort((a, b) => a[0] - b[0]);
    visible.push({
      type:
        feature.key === 'c'
          ? 'CDS'
          : feature.key === 'g'
            ? 'gene'
            : feature.key || 'misc_feature',
      start: start - 1 + offset,
      end: end + offset,
      segments,
      strand: feature.strand,
      coding: feature.key === 'c' || Boolean(cds || partner),
      // the table below wants the three names apart, not only the one label
      locus: cleanQualifier(qualifiers.locus_tag),
      gene: cleanQualifier(qualifiers.gene),
      product: cleanQualifier(qualifiers.product),
      replicon,
      label:
        cleanQualifier(qualifiers.product) ||
        cleanQualifier(qualifiers.gene) ||
        cleanQualifier(qualifiers.locus_tag) ||
        ''
    });
  }
  return visible.slice(0, 20000);
}

function json(res, status, value) {
  const text = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store'
  });
  res.end(text);
}

function binary(res, floats, headers) {
  const body = Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength);
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': body.length,
    'cache-control': 'no-store',
    ...headers
  });
  res.end(body);
}

function number(value, name, fallback) {
  if (value === undefined || value === null) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new HttpError(400, name + ' must be a number');
  }
  return parsed;
}

function integer(value, name, fallback) {
  const parsed = number(value, name, fallback);
  if (!Number.isInteger(parsed)) {
    throw new HttpError(400, name + ' must be an integer');
  }
  return parsed;
}

function rotationOffsets(value) {
  if (value === undefined || value === null || value === '') return null;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new HttpError(400, 'rotations must be a JSON object');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'rotations must be a JSON object');
  }
  const out = {};
  for (const [name, offset] of Object.entries(parsed)) {
    const key = String(name).trim();
    if (!key) continue;
    const value = Number(offset);
    if (!Number.isInteger(value)) {
      throw new HttpError(400, 'rotation for ' + key + ' must be an integer');
    }
    if (value !== 0) out[key] = value;
  }
  return out;
}

function boolean(value, name, fallback) {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== 'boolean') {
    throw new HttpError(400, name + ' must be a boolean');
  }
  return value;
}

// The opposite of a series, used by the flipped finders.  It is one extra copy;
// the sequences the server keeps are capped at 50 Mbase already.
function negate(values) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = -values[i];
  }
  return out;
}

// Three decimals is plenty for a plot and keeps the JSON small.
function round(value) {
  return Math.round(value * 1000) / 1000;
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function stats(values) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return {
    length: values.length,
    min: values.length ? min : 0,
    max: values.length ? max : 0,
    end: values.length ? values[values.length - 1] : 0
  };
}

const cdsCurveCache = new Map();
const CDS_CURVE_CACHE_LIMIT = 8;
const cpgIslandCache = new Map();
const CPG_ISLAND_CACHE_LIMIT = 8;

function cdsCurveSteps(accession, replicon, repliconIndex) {
  const key = [accession, repliconIndex, replicon.name, replicon.length].join(':');
  if (cdsCurveCache.has(key)) {
    const value = cdsCurveCache.get(key);
    cdsCurveCache.delete(key);
    cdsCurveCache.set(key, value);
    return value;
  }
  const features = database.featuresOf(accession) || [];
  const genes = cdsSkew.cdsGenes(features, replicon.length, {
    format: 'server',
    replicon: repliconIndex
  });
  if (genes.length < cdsSkew.MIN_CDS) return null;
  const positions = Float64Array.from(genes, (gene) => Math.round(gene.position));
  const values = new Float64Array(genes.length);
  let value = 0;
  for (let i = 0; i < genes.length; i++) {
    value += genes[i].step;
    values[i] = value;
  }
  const curve = { positions, values, final: value, length: replicon.length };
  cdsCurveCache.set(key, curve);
  while (cdsCurveCache.size > CDS_CURVE_CACHE_LIMIT) {
    cdsCurveCache.delete(cdsCurveCache.keys().next().value);
  }
  return curve;
}

function cdsRawAt(curve, position) {
  let low = 0;
  let high = curve.positions.length - 1;
  let found = -1;
  const target = Math.max(0, Math.min(curve.length - 1, position));
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (curve.positions[middle] <= target) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found < 0 ? 0 : curve.values[found];
}

function cdsValueAt(curve, position, prime) {
  const target = Math.max(0, Math.min(curve.length - 1, position));
  const value = cdsRawAt(curve, target);
  return prime ? value - (curve.final / Math.max(1, curve.length - 1)) * target : value;
}

function cdsRingValueAt(curve, position, rotation, prime) {
  const length = curve.length;
  const local = Math.max(0, Math.min(length, Math.round(position)));
  const shift = ((rotation % length) + length) % length;
  const split = length - shift;
  const startRaw = cdsRawAt(curve, 0);
  const offsetRaw = cdsRawAt(curve, shift);
  const value =
    local <= split
      ? cdsRawAt(curve, shift + local) - offsetRaw
      : curve.final - offsetRaw + cdsRawAt(curve, local - split) - startRaw;
  return prime
    ? value - (curve.final / Math.max(1, length - 1)) * Math.max(0, local - 1)
    : value;
}

function binSeriesAt(at, start, end, width) {
  const span = end - start;
  const count = Math.max(1, Math.min(width, span));
  const min = new Float64Array(count + 1).fill(Infinity);
  const max = new Float64Array(count + 1).fill(-Infinity);
  const sample = new Float64Array(count + 1);

  const firstBase = Math.min(end, start + 1);
  const firstValue = at(firstBase);
  sample[0] = firstValue;
  min[0] = firstValue;
  max[0] = firstValue;

  let previous = firstBase;
  for (let column = 1; column <= count; column++) {
    const boundary = Math.max(
      previous,
      Math.min(end, start + Math.round((column * span) / count))
    );
    const spanHere = boundary - previous;
    const steps = spanHere > 1 ? Math.min(32, spanHere - 1) : 0;

    const opening = at(previous);
    min[column] = Math.min(min[column], opening);
    max[column] = Math.max(max[column], opening);
    for (let step = 1; step <= steps; step++) {
      const position = previous + Math.round((step * spanHere) / (steps + 1));
      if (position <= previous || position >= boundary) continue;
      const value = at(position);
      min[column] = Math.min(min[column], value);
      max[column] = Math.max(max[column], value);
    }
    const value = at(boundary);
    sample[column] = value;
    min[column] = Math.min(min[column], value);
    max[column] = Math.max(max[column], value);
    previous = boundary;
  }

  return {
    columns: count + 1,
    min: Array.from(min, round),
    max: Array.from(max, round),
    sample: Array.from(sample, round),
    stats: {
      min: round(Math.min(...Array.from(min).slice(1))),
      max: round(Math.max(...Array.from(max).slice(1)))
    }
  };
}

function createApi(store) {
  // The record a request refers to: the first one unless `index` says otherwise.
  function recordOf(entry, body) {
    const index = integer(body.index, 'index', 0);
    if (index < 0 || index >= entry.records.length) {
      throw new HttpError(400, 'index must be in [0, ' + entry.records.length + ')');
    }
    return entry.records[index];
  }

  function requireEntry(body) {
    const id = body && body.id;
    if (typeof id !== 'string' || !id) {
      throw new HttpError(400, 'body.id must name a sequence from /api/open');
    }
    const entry = store.get(id);
    if (!entry) {
      throw new HttpError(410, 'that sequence is no longer in memory; open it again');
    }
    return entry;
  }

  // The component and its prime flag, in the shape the addon wants.
  function series(entry, body) {
    const component = integer(body.component, 'component', 0);
    const componentCount = zcurvejs.COMPONENTS.length + 2;
    if (component < 0 || component >= componentCount) {
      throw new HttpError(400, 'component must be in [0, ' + componentCount + ')');
    }
    const prime = boolean(body.prime, 'prime', false);
    const record = recordOf(entry, body);
    let values;
    if (component === zcurvejs.COMPONENTS.length) {
      values = cdsSkew.curve(record.features || [], record.bytes.length, {
        format: 'plotter'
      });
      if (!values) {
        throw new HttpError(
          422,
          'CDS Skew is unavailable: at least ' + cdsSkew.MIN_CDS + ' CDS records are required'
        );
      }
      if (prime) values = cdsSkew.detrend(values);
    } else if (component === zcurvejs.COMPONENTS.length + 1) {
      values = cpgProfile.curve(record.bytes, prime);
    } else {
      values = zcurvejs.zcurve(record.bytes, component, prime);
    }
    return {
      component,
      prime,
      values,
      record
    };
  }

  // A circular island may continue past the end of the sequence, so its
  // composition is measured over the two ranges that make up the island.
  function ringRanges(start, end, length) {
    if (end <= length) return [[start, end]];
    return [[start, length], [0, end - length]];
  }

  function islandWithComposition(bytes, island, length) {
    const stats = compositionOfRanges(bytes, ringRanges(island.start, island.end, length));
    return {
      ...island,
      gc: stats.gc,
      gcSkew: stats.gcSkew,
      atSkew: stats.atSkew
    };
  }

  // Older island-cache files predate the GC-content column. Fill that field on
  // demand from the selected replicon, leaving newer cache entries untouched.
  function repliconIslandsWithComposition(accession, entry, wanted) {
    const islands = Array.isArray(entry.islands) ? entry.islands : [];
    const missingComposition = islands.some((island) => !Number.isFinite(island.gc));
    const missingSegments =
      !Array.isArray(entry.segments) || (islands.length > 0 && entry.segments.length === 0);
    if (!missingComposition && !missingSegments) {
      return { entry, replicon: null };
    }
    const detail = database.detail(accession);
    if (!detail) return { entry, replicon: null };
    const replicons = detail.replicons || [];
    const replicon =
      replicons.find((item) => item.name === wanted) ||
      replicons[0] ||
      null;
    if (!replicon) return { entry, replicon: null };
    const sequence = genomeShape.repliconSequence(
      database.sequencePath(accession),
      replicon,
      detail.gaps || []
    );
    return {
      entry: {
        ...entry,
        islands: missingComposition
          ? islands.map((island) =>
              Number.isFinite(island.gc)
                ? island
                : islandWithComposition(sequence, island, replicon.length)
            )
          : islands,
        segments: missingSegments
          ? gcSegments(sequence, islands)
          : entry.segments
      },
      replicon
    };
  }

  const routes = {
    // The sequences go up once; every later request names them by id.
    async open(req, res) {
      const body = await readBody(req);
      const parsed = parseAll(body.toString('utf8'));
      if (parsed.records.length === 0) {
        throw new HttpError(400, 'the sequence is empty');
      }
      let total = 0;
      for (const record of parsed.records) {
        total += record.sequence.length;
      }
      if (total > MAX_BASES) {
        throw new HttpError(413, 'the input is longer than 50 Mbase');
      }

      const records = parsed.records.map((record) => ({
        header: record.header,
        bytes: Buffer.from(record.sequence, 'latin1'),
        accession: record.accession || '',
        description: record.description || '',
        organism: record.organism || '',
        topology: record.topology || '',
        molecule: record.molecule || '',
        features: record.features || []
      }));
      const first = records[0];
      const meta = {
        ...composition(first.bytes),
        header: first.header,
        records: records.length,
        fasta: parsed.fasta,
        format: parsed.format,
        accession: first.accession,
        description: first.description,
        organism: first.organism,
        topology: first.topology,
        molecule: first.molecule,
        features: first.features,
        list: records.map((record, index) => ({
          index,
          header: record.header,
          length: record.bytes.length,
          features: record.features.length
        }))
      };
      const id = store.put(records, meta);
      json(res, 200, { id, ...meta });
    },

    // A record already parsed by the browser: reopening a rotated sequence must
    // keep its annotation table, which a FASTA round trip cannot carry.
    async 'open-record'(req, res) {
      const body = await readJson(req);
      const input = body.record;
      if (!input || typeof input.sequence !== 'string' || !input.sequence.length) {
        throw new HttpError(400, 'the record is empty');
      }
      if (input.sequence.length > MAX_BASES) {
        throw new HttpError(413, 'the input is longer than 50 Mbase');
      }
      const features = Array.isArray(input.features)
        ? input.features.slice(0, 20000).map((feature) => ({
            type: String(feature.type || 'misc_feature'),
            start: Number(feature.start) || 0,
            end: Number(feature.end) || 0,
            strand: Number(feature.strand) < 0 ? -1 : 1,
            label: String(feature.label || ''),
            coding: Boolean(feature.coding),
            wraps: Boolean(feature.wraps),
            segments: Array.isArray(feature.segments)
              ? feature.segments.map(([from, to]) => [Number(from) || 0, Number(to) || 0])
              : undefined
          }))
        : [];
      const bytes = Buffer.from(input.sequence, 'latin1');
      const record = {
        header: String(input.header || ''),
        bytes,
        accession: String(input.accession || ''),
        description: String(input.description || ''),
        organism: String(input.organism || ''),
        topology: String(input.topology || ''),
        molecule: String(input.molecule || ''),
        features
      };
      const meta = {
        ...composition(bytes),
        header: record.header,
        records: 1,
        fasta: false,
        format: String(input.format || 'record'),
        accession: record.accession,
        description: record.description,
        organism: record.organism,
        topology: record.topology,
        molecule: record.molecule,
        features,
        list: [{ index: 0, header: record.header, length: bytes.length, features: features.length }]
      };
      const id = store.put([record], meta);
      json(res, 200, { id, ...meta });
    },

    async zcurve(req, res) {
      const body = await readJson(req);
      const entry = requireEntry(body);
      const { values, component, prime } = series(entry, body);
      const summary = stats(values);
      binary(res, values, {
        'x-series-length': String(summary.length),
        'x-series-min': String(summary.min),
        'x-series-max': String(summary.max),
        'x-series-end': String(summary.end),
        'x-series-component': String(component),
        'x-series-prime': String(prime)
      });
    },

    // The server-rendered form of a curve: one min/max pair per pixel column of
    // the requested span, plus a sample for the tooltip.  The browser can draw
    // this without ever holding the series -- which is what a sequence read from
    // the database needs, since the sequence itself never leaves the server.
    async plot(req, res) {
      const body = await readJson(req);
      const entry = requireEntry(body);
      const { values } = series(entry, body);
      const length = values.length;

      const start = clamp(integer(body.start, 'start', 0), 0, Math.max(0, length - 1));
      const end = clamp(integer(body.end, 'end', length), start + 1, length);
      const width = clamp(integer(body.width, 'width', 1200), 1, 4000);

      const span = end - start;
      const columns = Math.min(width, span);
      const min = new Array(columns);
      const max = new Array(columns);
      const sample = new Array(columns);
      let lowest = Infinity;
      let highest = -Infinity;

      for (let column = 0; column < columns; column++) {
        const from = start + Math.floor((span * column) / columns);
        const to = Math.max(from + 1, start + Math.floor((span * (column + 1)) / columns));
        let low = Infinity;
        let high = -Infinity;
        for (let i = from; i < to; i++) {
          const value = values[i];
          if (value < low) low = value;
          if (value > high) high = value;
        }
        min[column] = round(low);
        max[column] = round(high);
        sample[column] = round(values[from + ((to - from) >> 1)]);
        if (low < lowest) lowest = low;
        if (high > highest) highest = high;
      }

      json(res, 200, {
        start,
        end,
        length,
        columns,
        min,
        max,
        sample,
        stats: { min: round(lowest), max: round(highest) }
      });
    },

    // An island is a rising stretch.  With `flip` the sequence is negated first,
    // so the same finder returns the falling stretches of the original curve --
    // which is exactly what the page draws when a track is flipped.
    async island(req, res) {
      const body = await readJson(req);
      const entry = requireEntry(body);
      const { values, record, component } = series(entry, body);
      const flip = boolean(body.flip, 'flip', false);
      const profileDefault = component === 2 || component === 6;
      const options = {
        window: integer(body.window, 'window', profileDefault ? 20000 : 24000),
        sigma: number(body.sigma, 'sigma', 3.0),
        minR: number(body.minR, 'minR', profileDefault ? 0.97 : 0.98)
      };
      let result;
      try {
        result = zcurvejs.findIsland(flip ? negate(values) : values, options);
      } catch (error) {
        throw new HttpError(400, error.message);
      }
      json(res, 200, {
        ...options,
        flip,
        islands: result.islands.map((island) =>
          islandWithComposition(record.bytes, island, values.length)
        )
      });
    },

    // One sequence, the full parameter vector -- the single-sequence form.
    async param(req, res) {
      const body = await readJson(req);
      const entry = requireEntry(body);
      const options = {
        k: integer(body.k, 'k', 1),
        phase: boolean(body.phase, 'phase', false)
      };
      const record = recordOf(entry, body);
      let values;
      try {
        values = zcurvejs.zParam(record.bytes, options);
      } catch (error) {
        throw new HttpError(400, error.message);
      }
      json(res, 200, {
        ...options,
        values: Array.from(values),
        contexts: 4 ** (options.k - 1),
        components: 3
      });
    },

    // The parameters of a stretch of one sequence: the caller names the
    // stretch, because a Z-curve parameter belongs to a piece of sequence and
    // never to a window slid along it.
    async parameters(req, res) {
      const body = await readJson(req);
      const entry = requireEntry(body);
      const record = recordOf(entry, body);
      const total = record.bytes.length;
      const start = clamp(integer(body.start, 'start', 0), 0, Math.max(0, total - 1));
      const end = clamp(integer(body.end, 'end', total), start + 1, total);
      json(res, 200, {
        start,
        end,
        total,
        ...composition(record.bytes.subarray(start, end))
      });
    },

    // Many sequences at once: a matrix of parameters, optionally scaled.
    async encode(req, res) {
      const body = await readJson(req);
      const entry = requireEntry(body);
      const options = {
        layers: Array.isArray(body.layers)
          ? body.layers.map((layer) => ({
              k: integer(layer && layer.k, 'k', 1),
              phase: boolean(layer && layer.phase, 'phase', false)
            }))
          : undefined,
        k: integer(body.k, 'k', 1),
        phase: boolean(body.phase, 'phase', false),
        scale: body.scale === undefined ? 'none' : String(body.scale)
      };
      const kinds = ['none', 'standard', 'minmax'];
      if (!kinds.includes(options.scale)) {
        throw new HttpError(400, 'scale must be one of ' + kinds.join(', '));
      }
      const limit = Math.min(
        Math.max(0, integer(body.limit, 'limit', entry.records.length)),
        entry.records.length
      );

      let result;
      try {
        result = encodeRecords(entry.records.slice(0, limit), options);
      } catch (error) {
        throw new HttpError(error.status || 400, error.message);
      }
      json(res, 200, { ...options, ...result });
    },

    async database(req, res) {
      const status = database.status();
      json(res, 200, {
        ...status,
        doric: doric.status(database.root()),
        orifinderarch: orifinderarch.status(database.root()),
        genbankOrigins: genbankOrigins.status(database.root()),
        topology: topology.status(database.root()),
        islands: islandCache.status(database.root())
      });
    },

    async health(req, res) {
      json(res, 200, {
        ok: true,
        name: 'ZCURVEDB',
        version: zcurvejs.version,
        packageVersion: require('../package.json').version,
        components: zcurvejs.COMPONENTS,
        sequences: store.size
      });
    }
  };

  // GET for the read-only endpoints, POST for the rest.
  const readOnly = new Set(['health', 'database']);

  async function handle(req, res) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const name = parsed.pathname.replace('/api/', '');

      // draw a stored genome: the sequence never leaves the server
      if (name === 'database/plot') {
        if (req.method !== 'POST') {
          throw new HttpError(405, 'use POST');
        }
        const body = await readJson(req);
        const accession = String(body.accession || '').trim();
        if (!accession) {
          throw new HttpError(400, 'accession is required');
        }
        const record = database.get(accession);
        if (!record) {
          throw new HttpError(404, 'no genome ' + accession);
        }
        const detail = database.detail(accession);
        const length = record.length;
        const component = clamp(
          integer(body.component, 'component', 0),
          0,
          zcurvejs.COMPONENTS.length + 1
        );
        const start = clamp(integer(body.start, 'start', 0), 0, Math.max(0, length - 1));
        const end = clamp(integer(body.end, 'end', length), start + 1, length);
        const width = clamp(integer(body.width, 'width', 1200), 1, 4000);
        const prime = Boolean(body.prime);
        const rotation =
          body.rotation === undefined || body.rotation === null
            ? null
            : integer(body.rotation, 'rotation', 0);
        // a molecule's curve starts at zero: the caller names the base to
        // subtract, so the window need not begin there
        const baseline =
          body.baseline === undefined
            ? undefined
            : clamp(integer(body.baseline, 'baseline', start), 0, start);
        if (component === zcurvejs.COMPONENTS.length) {
          const replicons = detail ? detail.replicons : [];
          const requested = String(body.replicon || '').trim();
          let repliconIndex = requested
            ? replicons.findIndex((replicon) => replicon.name === requested)
            : replicons.findIndex(
                (replicon) =>
                  start >= replicon.offset &&
                  end <= replicon.offset + replicon.length
              );
          if (repliconIndex < 0 && replicons.length === 1) repliconIndex = 0;
          const replicon = replicons[repliconIndex];
          if (!replicon) {
            throw new HttpError(400, 'a replicon is required for CDS Skew');
          }
          const curve = cdsCurveSteps(accession, replicon, repliconIndex);
          if (!curve) {
            throw new HttpError(
              422,
              'CDS Skew is unavailable on this replicon: at least ' +
                cdsSkew.MIN_CDS + ' CDS records are required'
            );
          }
          const localStart = rotation === null
            ? clamp(start - replicon.offset, 0, Math.max(0, replicon.length - 1))
            : clamp(start, 0, Math.max(0, replicon.length - 1));
          const localEnd = rotation === null
            ? clamp(end - replicon.offset, localStart + 1, replicon.length)
            : clamp(end, localStart + 1, replicon.length);
          const columns = binSeriesAt(
            (position) =>
              rotation === null
                ? cdsValueAt(curve, position, prime)
                : cdsRingValueAt(curve, position, rotation, prime),
            localStart,
            localEnd,
            width
          );
          json(res, 200, {
            accession,
            name: record.organism,
            component,
            start: rotation === null ? start : localStart,
            end: rotation === null ? end : localEnd,
            length: rotation === null ? length : replicon.length,
            columns: columns.columns,
            prime,
            strategy: 'cds',
            min: columns.min,
            max: columns.max,
            sample: columns.sample,
            stats: columns.stats
          });
          return;
        }
        if (component === zcurvejs.COMPONENTS.length + 1) {
          const replicons = detail ? detail.replicons : [];
          const requested = String(body.replicon || '').trim();
          const replicon =
            replicons.find((item) => item.name === requested) ||
            replicons[0] ||
            null;
          if (rotation !== null && !replicon) {
            throw new HttpError(400, 'a replicon is required for a rotated CpG Profile');
          }
          const profileLength = rotation === null ? length : replicon.length;
          const localStart = rotation === null
            ? start
            : clamp(start, 0, Math.max(0, profileLength - 1));
          const localEnd = rotation === null
            ? end
            : clamp(end, localStart + 1, profileLength);
          const primeFrom = clamp(
            integer(body.primeStart, 'primeStart', localStart),
            0,
            Math.max(0, length - 2)
          );
          const primeTo = Math.max(
            primeFrom + 2,
            clamp(integer(body.primeEnd, 'primeEnd', localEnd), primeFrom + 2, length)
          );
          const reader = cpgIndex.reader({
            seqPath: database.sequencePath(accession),
            length,
            gaps: detail ? detail.gaps : [],
            zero: rotation === null ? (baseline === undefined ? 0 : baseline) : 0,
            from: primeFrom,
            to: primeTo,
            prime,
            ...(rotation === null
              ? {}
              : {
                  ringStart: replicon.offset,
                  ringLength: replicon.length,
                  rotation
                })
          });
          let columns;
          try {
            columns = binSeriesAt(
              (position) => reader.at(position),
              localStart,
              localEnd,
              width
            );
          } finally {
            reader.close();
          }
          json(res, 200, {
            accession,
            name: record.organism,
            component,
            start: localStart,
            end: localEnd,
            length: profileLength,
            columns: columns.columns,
            prime,
            strategy: 'cpg',
            min: columns.min,
            max: columns.max,
            sample: columns.sample,
            stats: columns.stats
          });
          return;
        }

        const replicons = detail ? detail.replicons : [];
        const requested = String(body.replicon || '').trim();
        const replicon =
          replicons.find((item) => item.name === requested) ||
          (rotation !== null && replicons.length === 1 ? replicons[0] : null);
        if (rotation !== null && !replicon) {
          throw new HttpError(400, 'a replicon is required for rotation');
        }
        const localStart = rotation === null
          ? start
          : clamp(start, 0, Math.max(0, replicon.length - 1));
        const localEnd = rotation === null
          ? end
          : clamp(end, localStart + 1, replicon.length);
        const { columns, min, max, sample, stats, strategy } = await databasePlot.columnsAsync({
          seqPath: database.sequencePath(accession),
          length,
          gaps: detail ? detail.gaps : [],
          start: localStart,
          end: localEnd,
          width,
          prime,
          baseline: rotation === null ? baseline : undefined,
          ...(rotation === null
            ? {}
            : {
                rotation,
                ringStart: replicon.offset,
                ringLength: replicon.length
              })
        });

        json(res, 200, {
          accession,
          name: record.organism,
          component,
          start: localStart,
          end: localEnd,
          length: rotation === null ? length : replicon.length,
          columns,
          prime,
          strategy,
          min: min[component],
          max: max[component],
          sample: sample[component],
          stats: stats[component]
        });
        return;
      }

      // A reading that walks a whole molecule is offered up to this many bases.
      // Beyond it the answer is a sentence, not a request that runs for minutes
      // inside the event loop.
      const MAX_READ_BASES = 8_000_000;

      // RY and MK are classified independently. CDS skew is fitted only as the
      // fallback when neither composition curve supplies a V.
      if (name === 'database/shape') {
        if (req.method !== 'POST') {
          throw new HttpError(405, 'use POST');
        }
        const body = await readJson(req);
        const accession = String(body.accession || '').trim();
        if (!accession) {
          throw new HttpError(400, 'accession is required');
        }
        const record = database.get(accession);
        if (!record) {
          throw new HttpError(404, 'no genome ' + accession);
        }
        const detail = database.detail(accession);
        const replicons = detail ? detail.replicons : [];
        const prokaryote = record.kingdom === 'bacteria' || record.kingdom === 'archaea';
        const reason = !detail
          ? 'this assembly has no sequence on disk'
          : !prokaryote
            ? 'the shape reading is defined for prokaryotic chromosomes'
            : '';
        if (reason) {
          json(res, 200, { accession, applicable: false, reason });
          return;
        }

        let selection;
        if (replicons.length === 1 && replicons[0].topology === 'circular') {
          selection = {
            chromosomes: [{ ...replicons[0], role: 'primary' }],
            excluded: []
          };
        } else {
          try {
            selection = await repliconRoles.chromosomesFor(
              database.root(),
              accession,
              replicons,
              { repliconTypes: detail.repliconTypes }
            );
          } catch {
            json(res, 200, {
              accession,
              applicable: false,
              reason: 'the chromosome types for this assembly are unavailable'
            });
            return;
          }
        }

        const tooLong = selection.chromosomes.filter(
          (replicon) => replicon.length > MAX_READ_BASES
        );
        if (tooLong.length) {
          json(res, 200, {
            accession,
            applicable: false,
            reason: 'a chromosome is longer than 8 Mb, which is outside the reading'
          });
          return;
        }
        if (!selection.chromosomes.length) {
          json(res, 200, {
            accession,
            applicable: false,
            reason: 'the assembly report lists no assembled chromosome'
          });
          return;
        }

        const features = database.featuresOf(accession) || [];
        const chromosomes = selection.chromosomes.map((replicon) => {
          const sequence = genomeShape.repliconSequence(
            database.sequencePath(accession),
            replicon,
            detail.gaps || []
          );
          const ryValues = zcurvejs.zcurve(sequence, 0);
          const mkValues = zcurvejs.zcurve(sequence, 1);
          const ry = genomeShape.classify(ryValues);
          const mk = genomeShape.classify(mkValues);
          const ryMkCorrelation = genomeShape.correlation(ryValues, mkValues);
          const repliconIndex = replicons.findIndex((entry) => entry.name === replicon.name);
          const cds = genomeShape.cdsSkew.classify(features, replicon.length, {
            format: 'server',
            replicon: repliconIndex
          });
          const points = genomeShape.vPointsFor(ry, mk, cds, ryMkCorrelation);
          return {
            name: replicon.name,
            role: replicon.role,
            topology: replicon.topology || '',
            length: replicon.length,
            vType: genomeShape.vTypeFor(ry.shape, mk.shape, cds.shape),
            pointSource: points.source,
            pORI: points.pORI,
            pTER: points.pTER,
            ryMkCorrelation,
            RY: ry,
            MK: mk,
            CDS: cds
          };
        });
        const primary = chromosomes[0];
        const vType = genomeShape.summarizeVTypes(
          chromosomes.map((entry) => entry.vType)
        );
        const genomePoints = genomeShape.vPointsForGenome(chromosomes);
        const pointChromosome = genomePoints.chromosome;
        json(res, 200, {
          accession,
          applicable: true,
          replicon: primary.name,
          length: primary.length,
          component: 1,
          vType,
          pORI: genomePoints.pORI,
          pTER: genomePoints.pTER,
          pointSource: genomePoints.source,
          ryMkCorrelation: pointChromosome ? pointChromosome.ryMkCorrelation : null,
          pointReplicon: pointChromosome ? pointChromosome.name : null,
          pointRole: pointChromosome ? pointChromosome.role : null,
          shape: primary.MK.shape,
          runs: primary.MK.runs,
          turns: primary.MK.turns,
          amplitude: primary.MK.amplitude,
          quality: primary.MK.quality,
          samples: primary.MK.samples,
          chromosomes,
          excluded: selection.excluded
        });
        return;
      }

      // The islands of one molecule, with its cached policy: the plotter
      // defaults for a prokaryotic chromosome, otherwise a calibration.
      if (name.startsWith('database/islands/')) {
        const accession = decodeURIComponent(name.slice('database/islands/'.length));
        const record = database.get(accession);
        if (!record) {
          throw new HttpError(404, 'no genome ' + accession);
        }
        const wanted = String(parsed.searchParams.get('replicon') || '').trim();
        const entry = islandCache.lookup(database.root(), accession, wanted);
        if (!entry) {
          json(res, 200, {
            accession,
            replicon: wanted,
            calibrated: false,
            reason: 'the island parameters of this molecule are not available yet'
          });
          return;
        }
        const measured = repliconIslandsWithComposition(accession, entry, wanted);
        json(res, 200, {
          accession,
          replicon: measured.replicon ? measured.replicon.name : wanted,
          calibrated: true,
          ...measured.entry
        });
        return;
      }

      // CpG islands are the rising stretches of the primed CpG Profile. They
      // use the parameters chosen for GC Profile so the two tables describe the
      // same scale of compositional boundary.
      if (name.startsWith('database/cpg-islands/')) {
        if (req.method !== 'GET') {
          throw new HttpError(405, 'use GET');
        }
        const accession = decodeURIComponent(name.slice('database/cpg-islands/'.length));
        const record = database.get(accession);
        if (!record) {
          throw new HttpError(404, 'no genome ' + accession);
        }
        const wanted = String(parsed.searchParams.get('replicon') || '').trim();
        const detail = database.detail(accession);
        const replicons = detail ? detail.replicons : [];
        const replicon =
          replicons.find((entry) => entry.name === wanted) ||
          replicons[0] ||
          { name: wanted || accession, offset: 0, length: record.length };
        if (replicon.length > 64_000_000) {
          json(res, 200, {
            accession,
            replicon: replicon.name,
            calibrated: false,
            skipped: 'replicon longer than 64 Mb'
          });
          return;
        }
        const options = {
          window: clamp(
            integer(parsed.searchParams.get('window'), 'window', 20000),
            10,
            1_000_000
          ),
          sigma: clamp(
            number(parsed.searchParams.get('sigma'), 'sigma', 3),
            1,
            50
          ),
          minR: clamp(
            number(parsed.searchParams.get('minR'), 'minR', 0.97),
            0,
            1
          )
        };
        if (replicon.length < 10) {
          json(res, 200, {
            accession,
            replicon: replicon.name,
            calibrated: false,
            skipped: 'replicon shorter than 10 bp'
          });
          return;
        }
        // A genome-scale window cannot be applied to a short viral or organelle
        // sequence. Cap it at a quarter of the molecule so the finder remains
        // defined; longer molecules retain the requested scale.
        options.window = Math.min(
          options.window,
          Math.max(10, Math.floor(replicon.length / 4))
        );
        const key = [
          accession,
          replicon.name,
          replicon.length,
          options.window,
          options.sigma,
          options.minR
        ].join(':');
        let result = cpgIslandCache.get(key);
        if (!result) {
          const sequence = genomeShape.repliconSequence(
            database.sequencePath(accession),
            replicon,
            detail ? detail.gaps || [] : []
          );
          const values = cpgProfile.curve(sequence, true);
          const found = zcurvejs.findIsland(values, options).islands;
          const islands = found.map((island) => ({
            kind: 'CpG-rich',
            start: island.start,
            end: island.end,
            length: Math.min(island.end, replicon.length) - island.start,
            slope: island.slope
          }));
          result = {
            accession,
            replicon: replicon.name,
            calibrated: true,
            policy: 'gc-profile-parameters',
            length: replicon.length,
            chosen: {
              ...options,
              count: islands.length,
              covered: islands.reduce((sum, island) => sum + island.length, 0)
            },
            islands,
            segments: gcSegments(sequence, islands),
            reason: 'Rising stretches of the primed CpG Profile.'
          };
          cpgIslandCache.set(key, result);
          while (cpgIslandCache.size > CPG_ISLAND_CACHE_LIMIT) {
            cpgIslandCache.delete(cpgIslandCache.keys().next().value);
          }
        }
        json(res, 200, result);
        return;
      }

      // the packed sequence and the feature table of one stored genome, so the
      // page can take it into the plotter and work on it locally
      if (name.startsWith('database/sequence/') || name.startsWith('database/features/')) {
        if (req.method !== 'GET') {
          throw new HttpError(405, 'use GET');
        }
        const prefix = name.startsWith('database/sequence/')
          ? 'database/sequence/'
          : 'database/features/';
        const accession = decodeURIComponent(name.slice(prefix.length));
        const record = database.get(accession);
        if (!record) {
          throw new HttpError(404, 'no genome ' + accession);
        }
        const detail = database.detail(accession);
        const format = (parsed.searchParams.get('format') || '').toLowerCase();

        // the same data as a file a reader can keep: FASTA for the bases, GFF3
        // for the annotation. Without `format` the response is unchanged.
        if (format === 'fasta' || format === 'gff3') {
          if (!detail) {
            throw new HttpError(404, 'no sequence on disk for ' + accession);
          }
          const exportOptions = {
            replicon: String(parsed.searchParams.get('replicon') || '').trim(),
            rotation: parsed.searchParams.has('rotation')
              ? integer(parsed.searchParams.get('rotation'), 'rotation', 0)
              : undefined,
            rotations: rotationOffsets(parsed.searchParams.get('rotations'))
          };
          if (format === 'fasta') {
            exporter.writeFasta(
              res,
              record,
              detail,
              database.sequencePath(accession),
              exportOptions
            );
            return;
          }
          const text = exporter.gff3Text(
            record,
            detail,
            database.featuresOf(accession) || [],
            exportOptions
          );
          res.writeHead(200, {
            'content-type': 'text/plain; charset=utf-8',
            'content-disposition': 'attachment; filename="' + accession + '.gff3"',
            'content-length': Buffer.byteLength(text),
            'cache-control': 'no-store'
          });
          res.end(text);
          return;
        }

        if (prefix === 'database/sequence/') {
          const packed = fs.readFileSync(database.sequencePath(accession));
          const gaps = detail ? detail.gaps : [];
          const header = Buffer.alloc(12 + gaps.length * 8);
          header.write('ZCS1', 0, 'ascii');
          header.writeUInt32LE(record.length >>> 0, 4);
          header.writeUInt32LE(gaps.length, 8);
          gaps.forEach(([start, end], index) => {
            header.writeUInt32LE(start, 12 + index * 8);
            header.writeUInt32LE(end, 12 + index * 8 + 4);
          });
          const body = Buffer.concat([header, packed]);
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-length': body.length,
            'cache-control': 'no-store'
          });
          res.end(body);
          return;
        }

        const features = plotterFeatures(
          database.featuresOf(accession) || [],
          detail ? detail.replicons : []
        );
        json(res, 200, { accession, features });
        return;
      }

      // the database endpoints carry a path suffix and read query parameters
      if (name === 'database/search' || name.startsWith('database/genome/')) {
        if (req.method !== 'GET') {
          throw new HttpError(405, 'use GET');
        }
        if (name === 'database/search') {
          const query = Object.fromEntries(parsed.searchParams);
          const format = (query.format || '').toLowerCase();
          delete query.format;
          if (format === 'csv') {
            const items = [];
            let page = 1;
            let result;
            try {
              do {
                result = database.search({
                  ...query,
                  page: String(page),
                  pageSize: '50000',
                  pageSizeLimit: '50000'
                });
                for (const item of result.items) items.push(item);
                page++;
              } while (items.length < result.total && result.items.length);
            } catch (error) {
              throw new HttpError(error.status || 500, error.message);
            }
            const text = exporter.csvText(items);
            res.writeHead(200, {
              'content-type': 'text/csv; charset=utf-8',
              'content-disposition': 'attachment; filename="zcurvedb-list.csv"',
              'content-length': Buffer.byteLength(text),
              'cache-control': 'no-store'
            });
            res.end(text);
            return;
          }
          let result;
          try {
            result = database.search(query);
          } catch (error) {
            throw new HttpError(error.status || 500, error.message);
          }
          json(res, 200, result);
          return;
        }
        const accession = decodeURIComponent(name.slice('database/genome/'.length));
        const record = database.get(accession);
        if (!record) {
          throw new HttpError(404, 'no genome ' + accession);
        }
        const detail = database.detail(accession);
        const breakdown = (detail && detail.featureBreakdown) || { genes: 0, cdss: 0, sources: 0 };
        const repliconTable = detail
          ? detail.replicons.map((replicon) => ({
              name: replicon.name,
              offset: replicon.offset,
              length: replicon.length,
              topology: replicon.topology,
              molecule: replicon.molecule
            }))
          : [];
        json(res, 200, {
          ...record,
          // the gap runs are drawn as shaded bands, so they are sent with the
          // genome rather than with every plot request
          gaps: detail ? detail.gaps : [],
          featureBreakdown: breakdown,
          repliconTable,
          // a curated origin is a fact from another database; without one the
          // field is null and the page says nothing about an origin
          doric: doric.forReplicons(database.root(), repliconTable),
          // computationally predicted origins remain separate from curated
          // records so the page can label their provenance
          orifinderarch: orifinderarch.forReplicons(database.root(), repliconTable),
          // rep_origin features deposited with the GenBank/RefSeq record are
          // annotations, not predictions or a DoriC substitution
          genbankOrigins: genbankOrigins.forReplicons(database.root(), repliconTable)
        });
        return;
      }

      const route = routes[name];
      if (!route) {
        throw new HttpError(404, 'no such endpoint: ' + name);
      }
      if (readOnly.has(name)) {
        if (req.method !== 'GET') {
          throw new HttpError(405, 'use GET');
        }
      } else if (req.method !== 'POST') {
        throw new HttpError(405, 'use POST');
      }
      await route(req, res);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (!(error instanceof HttpError)) {
        console.error('[zcurvejs] ' + (error && error.stack ? error.stack : error));
      }
      if (!res.headersSent) {
        json(res, status, { error: error.message || 'internal error' });
      } else {
        res.destroy();
      }
    }
  }

  return { handle };
}

module.exports = { createApi, HttpError, readBody };
