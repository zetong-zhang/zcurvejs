#!/usr/bin/env node
'use strict';

// zcurvejs -- start the local Z-curve analysis server.

const { spawn } = require('node:child_process');

const { start, DEFAULT_PORT, DEFAULT_HOST, DEFAULT_DATABASE_URL } = require('../server');
const zcurvejs = require('..');
const packageVersion = require('../package.json').version;

function parseArguments(argv) {
  const options = {
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    open: true,
    basePath: '/',
    databaseUrl: process.env.ZCURVE_DATABASE_URL || DEFAULT_DATABASE_URL,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    switch (argument) {
      case '-p':
      case '--port':
        options.port = Number(argv[++i]);
        break;
      case '-H':
      case '--host':
        options.host = argv[++i];
        break;
      case '--base-path':
        options.basePath = argv[++i];
        break;
      case '--database-url':
        options.databaseUrl = argv[++i];
        break;
      case '--no-open':
        options.open = false;
        break;
      case '--reload':
        options.reload = true;
        break;
      case '--open':
        options.open = true;
        break;
      case '--index':
        options.index = options.index || [];
        options.index.push(argv[++i]);
        break;
      case '--index-group':
        options.indexGroup = argv[++i];
        break;
      case '--island-calibrate':
        options.islandCalibrate = options.islandCalibrate || [];
        options.islandCalibrate.push(argv[++i]);
        break;
      case '--island-calibrate-group':
        options.islandCalibrateGroup = argv[++i];
        break;
      case '--island-calibrate-all':
        options.islandCalibrateAll = true;
        break;
      case '--island-calibrate-jobs':
        options.islandCalibrateJobs = Number(argv[++i]);
        break;
      case '--island-calibrate-alpha':
        options.islandCalibrateAlpha = Number(argv[++i]);
        break;
      case '--island-calibrate-force':
        options.islandCalibrateForce = true;
        break;
      case '-v':
      case '--version':
        options.version = true;
        break;
      case '-h':
      case '--help':
        options.help = true;
        break;
      default:
        if (argument.startsWith('--port=')) {
          options.port = Number(argument.slice(7));
        } else if (argument.startsWith('--host=')) {
          options.host = argument.slice(7);
        } else if (argument.startsWith('--base-path=')) {
          options.basePath = argument.slice(12);
        } else if (argument.startsWith('--database-url=')) {
          options.databaseUrl = argument.slice(15);
        } else {
          options.help = true;
        }
    }
  }
  return options;
}

function openBrowser(url) {
  const command =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(command[0], command[1], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // opening the browser is a convenience, never a failure
  }
}

const HELP = `zcurvejs ${packageVersion} -- Z-curve analysis in the browser

Usage
  npx zcurvejs [options]

Options
  -p, --port <n>        port to listen on (default: ${DEFAULT_PORT}; 0 picks a free port)
  -H, --host <h>        address to bind (default: ${DEFAULT_HOST}, all IPv4 interfaces;
                        use 127.0.0.1 for local only)
      --base-path <p>   serve everything under a prefix, e.g. /tools/zcurve
      --database-url <u> database source (default: ${DEFAULT_DATABASE_URL};
                        use "local" for ZCURVE_DB)
      --reload          reload the page when a file under web/ changes
      --no-open         do not open the browser
      --index <acc>     build the drawing index of a genome and exit (repeatable)
      --index-group <g> build the index of every genome in a group and exit
      --island-calibrate <acc>   calibrate the island finder for a genome
      --island-calibrate-group <g>  ... for every genome of a group
      --island-calibrate-all        ... for the whole database
      --island-calibrate-jobs <n>   calibrations at a time
      --island-calibrate-alpha <a>  significance level (default: 0.01)
      --island-calibrate-force      recompute what is already cached
  -v, --version         print the version and exit
  -h, --help            print this help and exit

The server keeps the sequences you open in memory, so moving a slider does not
upload them again. Stop it with Ctrl+C.
`

// Building the counting index ahead of time is what makes the first drawing of a
// large genome immediate: the figure is then a lookup per block instead of a walk
// over three billion bases. Run it once for the genomes you intend to show.
async function buildIndexes(options) {
  const database = require('../server/database');
  const genomeIndex = require('../server/genome-index');

  if (!database.configured(database.root())) {
    console.error('zcurvejs: no database at ' + database.root());
    process.exitCode = 1;
    return;
  }

  const wanted = new Set(options.index || []);
  if (options.indexGroup) {
    const found = database.search({ group: options.indexGroup, page: 1, pageSize: 50000, pageSizeLimit: 50000 });
    for (const item of found.items) wanted.add(item.accession);
  }

  let built = 0;
  for (const accession of wanted) {
    const record = database.get(accession);
    if (!record) {
      console.error('zcurvejs: no genome ' + accession);
      process.exitCode = 1;
      continue;
    }
    const detail = database.detail(accession);
    if (!detail) {
      console.error('zcurvejs: no sequence on disk for ' + accession);
      process.exitCode = 1;
      continue;
    }
    const started = Date.now();
    genomeIndex.ensure(database.sequencePath(accession), detail.length, detail.gaps || []);
    built++;
    console.log(
      '  ' + accession + '  ' + Math.round(record.length / 1e6) + ' Mb  ' +
      (Date.now() - started) + ' ms  -> ' + genomeIndex.indexPathFor(database.sequencePath(accession))
    );
  }
  console.log('index   : ' + built + ' genome(s)');
}

// Calibrate the island finder's parameters for whole genomes and cache them
// beside the genomes. Each molecule is one worker job; the cache file is written
// on this thread, one accession at a time.
async function calibrateIslands(options) {
  const database = require('../server/database');
  const islands = require('../server/island-cache');
  const calibrate = require('../server/island-calibrate');
  const { Worker } = require('node:worker_threads');
  const os = require('node:os');
  const path = require('node:path');

  if (!database.configured(database.root())) {
    console.error('zcurvejs: no database at ' + database.root());
    process.exitCode = 1;
    return;
  }

  // one page holds fifty thousand at most, and a group can be larger than that,
  // so the collection walks the pages
  const collect = (group) => {
    const collected = [];
    let page = 1;
    for (;;) {
      const found = database.search({ group, page, pageSize: 50000, pageSizeLimit: 50000 });
      for (const item of found.items) collected.push(item);
      if (!found.items.length || collected.length >= found.total) break;
      page++;
    }
    return collected;
  };

  const wanted = [];
  if (options.islandCalibrateAll) {
    // plasmids last: they are seventy per cent of the genomes and the slowest
    // group to finish, and everything else becomes usable before they do
    const groups = ['bacteria', 'archaea', 'viruses', 'mitochondria', 'chloroplasts', 'fungi', 'plants', 'animals', 'plasmids'];
    for (const group of groups) for (const item of collect(group)) wanted.push(item);
  } else if (options.islandCalibrateGroup) {
    for (const item of collect(options.islandCalibrateGroup)) wanted.push(item);
  } else {
    for (const accession of options.islandCalibrate || []) {
      const record = database.get(accession);
      if (record) wanted.push(record);
      else console.error('zcurvejs: no genome ' + accession);
    }
  }

  const alpha = Number.isFinite(options.islandCalibrateAlpha)
    ? options.islandCalibrateAlpha
    : undefined;
  const jobs = Math.max(1, Number(options.islandCalibrateJobs) || Math.max(1, os.cpus().length - 2));

  console.log('islands: ' + wanted.length + ' genome(s), ' + jobs + ' at a time');

  const queue = wanted.slice();
  let done = 0;
  let skipped = 0;
  const failed = [];
  const started = Date.now();

  async function lane() {
    for (;;) {
      const record = queue.shift();
      if (!record) return;
      const detail = database.detail(record.accession);
      if (!detail) {
        failed.push(record.accession + ' (no sequence on disk)');
        continue;
      }
      const replicons = detail.replicons || [];
      for (const replicon of replicons) {
        const fixed = calibrate.isPlotterChromosome(record, replicon, replicons);
        const policy = fixed ? calibrate.PLOTTER_POLICY : calibrate.POLICY;
        const existing = options.islandCalibrateForce
          ? null
          : islands.lookup(database.root(), record.accession, replicon.name);
        if (existing && existing.policy === policy) {
          skipped++;
          continue;
        }
        const worker = new Worker(path.join(__dirname, '..', 'server', 'island-worker.js'));
        const message = await new Promise((resolve) => {
          worker.once('message', resolve);
          worker.once('error', (error) => resolve({ ok: false, error: error.message }));
          worker.postMessage({
            accessor: record.accession,
            repliconName: replicon.name,
            mode: fixed ? 'plotter-defaults' : 'calibrate',
            options: {
              seqPath: database.sequencePath(record.accession),
              length: detail.length,
              gaps: detail.gaps || [],
              replicon,
              alpha
            }
          });
        });
        worker.terminate();

        if (!message.ok) {
          failed.push(record.accession + '/' + replicon.name + ': ' + message.error);
          continue;
        }
        const result = message.result;
        islands.put(database.root(), record.accession, replicon.name, {
          length: replicon.length,
          alpha: result.alpha,
          policy: result.policy,
          chosen: result.chosen,
          reason: result.reason,
          skipped: result.skipped,
          table: result.table,
          islands: result.islands,
          segments: result.segments
        });
        done++;
        if ((done + skipped) % 50 === 0) {
          const elapsed = (Date.now() - started) / 1000;
          console.log(
            '  ' + (done + skipped) + ', ' + done + ' new, ' + skipped + ' cached, ' +
            failed.length + ' failed, ' + elapsed.toFixed(0) + ' s, ' +
            ((done + skipped) / Math.max(1, elapsed)).toFixed(2) + '/s'
          );
        }
      }
    }
  }

  await Promise.all(Array.from({ length: jobs }, () => lane()));

  console.log('islands: ' + done + ' new, ' + skipped + ' cached, ' + failed.length + ' failed');
  for (const line of failed.slice(0, 10)) console.error('  ! ' + line);
  if (failed.length) process.exitCode = 1;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.version) {
    console.log(packageVersion);
    return;
  }
  if (options.index || options.indexGroup) {
    await buildIndexes(options);
    return;
  }
  if (options.islandCalibrate || options.islandCalibrateGroup || options.islandCalibrateAll) {
    await calibrateIslands(options);
    return;
  }
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) {
    console.error('zcurvejs: --port must be an integer in [0, 65535]');
    process.exit(1);
  }

  let running;
  try {
    running = await start({
      port: options.port,
      host: options.host,
      basePath: options.basePath,
      databaseUrl: options.databaseUrl,
      reload: options.reload
    });
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      console.error('zcurvejs: port ' + options.port + ' is already in use; try --port 0');
      process.exit(1);
    }
    throw error;
  }

  console.log('zcurvejs ' + packageVersion + ' -- Z-curve analysis');
  console.log('  listening on ' + running.url);
  if (running.basePath) {
    console.log('  mounted at ' + running.basePath + '/');
  }
  console.log('  database: ' + running.databaseUrl);
  console.log('  press Ctrl+C to stop');

  if (options.open) {
    openBrowser(running.url);
  }

  const stop = () => {
    running.server.close(() => process.exit(0));
    // do not wait forever for keep-alive sockets
    setTimeout(() => process.exit(0), 500).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (require.main === module) {
  main().catch((error) => {
    console.error('zcurvejs: ' + (error && error.message ? error.message : error));
    process.exit(1);
  });
}

module.exports = { parseArguments, DEFAULT_PORT, DEFAULT_HOST, DEFAULT_DATABASE_URL };
