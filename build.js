#!/usr/bin/env node
// Build the native addon.
//
// Node's headers are looked up in the usual places -- the interpreter's own
// include directory, then the node-gyp cache -- and the compiler is g++ when it
// is on PATH, with MSVC as a fallback.  Nothing here needs a dependency; it is
// only child_process, fs, os and path.
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = __dirname;
const OUT_DIR = path.join(ROOT, 'build', 'Release');
const OUT = path.join(OUT_DIR, 'zcurvejs.node');
const SOURCES = [
  path.join(ROOT, 'src', 'zcurve.cpp'),
  path.join(ROOT, 'src', 'addon.cpp')
];
const INCLUDE = path.join(ROOT, 'include');

const VERSION = process.versions.node;
const ARCH = process.arch;
const WINDOWS = process.platform === 'win32';

function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function headerDirectory() {
  if (process.env.NODE_INCLUDE_DIR) {
    return process.env.NODE_INCLUDE_DIR;
  }
  const home = os.homedir();
  return firstExisting([
    path.join(path.dirname(process.execPath), 'include', 'node'),
    path.join(home, 'AppData', 'Local', 'node-gyp', 'Cache', VERSION, 'include', 'node'),
    path.join(home, '.cache', 'node-gyp', VERSION, 'include', 'node'),
    path.join(home, 'Library', 'Caches', 'node-gyp', VERSION, 'include', 'node'),
    path.join(home, '.node-gyp', VERSION, 'include', 'node')
  ]);
}

function importLibrary() {
  if (!WINDOWS) {
    return null;
  }
  const home = os.homedir();
  return firstExisting([
    process.env.NODE_LIB,
    path.join(home, 'AppData', 'Local', 'node-gyp', 'Cache', VERSION, ARCH, 'node.lib'),
    path.join(path.dirname(process.execPath), 'node.lib')
  ]);
}

// Run a compiler, returning false when the executable does not exist at all.
function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) {
    if (result.error.code === 'ENOENT') {
      return false;
    }
    throw result.error;
  }
  if (result.status !== 0) {
    console.error('\n' + command + ' failed with exit code ' + result.status);
    process.exit(result.status);
  }
  return true;
}

function versionOf(command, flag) {
  const result = spawnSync(command, [flag], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    return null;
  }
  return (result.stdout || '').split(/\r?\n/)[0].trim();
}

function nativeLinkFlags(platform) {
  // macOS bundles leave Node-API symbols for the loading Node process to
  // provide. Linux and MinGW shared objects resolve them the same way.
  if (platform === 'darwin') {
    return ['-bundle', '-undefined', 'dynamic_lookup'];
  }
  return ['-shared'];
}

function compile(includes, debug, lib) {
  const defines = ['-DNODE_GYP_MODULE_NAME=zcurvejs'];
  const flags = ['-std=c++17', debug ? '-O0' : '-O3', debug ? '-g' : '-DNDEBUG', ...defines];
  const search = ['-I' + INCLUDE, '-I' + includes];

  const gcc = versionOf('g++', '--version');
  if (gcc) {
    console.log('zcurvejs ' + require('./package.json').version + ' -- ' + gcc);
    // Fused multiply-add changes the last bit of the prime sweep on Clang.
    // Keep contraction off so every compiler follows the same floating-point
    // operation order as the reference.
    const args = [...nativeLinkFlags(process.platform), '-ffp-contract=off', ...flags, ...search];
    if (!WINDOWS) {
      args.push('-fPIC');
    }
    if (process.platform === 'linux') {
      args.push('-static-libgcc', '-static-libstdc++');
    }
    args.push('-o', OUT, ...SOURCES);
    if (lib) {
      args.push(lib, '-static-libgcc', '-static-libstdc++');
    }
    run('g++', args);
    return;
  }

  const cl = versionOf('cl', '/?') || (process.env.INCLUDE ? 'cl.exe' : null);
  if (cl) {
    console.log('zcurvejs ' + require('./package.json').version + ' -- MSVC');
    run('cl', [
      '/nologo',
      '/LD',
      '/std:c++17',
      debug ? '/Od' : '/O2',
      '/EHsc',
      ...defines,
      '/I' + INCLUDE,
      '/I' + includes,
      ...SOURCES,
      ...(lib ? [lib] : []),
      '/Fe:' + OUT
    ]);
    // cl writes the import library next to the binary; not part of the package
    for (const junk of ['zcurvejs.lib', 'zcurvejs.exp']) {
      fs.rmSync(path.join(ROOT, junk), { force: true });
      fs.rmSync(path.join(OUT_DIR, junk), { force: true });
    }
    return;
  }

  return 'no-compiler';
}

function report() {
  const size = Math.round(fs.statSync(OUT).size / 1024);
  console.log('\nbuilt: ' + path.relative(ROOT, OUT) + '  (' + size + ' KiB)');
  console.log("try it with: node -e \"console.log(require('.').zcurve('ACGT', 0))\"");
}

// When the toolchain cannot be used but a binary is already there, keep it: a
// packed tarball ships one, and a machine without a compiler can still install.
function keepPrebuilt(reason) {
  if (!fs.existsSync(OUT)) {
    console.error(reason);
    process.exit(1);
  }
  console.log('zcurvejs -- cannot rebuild (' + reason.split('\n')[0] + ')');
  console.log('using the prebuilt addon in ' + path.relative(ROOT, OUT));
}

function main() {
  const clean = process.argv.includes('--clean');
  const debug = process.argv.includes('--debug');

  if (clean) {
    fs.rmSync(path.join(ROOT, 'build'), { recursive: true, force: true });
  }

  const includes = headerDirectory();
  if (!includes || !fs.existsSync(path.join(includes, 'node_api.h'))) {
    keepPrebuilt(
      'Cannot find the Node ' + VERSION + ' headers.\n' +
        'Install them with:  npx node-gyp install\n' +
        'or point NODE_INCLUDE_DIR at the directory holding node_api.h.'
    );
    return;
  }

  const lib = importLibrary();
  if (WINDOWS && !lib) {
    keepPrebuilt(
      'Cannot find node.lib for ' + VERSION + ' (' + ARCH + ').\n' +
        'Install it with:  npx node-gyp install\n' +
        'or point NODE_LIB at node.lib.'
    );
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const outcome = compile(includes, debug, lib);
  if (outcome === 'no-compiler') {
    keepPrebuilt(
      'No C++ compiler found.  Put g++ (MinGW-w64) or cl.exe (MSVC, with INCLUDE set) on PATH.'
    );
    return;
  }

  if (!fs.existsSync(OUT)) {
    console.error('The compiler reported success but produced no ' + OUT);
    process.exit(1);
  }
  report();
}

if (require.main === module) {
  main();
}

module.exports = { OUT, nativeLinkFlags };
