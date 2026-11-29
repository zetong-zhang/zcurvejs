'use strict';

// Compile the analysis core to WebAssembly.  The output is a pair of files in
// web/wasm/: zcurve.js (the Emscripten glue) and zcurve.wasm (the module).
//
// Usage:  node build-wasm.js            (needs emsdk on PATH)
//         node build-wasm.js --clean

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = __dirname;
const OUT_DIR = path.join(ROOT, 'web', 'wasm');

const SOURCES = [
  path.join(ROOT, 'src', 'zcurve.cpp'),
  path.join(ROOT, 'src', 'wasm.cpp')
];

const EXPORTED = [
  '_zc_alloc',
  '_zc_free',
  '_zc_profile',
  '_zc_islands',
  '_zc_params',
  '_malloc',
  '_free'
];

function emcc() {
  return 'em++';
}

// em++ --version is not guaranteed to exit 0 on every platform, so look at
// what it printed instead of at the status.
function findEmscripten() {
  const probe = spawnSync(emcc(), ['--version'], { encoding: 'utf8', shell: true });
  const output = (probe.stdout || '') + (probe.stderr || '');
  const match = /^emcc \([^)]*\)[^\n]*/m.exec(output);
  return match ? match[0].trim() : null;
}

function main() {
  const clean = process.argv.includes('--clean');

  const version = findEmscripten();
  if (!version) {
    console.error('zcurvejs: em++ was not found on PATH.');
    console.error('  install the Emscripten SDK, then run it from a shell where');
    console.error('  emsdk_env has been sourced:  https://emscripten.org/docs/getting_started');
    process.exit(1);
  }
  console.log('zcurvejs -- ' + version);

  if (clean) {
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const args = [
    '-O3',
    '-std=c++17',
    '-I' + path.join(ROOT, 'include'),
    ...SOURCES,
    '-o', path.join(OUT_DIR, 'zcurve.js'),
    '-sMODULARIZE=1',
    '-sEXPORT_NAME=createZCurveModule',
    '-sALLOW_MEMORY_GROWTH=1',
    '-sENVIRONMENT=web,node',
    '-sFILESYSTEM=0',
    '-sEXPORTED_FUNCTIONS=' + JSON.stringify(EXPORTED),
    '-sEXPORTED_RUNTIME_METHODS=' + JSON.stringify([
      'HEAPU8',
      'HEAPF64',
      'UTF8ToString',
      'stringToUTF8',
      'lengthBytesUTF8'
    ])
  ];

  const started = Date.now();
  const result = spawnSync(emcc(), args, { stdio: 'inherit', shell: true });
  if (result.status !== 0) {
    console.error('zcurvejs: the WebAssembly build failed');
    process.exit(result.status || 1);
  }

  const wasm = fs.statSync(path.join(OUT_DIR, 'zcurve.wasm'));
  const glue = fs.statSync(path.join(OUT_DIR, 'zcurve.js'));
  console.log(
    '\nbuilt: web/wasm/zcurve.wasm (' + (wasm.size / 1024).toFixed(0) + ' KiB) + ' +
      'zcurve.js (' + (glue.size / 1024).toFixed(0) + ' KiB) in ' +
      ((Date.now() - started) / 1000).toFixed(1) + 's'
  );
}

main();
