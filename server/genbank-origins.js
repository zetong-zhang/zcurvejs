'use strict';

// Replication origins deposited in GenBank/RefSeq as rep_origin features.
// The optional side table is keyed by replicon accession and never competes
// with curated or predicted origins for a single "best" record.
//
// File: <root>/genbank-origins/index.json.gz
//   { "version": 1,
//     "source": "NCBI GenBank/RefSeq",
//     "feature": "rep_origin",
//     "scope": "bacteriophages",
//     "records": {
//       "NC_001341.1": {
//         "replicon": "NC_001341.1",
//         "origins": [{ "start": 3650, "end": 3750 }]
//       }
//     }
//   }

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

let cache = { root: null, table: null };

function tablePath(root) {
  return path.join(root, 'genbank-origins', 'index.json.gz');
}

function normalize(accession) {
  return String(accession || '').trim().replace(/\.\d+$/, '').toUpperCase();
}

function origin(value, index, accession) {
  if (!value || !Number.isInteger(value.start) || !Number.isInteger(value.end)) {
    return null;
  }
  if (value.start < 1 || value.end < 1) return null;
  return {
    ...value,
    id: value.id || accession + ':rep_origin-' + (index + 1),
    type: value.type || 'rep_origin'
  };
}

function load(root) {
  if (cache.root === root && cache.table) return cache.table;
  cache = { root, table: null };
  if (!fs.existsSync(tablePath(root))) return null;
  try {
    const parsed = JSON.parse(
      zlib.gunzipSync(fs.readFileSync(tablePath(root))).toString('utf8')
    );
    const source =
      parsed && parsed.records && typeof parsed.records === 'object'
        ? parsed.records
        : {};
    const byReplicon = new Map();
    let origins = 0;
    for (const [accession, record] of Object.entries(source)) {
      if (!record || typeof record !== 'object') continue;
      const replicon = String(record.replicon || accession).trim();
      const values = (Array.isArray(record.origins) ? record.origins : [])
        .map((value, index) => origin(value, index, replicon))
        .filter(Boolean);
      if (!replicon || !values.length) continue;
      byReplicon.set(normalize(replicon), {
        ...record,
        replicon,
        accession: String(record.accession || replicon),
        origins: values
      });
      origins += values.length;
    }
    cache.table = {
      version: Number(parsed.version) || 1,
      source: String(parsed.source || 'NCBI GenBank/RefSeq'),
      feature: String(parsed.feature || 'rep_origin'),
      scope: String(parsed.scope || ''),
      generatedAt: String(parsed.generatedAt || ''),
      byReplicon,
      replicons: byReplicon.size,
      origins
    };
  } catch {
    // An optional annotation table must never prevent the database loading.
  }
  return cache.table;
}

function lookup(root, replicon) {
  const table = load(root);
  return table
    ? table.byReplicon.get(normalize(replicon)) || null
    : null;
}

function status(root) {
  const table = load(root);
  return table
    ? {
        configured: true,
        source: table.source,
        feature: table.feature,
        scope: table.scope,
        version: table.version,
        generatedAt: table.generatedAt,
        replicons: table.replicons,
        origins: table.origins
      }
    : {
        configured: false,
        source: '',
        feature: 'rep_origin',
        scope: '',
        version: 0,
        generatedAt: '',
        replicons: 0,
        origins: 0
      };
}

function forReplicons(root, replicons) {
  const table = load(root);
  if (!table) return null;
  const out = [];
  for (const replicon of replicons || []) {
    const record = table.byReplicon.get(normalize(replicon.name));
    if (!record) continue;
    out.push({
      name: replicon.name,
      accession: record.accession,
      organism: record.organism || '',
      host: record.host || '',
      origins: record.origins
    });
  }
  if (!out.length) return null;
  return {
    source: table.source,
    feature: table.feature,
    scope: table.scope,
    version: table.version,
    replicons: out
  };
}

module.exports = { forReplicons, lookup, status, tablePath };
