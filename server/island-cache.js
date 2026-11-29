'use strict';

// The island parameters of one molecule, cached beside the genomes.
//
// One small file per accession, under a two-character shard, so a batch writes
// without rewriting a single growing table:
//
//   <root>/islands/<xx>/<accession>.json.gz
//     { accession, built, alpha, replicons: { [name]: { chosen, table, islands } } }
//
// `table` keeps one row per scale tried, without its islands, so the choice can
// be revisited without recomputing anything.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const DIRECTORY = 'islands';

function shardOf(accession) {
  const clean = String(accession || '').replace(/[^A-Za-z0-9._-]/g, '_');
  return clean.slice(0, 2).toLowerCase() || '__';
}

function filePath(root, accession) {
  return path.join(root, DIRECTORY, shardOf(accession), String(accession) + '.json.gz');
}

const cache = new Map();

function read(root, accession) {
  const file = filePath(root, accession);
  let stamp;
  try {
    const info = fs.statSync(file);
    stamp = info.size + ':' + info.mtimeMs;
  } catch {
    return null;
  }
  const key = file;
  const hit = cache.get(key);
  if (hit && hit.stamp === stamp) return hit.data;
  try {
    const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    cache.set(key, { stamp, data });
    while (cache.size > 64) cache.delete(cache.keys().next().value);
    return data;
  } catch {
    return null;
  }
}

// the record of one molecule, or null when the cache has none
function lookup(root, accession, replicon) {
  const data = read(root, accession);
  if (!data || !data.replicons) return null;
  if (replicon) return data.replicons[replicon] || null;
  const names = Object.keys(data.replicons);
  return names.length ? data.replicons[names[0]] : null;
}

function put(root, accession, replicon, entry) {
  const file = filePath(root, accession);
  const data = read(root, accession) || { accession, built: null, alpha: null, replicons: {} };
  data.replicons[replicon] = entry;
  data.policy = entry.policy || data.policy || null;
  data.built = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(data)));
  return data;
}

function status(root) {
  const dir = path.join(root, DIRECTORY);
  if (!fs.existsSync(dir)) {
    return { configured: false, files: 0, note: 'no island parameters beside the genomes' };
  }
  let files = 0;
  for (const shard of fs.readdirSync(dir)) {
    try {
      files += fs.readdirSync(path.join(dir, shard)).length;
    } catch {
      // a shard is a directory; anything else is not the cache
    }
  }
  return { configured: files > 0, files };
}

module.exports = { DIRECTORY, filePath, shardOf, read, lookup, put, status };
