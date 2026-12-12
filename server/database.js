'use strict';

// The local Z-curve database: a query index over the genomes written by
// the local genome store.
//
// The index is <root>/index.json.gz: one small record per
// genome (accession, names, size, GC, feature count, level, grade) and never a
// sequence: those live in <root>/genomes/<accession>.seq and are touched only
// when a plot is requested.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const topology = require('./topology');

const DEFAULT_ROOT = process.env.ZCURVE_DB || 'D:/ZcurveDB_DB';
const NOTE =
  'Set ZCURVE_DB to a database folder to read the genomes ' +
  'from this build.';

let cache = null;

// read the environment each time so a test (or a restart) can point elsewhere
function root() {
  return process.env.ZCURVE_DB || DEFAULT_ROOT;
}

function indexPath(dir = root()) {
  return path.join(dir, 'index.json.gz');
}

function configured(dir = root()) {
  try {
    return fs.statSync(indexPath(dir)).size > 0;
  } catch {
    return false;
  }
}

function vShapeEntry(value) {
  if (typeof value === 'boolean') {
    return { applicable: true, vShape: value, vType: value ? 'V' : 'Neither' };
  }
  if (!value || typeof value !== 'object') return null;
  const applicable = value.applicable !== false;
  const type = typeof value.vType === 'string' ? value.vType : '';
  const vShape =
    typeof value.vShape === 'boolean'
      ? value.vShape
      : type
        ? type !== 'Neither'
        : null;
  return {
    applicable,
    vShape: applicable ? vShape : null,
    vType: applicable ? type || null : null
  };
}

function loadVShapes(dir) {
  const file = path.join(dir, 'vshape.json.gz');
  if (!fs.existsSync(file)) return new Map();
  try {
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    const source = parsed && parsed.records && typeof parsed.records === 'object'
      ? parsed.records
      : parsed;
    if (!source || typeof source !== 'object' || Array.isArray(source)) return new Map();
    const entries = new Map();
    for (const [accession, value] of Object.entries(source)) {
      const normalized = vShapeEntry(value);
      if (normalized) entries.set(accession, normalized);
    }
    return entries;
  } catch {
    // The main catalogue remains usable if an optional shape index is damaged.
    return new Map();
  }
}

function normalizeReplicon(value) {
  return String(value || '').trim().replace(/\.\d+$/, '').toUpperCase();
}

function loadRepliconAliases(dir) {
  const file = path.join(dir, 'replicon-aliases.json.gz');
  if (!fs.existsSync(file)) {
    return { byAlias: new Map(), keys: [] };
  }
  try {
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    const records = parsed && parsed.records && typeof parsed.records === 'object'
      ? parsed.records
      : {};
    const byAlias = new Map();
    for (const [replicon, accessions] of Object.entries(records)) {
      const alias = normalizeReplicon(replicon);
      if (!alias) continue;
      const values = (Array.isArray(accessions) ? accessions : [accessions])
        .map((accession) => String(accession || '').trim())
        .filter(Boolean);
      if (!values.length) continue;
      const existing = byAlias.get(alias) || new Set();
      for (const accession of values) existing.add(accession);
      byAlias.set(alias, existing);
    }
    return { byAlias, keys: [...byAlias.keys()].sort() };
  } catch {
    // Search remains usable if the optional alias index is absent or damaged.
    return { byAlias: new Map(), keys: [] };
  }
}

function lowerBound(values, target) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function assembliesForReplicon(index, query) {
  const prefix = normalizeReplicon(query);
  if (!prefix) return new Set();
  const matches = new Set();
  for (let i = lowerBound(index.keys, prefix); i < index.keys.length; i++) {
    if (!index.keys[i].startsWith(prefix)) break;
    for (const accession of index.byAlias.get(index.keys[i])) matches.add(accession);
  }
  return matches;
}

function load(dir = root()) {
  if (cache && cache.dir === dir) return cache;
  if (!configured(dir)) {
    cache = { dir, records: [], meta: null, byAccession: new Map(), repliconAliases: { byAlias: new Map(), keys: [] } };
    return cache;
  }
  const records = JSON.parse(zlib.gunzipSync(fs.readFileSync(indexPath(dir))).toString('utf8'));
  // The lineage map is kept beside the index: it can be refreshed or repaired
  // without rewriting the much larger catalogue.
  const lineageFile = path.join(dir, 'lineage.json.gz');
  if (fs.existsSync(lineageFile)) {
    try {
      const lineages = JSON.parse(zlib.gunzipSync(fs.readFileSync(lineageFile)).toString('utf8'));
      for (const record of records) {
        if (Array.isArray(lineages[record.accession]) || typeof lineages[record.accession] === 'string') {
          record.lineage = lineages[record.accession];
        }
      }
    } catch {
      // An unreadable optional map does not make the genome catalogue unusable.
    }
  }
  const vShapes = loadVShapes(dir);
  for (const record of records) {
    const entry = vShapes.get(record.accession);
    const applicable =
      record.kingdom === 'bacteria' || record.kingdom === 'archaea'
        ? true
        : Boolean(entry && entry.applicable);
    record.vShapeApplicable = applicable;
    record.vShape = applicable && entry && typeof entry.vShape === 'boolean'
      ? entry.vShape
      : null;
    record.vType = applicable && entry ? entry.vType : null;
  }
  // Keep a searchable copy of each complete lineage. Joining it once here
  // avoids rebuilding and lowercasing every hierarchy on each keystroke.
  const lineageText = new Map();
  for (const record of records) {
    const lineage = record.lineage;
    const value = Array.isArray(lineage) ? lineage.join(' ') : lineage;
    lineageText.set(
      record.accession,
      typeof value === 'string' ? value.toLowerCase().replace(/\s+/g, ' ').trim() : ''
    );
  }
  const metaFile = path.join(dir, 'index.meta.json');
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : null;
  const byAccession = new Map(records.map((record) => [record.accession, record]));
  records.sort((a, b) => a.species.localeCompare(b.species) || a.accession.localeCompare(b.accession));
  const repliconAliases = loadRepliconAliases(dir);
  cache = { dir, records, meta, byAccession, lineageText, repliconAliases };
  return cache;
}

function countBy(records, key) {
  const map = {};
  for (const record of records) map[record[key]] = (map[record[key]] || 0) + 1;
  return map;
}

function status() {
  const dir = root();
  if (!configured(dir)) {
    return {
      configured: false,
      endpoint: dir,
      note: NOTE,
      categories: ['archaea', 'bacteria', 'viruses', 'eukaryota']
    };
  }
  const { records, meta } = load(dir);
  let totalLength = 0;
  let features = 0;
  let typeStrains = 0;
  let completeRecords = 0;
  let annotatedRecords = 0;
  let repliconCount = 0;
  const vShape = {
    assessed: 0,
    yes: 0,
    no: 0,
    byType: {}
  };
  for (const record of records) {
    totalLength += Number(record.length) || 0;
    features += Number(record.features) || 0;
    if (record.typeStrain) typeStrains++;
    if (record.level === 'complete') completeRecords++;
    if (record.features > 0) annotatedRecords++;
    repliconCount += Number(record.replicons) || 0;
    if (typeof record.vShape === 'boolean') {
      vShape.assessed++;
      if (record.vShape) vShape.yes++;
      else vShape.no++;
      if (record.vType) {
        vShape.byType[record.vType] = (vShape.byType[record.vType] || 0) + 1;
      }
    }
  }
  return {
    configured: true,
    endpoint: dir,
    genomes: records.length,
    totalLength,
    features,
    byKingdom: countBy(records, 'kingdom'),
    byGroup: countBy(records, 'group'),
    byLevel: countBy(records, 'level'),
    byGrade: countBy(records, 'grade'),
    typeStrains,
    completeRecords,
    annotatedRecords,
    repliconCount,
    vShape,
    built: meta ? meta.built : null
  };
}

const SORTS = new Set(['species', 'length', 'gc', 'features', 'accession', 'release']);

function asArray(value) {
  if (value === undefined || value === null || value === '') return null;
  const list = Array.isArray(value) ? value : String(value).split(',');
  const cleaned = list.map((item) => String(item).trim().toLowerCase()).filter(Boolean);
  return cleaned.length ? cleaned : null;
}

function number(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// query is a plain object, every field optional
function search(query = {}) {
  const dir = root();
  if (!configured(dir)) {
    const error = new Error('the Z-curve database is not configured in this build');
    error.status = 501;
    error.note = NOTE;
    throw error;
  }

  const { records, lineageText, repliconAliases } = load(dir);
  const text = String(query.q || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const kingdoms = asArray(query.kingdom);
  const groups = asArray(query.group);
  const levels = asArray(query.level);
  const grades = asArray(query.grade);
  const vShapes = asArray(query.vShape);
  const typeStrain =
    query.typeStrain === true || query.typeStrain === 'true' || query.typeStrain === '1';
  const minLength = number(query.minLength, 0);
  const maxLength = number(query.maxLength, Number.MAX_SAFE_INTEGER);
  const sort = SORTS.has(query.sort) ? query.sort : 'species';
  const requestedDir = String(query.dir || '').toLowerCase();
  const descending =
    requestedDir === 'desc' ||
    (requestedDir !== 'asc' && sort !== 'species');
  // a page is what the page shows; an export asks for a wider one
  const pageLimit = Math.min(50000, Math.max(1, Math.trunc(number(query.pageSizeLimit, 500))));
  const pageSize = Math.min(Math.max(1, Math.trunc(number(query.pageSize, 50))), pageLimit);
  const page = Math.max(1, Math.trunc(number(query.page, 1)));

  let rows = records;
  if (text) {
    const repliconMatches = /^(?:NC|NZ|NT|NW|NG)_/i.test(text)
      ? assembliesForReplicon(repliconAliases, text)
      : null;
    rows = rows.filter(
      (record) =>
        record.accession.toLowerCase().startsWith(text) ||
        record.organism.toLowerCase().includes(text) ||
        record.species.toLowerCase().includes(text) ||
        (lineageText.get(record.accession) || '').includes(text) ||
        Boolean(repliconMatches && repliconMatches.has(record.accession))
    );
  }
  if (kingdoms) rows = rows.filter((record) => kingdoms.includes(record.kingdom.toLowerCase()));
  if (groups) rows = rows.filter((record) => groups.includes(String(record.group || '').toLowerCase()));
  if (levels) rows = rows.filter((record) => levels.includes(record.level));
  if (grades) rows = rows.filter((record) => grades.includes(record.grade.toLowerCase()));
  if (vShapes) {
    rows = rows.filter(
      (record) =>
        (vShapes.includes('yes') && record.vShape === true) ||
        (vShapes.includes('no') && record.vShape === false)
    );
  }
  if (typeStrain) rows = rows.filter((record) => record.typeStrain);
  if (minLength > 0) rows = rows.filter((record) => record.length >= minLength);
  if (maxLength < Number.MAX_SAFE_INTEGER) rows = rows.filter((record) => record.length <= maxLength);

  const total = rows.length;
  const sorted = rows.slice();
  if (sort !== 'species' || descending) {
    sorted.sort((a, b) => {
      const left = a[sort];
      const right = b[sort];
      const order =
        typeof left === 'string' ? left.localeCompare(right || '') : (left || 0) - (right || 0);
      return descending ? -order : order;
    });
  }

  const start = (page - 1) * pageSize;
  return {
    total,
    page,
    pageSize,
    sort,
    dir: descending ? 'desc' : 'asc',
    items: sorted.slice(start, start + pageSize)
  };
}

function get(accession) {
  const dir = root();
  if (!configured(dir)) return null;
  const { byAccession } = load(dir);
  return byAccession.get(String(accession || '').trim()) || null;
}

function sequencePath(accession) {
  return path.join(root(), 'genomes', String(accession || '').trim() + '.seq');
}

// the per-genome JSON holds the gap runs and the replicon table; keep the last
// few in memory, they are small next to the sequence
const DETAIL_LIMIT = 8;
const detailCache = new Map();

function detail(accession) {
  const name = String(accession || '').trim();
  if (detailCache.has(name)) {
    const value = detailCache.get(name);
    detailCache.delete(name);
    detailCache.set(name, value);
    return value;
  }
  const file = path.join(root(), 'genomes', name + '.json.gz');
  if (!fs.existsSync(file)) return null;

  // The stored detail holds every feature, and a mammal carries a hundred
  // thousand of them: parsing it costs seconds to recover a replicon table and
  // a few gap runs. The small part is written beside it once, so the next
  // process reads a few kilobytes instead.
  const summary = path.join(root(), 'genomes', name + '.meta.json');
  let value;
  if (fs.existsSync(summary)) {
    try {
      value = JSON.parse(fs.readFileSync(summary, 'utf8'));
    } catch {
      value = null;
    }
  }
  if (!value) {
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    const features = parsed.features || [];
    const breakdown = { genes: 0, cdss: 0, sources: 0 };
    for (const feature of features) {
      if (feature.key === 'g') breakdown.genes++;
      else if (feature.key === 'c') breakdown.cdss++;
      else breakdown.sources++;
    }
    value = {
      accession: name,
      length: parsed.length,
      topology: parsed.topology,
      gc: parsed.gc,
      gaps: parsed.gaps || [],
      replicons: parsed.replicons || [],
      repliconTypes: parsed.repliconTypes || null,
      featureBreakdown: breakdown
    };
    try {
      fs.writeFileSync(summary, JSON.stringify(value));
    } catch {
      // a read-only database is still a working database
    }
  }

  value = {
    ...value,
    replicons: topology.apply(root(), name, value.replicons || [])
  };
  detailCache.set(name, value);
  while (detailCache.size > DETAIL_LIMIT) detailCache.delete(detailCache.keys().next().value);
  return value;
}

// The full feature table, which only the plotter asks for: a mammal's would not
// fit in the small summary above.
const featureCache = new Map();

function featuresOf(accession) {
  const name = String(accession || '').trim();
  if (featureCache.has(name)) {
    const value = featureCache.get(name);
    featureCache.delete(name);
    featureCache.set(name, value);
    return value;
  }
  const file = path.join(root(), 'genomes', name + '.json.gz');
  if (!fs.existsSync(file)) return null;
  const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const features = parsed.features || [];
  featureCache.set(name, features);
  while (featureCache.size > 2) featureCache.delete(featureCache.keys().next().value);
  return features;
}

function reset() {
  cache = null;
}

module.exports = {
  NOTE,
  configured,
  detail,
  featuresOf,
  get,
  reset,
  root,
  search,
  sequencePath,
  status
};
