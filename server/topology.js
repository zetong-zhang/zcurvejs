'use strict';

// Authoritative topology completions for records whose deposited GenBank
// summary omitted topology. Values come from NCBI Nucleotide Entrez summaries.
//
// File: <root>/topology/index.json.gz
//   { "records": { "NC_000001.1": {
//       "replicon": "NC_000001.1", "topology": "circular" } } }

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

let cache = { root: null, table: null };

function tablePath(root) {
  return path.join(root, 'topology', 'index.json.gz');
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
    const byAccession = new Map();
    let resolved = 0;
    for (const [accession, record] of Object.entries(source)) {
      const topology = String(record && record.topology || '').toLowerCase();
      if (topology !== 'linear' && topology !== 'circular') continue;
      byAccession.set(String(accession).trim(), {
        ...record,
        topology
      });
      resolved++;
    }
    cache.table = {
      source: String(parsed.source || ''),
      generatedAt: String(parsed.generatedAt || ''),
      unresolved: Number(parsed.unresolved) || 0,
      byAccession,
      resolved
    };
  } catch {
    // Optional completion data must never prevent the main store from loading.
  }
  return cache.table;
}

function normalized(value) {
  return String(value || '').trim().toLowerCase();
}

// Merge a completion only where the stored record has no topology.
function apply(root, accession, replicons) {
  const table = load(root);
  if (!table) return replicons;
  const record = table.byAccession.get(String(accession || '').trim());
  if (!record) return replicons;
  let changed = false;
  const output = (replicons || []).map((replicon) => {
    const topology = normalized(replicon.topology);
    if (topology === 'linear' || topology === 'circular') return replicon;
    if (record.replicon && record.replicon !== replicon.name && record.replicon !== accession) {
      return replicon;
    }
    changed = true;
    return {
      ...replicon,
      topology: record.topology,
      molecule: replicon.molecule || record.molecule || ''
    };
  });
  return changed ? output : replicons;
}

function status(root) {
  const table = load(root);
  return table
    ? {
        configured: true,
        source: table.source,
        generatedAt: table.generatedAt,
        resolved: table.resolved,
        unresolved: table.unresolved
      }
    : {
        configured: false,
        source: '',
        generatedAt: '',
        resolved: 0,
        unresolved: 0
      };
}

module.exports = { apply, status, tablePath };
