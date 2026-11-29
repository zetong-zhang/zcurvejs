'use strict';

// The curated origins of replication, read from a side table next to the genome
// store when one is present.
//
// The store keeps sequences and annotations; an origin is a curated fact from
// another database, not something this project derives. The table is small and
// optional: without it every genome simply reports that no curated origin is
// listed, and nothing is inferred in its place.
//
// File: <root>/doric/index.json.gz
//   { "version": "14.0",
//     "records": [ { "replicon": "NC_000913.3", "accession": "GCF_000005845.2",
//                    "organism": "Escherichia coli str. K-12 substr. MG1655",
//                    "oriC": [3925744, 3926151], "ter": [1550000, 1560000],
//                    "origins": [ ... ] } ] }
//
// The replica accession is the join key: the store keeps RefSeq replicon names
// in its detail table, and an assembly accession is only a fallback.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

let cache = { dir: null, version: '', byReplicon: null, entries: 0, origins: 0 };

function tablePath(root) {
  return path.join(root, 'doric', 'index.json.gz');
}

function configured(root) {
  try {
    return fs.existsSync(tablePath(root));
  } catch {
    return false;
  }
}

function load(root) {
  if (cache.byReplicon && cache.dir === root) return cache;
  cache = { dir: root, version: '', byReplicon: null, entries: 0, origins: 0 };
  if (!configured(root)) return cache;

  let parsed;
  try {
    parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(tablePath(root))).toString('utf8'));
  } catch {
    return cache;
  }
  const records = Array.isArray(parsed.records) ? parsed.records : [];
  const byReplicon = new Map();
  let origins = 0;
  for (const record of records) {
    const key = String(record.replicon || record.accession || '').trim();
    if (!key) continue;
    const candidates = Array.isArray(record.origins) ? record.origins : [];
    origins += candidates.length;
    byReplicon.set(key, {
      replicon: record.replicon || '',
      accession: record.accession || '',
      organism: record.organism || '',
      oriC: Array.isArray(record.oriC) ? record.oriC.slice(0, 2).map(Number) : null,
      ter: Array.isArray(record.ter) ? record.ter.slice(0, 2).map(Number) : null,
      bestId: record.bestId || '',
      origins: candidates
    });
  }
  cache = {
    dir: root,
    version: String(parsed.version || ''),
    byReplicon,
    entries: records.length,
    origins
  };
  return cache;
}

// One replicon's curated record, or null when the table has none for it.
function lookup(root, replicon) {
  const table = load(root);
  if (!table.byReplicon) return null;
  return table.byReplicon.get(String(replicon || '').trim()) || null;
}

function status(root) {
  const table = load(root);
  return {
    configured: Boolean(table.byReplicon),
    entries: table.entries,
    origins: table.origins,
    version: table.version
  };
}

// The curated entries of one assembly, keyed by the replicon names the detail
// table carries.
function forReplicons(root, replicons) {
  const table = load(root);
  if (!table.byReplicon) return null;
  const out = [];
  for (const replicon of replicons || []) {
    const entry = table.byReplicon.get(String(replicon.name || '').trim());
    if (entry) {
      out.push({
        name: replicon.name,
        oriC: entry.oriC,
        ter: entry.ter,
        bestId: entry.bestId,
        origins: entry.origins
      });
    }
  }
  return {
    source: 'DoriC',
    version: table.version,
    replicons: out
  };
}

module.exports = { configured, lookup, status, forReplicons, tablePath };
