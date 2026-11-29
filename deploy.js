'use strict';

// Assemble the static bundle that a plain web server can host.
//
// The page computes in the browser (WebAssembly), so nothing has to run next to
// it: the bundle is `web/` plus the two modules the browser shares with the
// server, plus tiny static answers for the two endpoints that ask the server
// about itself.
//
//   node deploy.js            -> build/deploy/
//   node deploy.js --clean

const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'build', 'deploy');
const manifest = require('./package.json');
const { renderIndex } = require('./server/static');

const FILES = [
  'index.html',
  'style.css',
  'app.js',
  'rotate.js',
  'plot-export.js',
  'plot3d-smooth.js',
  'backend.js',
  'backend-wasm.js',
  'core.js',
  'slider.js',
  'database.js',
  'docs.js',
  'docs.json',
  'plot3d.js',
  'database.css',
  'logo.svg',
  'favicon.ico',
  'wasm/zcurve.js',
  'wasm/zcurve.wasm',
  'robots.txt',
  'sitemap.xml',
  'examples/escherichia-coli-k12-mg1655.gb',
  'img/database/bacteria.png',
  'img/database/archaea.png',
  'img/database/viruses.png',
  'img/database/fungi.png',
  'img/database/animals.png',
  'img/database/plants.png',
  'img/home/zcurve-rotation.gif',
  'img/home/plotter-example.svg',
  'img/home/encoder-example.svg'
];

// the documentation figures are generated, so their names come from the folder
for (const name of fs.readdirSync(path.join(ROOT, 'web', 'img', 'docs'))) {
  FILES.push('img/docs/' + name);
}

// served by the Node server from server/ at /core/*, shipped as files here
const SHARED = [
  ['server/fasta.js', 'core/fasta.js'],
  ['server/encode.js', 'core/encode.js']
];

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function main() {
  const clean = process.argv.includes('--clean');
  if (clean) {
    fs.rmSync(OUT, { recursive: true, force: true });
  }
  // the documentation view reads a render of the Markdown, and its figures are
  // drawn from the core, so the bundle never carries a stale copy of either
  require('./build/make-doc-figures.js');
  require('./build/make-docs.js');

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  for (const file of FILES) {
    const source = path.join(ROOT, 'web', file);
    if (!fs.existsSync(source)) {
      console.error('zcurvejs: missing ' + file + ' -- run node build-wasm.js first');
      process.exit(1);
    }
    copy(source, path.join(OUT, file));
  }

  for (const [from, to] of SHARED) {
    copy(path.join(ROOT, from), path.join(OUT, to));
  }

  const deployedIndex = path.join(OUT, 'index.html');
  fs.writeFileSync(
    deployedIndex,
    renderIndex(fs.readFileSync(deployedIndex, 'utf8'), path.join(ROOT, 'web'))
  );

  // The deploy has no server, so answer the two self-describing endpoints with
  // what the build actually is.
  const health = {
    name: 'ZCURVEDB',
    version: require('./index.js').version,
    packageVersion: manifest.version,
    components: require('./index.js').COMPONENTS.map((component) => ({
      name: component.name,
      label: component.label,
      definition: component.definition
    })),
    backend: 'wasm'
  };
  fs.mkdirSync(path.join(OUT, 'api'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'api', 'health'), JSON.stringify(health) + '\n');

  // the static bundle has no database behind it: the index and the sequences
  // live next to a running server, not in a folder of files
  const status = require('./server/database').status();
  const database = {
    configured: false,
    endpoint: status.endpoint,
    note: 'The static build has no database: run the local server to browse the genomes.'
  };
  fs.writeFileSync(path.join(OUT, 'api', 'database'), JSON.stringify(database) + '\n');

  let total = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else total += fs.statSync(full).size;
    }
  };
  walk(OUT);

  console.log(
    'bundle: build/deploy/ (' + (total / 1024 / 1024).toFixed(2) + ' MiB, zcurvejs ' +
      manifest.version + ', database ' + require('./index.js').version + ')'
  );
}

main();
