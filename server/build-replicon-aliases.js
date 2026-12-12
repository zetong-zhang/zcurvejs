'use strict';

// Build the replication-accession search index. The main catalogue is keyed
// by assembly accession, while users often know an NC/NZ chromosome accession.
//
//   ZCURVE_DB=/path/to/database node server/build-replicon-aliases.js
//
// Writes <db>/replicon-aliases.json.gz mapping each versionless replicon
// accession to one or more GCF/GCA assemblies.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function parseArgs(argv) {
  const options = { db: process.env.ZCURVE_DB || 'D:/ZcurveDB_DB' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--db') options.db = argv[++i];
  }
  return options;
}

function normalize(value) {
  return String(value || '').trim().replace(/\.\d+$/, '').toUpperCase();
}

function buildRepliconAliases(db) {
  const indexPath = path.join(db, 'index.json.gz');
  const genomes = path.join(db, 'genomes');
  if (!fs.existsSync(indexPath) || !fs.existsSync(genomes)) {
    throw new Error('database index or genomes directory is missing from ' + db);
  }

  const records = JSON.parse(zlib.gunzipSync(fs.readFileSync(indexPath)).toString('utf8'));
  const assemblies = new Set(records.map((record) => record.accession));
  const aliases = new Map();
  let missingMeta = 0;
  let replicons = 0;

  for (const entry of fs.readdirSync(genomes, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.meta.json')) continue;
    const file = path.join(genomes, entry.name);
    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const accession = String(meta.accession || entry.name.slice(0, -'.meta.json'.length));
    if (!assemblies.has(accession)) continue;
    const values = Array.isArray(meta.replicons) ? meta.replicons : [];
    if (!values.length) missingMeta++;
    for (const replicon of values) {
      const alias = normalize(replicon && replicon.name);
      if (!alias) continue;
      const mapped = aliases.get(alias) || new Set();
      mapped.add(accession);
      aliases.set(alias, mapped);
      replicons++;
    }
  }

  const output = {};
  for (const alias of [...aliases.keys()].sort()) {
    output[alias] = [...aliases.get(alias)].sort();
  }
  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    assemblies: assemblies.size,
    aliases: Object.keys(output).length,
    repliconMappings: replicons,
    missingMetadata: missingMeta,
    records: output
  };
  const target = path.join(db, 'replicon-aliases.json.gz');
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload)), { level: 9 });
  fs.writeFileSync(target, compressed);
  return { ...payload, file: target, bytes: compressed.length };
}

function main() {
  const { db } = parseArgs(process.argv.slice(2));
  const payload = buildRepliconAliases(db);
  console.log('assemblies :', payload.assemblies);
  console.log('aliases    :', payload.aliases);
  console.log('mappings   :', payload.repliconMappings);
  console.log('missing    :', payload.missingMetadata);
  console.log('index      :', (payload.bytes / 1e6).toFixed(2), 'MB gzipped');
}

if (require.main === module) main();

module.exports = { buildRepliconAliases, normalize };
