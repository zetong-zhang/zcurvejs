'use strict';

// Putative archaeal origins predicted by OriFinderArch.
//
// Predictions are deliberately kept separate from curated DoriC records. The
// side table is optional, keyed by replicon, and may hold more than one
// candidate per chromosome.
//
// File: <root>/orifinderarch/index.json.gz
//   { "program": "OriFinderArch", "programVersion": "1.0.0", "generatedAt": "...",
//     "records": { "NC_000001.1": {
//       "replicon": "NC_000001.1", "accession": "...", "length": 1234,
//       "candidates": [ { "id": "...", "start": 10, "end": 80 } ] } } }

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

let cache = { dir: null, table: null };

function tablePath(root) {
  return path.join(root, 'orifinderarch', 'index.json.gz');
}

function configured(root) {
  try {
    return fs.existsSync(tablePath(root));
  } catch {
    return false;
  }
}

function load(root) {
  if (cache.dir === root && cache.table) return cache.table;
  cache = { dir: root, table: null };
  if (!configured(root)) return null;
  try {
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(tablePath(root))).toString('utf8'));
    const source =
      parsed && parsed.records && typeof parsed.records === 'object'
        ? parsed.records
        : {};
    const byReplicon = new Map();
    let candidates = 0;
    for (const [key, record] of Object.entries(source)) {
      if (!record || typeof record !== 'object') continue;
      const values = Array.isArray(record.candidates)
        ? record.candidates.filter((candidate) => candidate && Number.isInteger(candidate.start))
        : [];
      candidates += values.length;
      byReplicon.set(String(record.replicon || key).trim(), { ...record, candidates: values });
    }
    cache.table = {
      program: String(parsed.program || 'OriFinderArch'),
      programVersion: String(parsed.programVersion || ''),
      generatedAt: String(parsed.generatedAt || ''),
      byReplicon,
      replicons: byReplicon.size,
      candidates
    };
  } catch {
    // A damaged optional prediction table should not affect the main database.
  }
  return cache.table;
}

function lookup(root, replicon) {
  const table = load(root);
  return table
    ? table.byReplicon.get(String(replicon || '').trim()) || null
    : null;
}

function status(root) {
  const table = load(root);
  return table
    ? {
        configured: true,
        program: table.program,
        version: table.programVersion,
        generatedAt: table.generatedAt,
        replicons: table.replicons,
        candidates: table.candidates
      }
    : {
        configured: false,
        program: 'OriFinderArch',
        version: '',
        generatedAt: '',
        replicons: 0,
        candidates: 0
      };
}

function forReplicons(root, replicons) {
  const table = load(root);
  if (!table) return null;
  const out = [];
  for (const replicon of replicons || []) {
    const record = table.byReplicon.get(String(replicon.name || '').trim());
    if (record) {
      out.push({
        name: replicon.name,
        accession: record.accession || '',
        length: record.length || replicon.length,
        candidates: record.candidates
      });
    }
  }
  return {
    source: 'OriFinderArch',
    program: table.program,
    version: table.programVersion,
    generatedAt: table.generatedAt,
    replicons: out
  };
}

module.exports = { configured, lookup, status, forReplicons, tablePath };
