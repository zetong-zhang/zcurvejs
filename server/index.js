'use strict';

// The local server: static files for the page, JSON and binary endpoints for the
// analysis.  Nothing here talks to the network except on the chosen address.

const http = require('node:http');
const path = require('node:path');

const { createApi } = require('./api');
const { Store } = require('./session');
const { serveStatic } = require('./static');
const { createReloader, RELOAD_CLIENT } = require('./reload');
const {
  DEFAULT_DATABASE_URL,
  createRemoteDatabase,
  isDatabasePath
} = require('./remote-database');
const zcurvejs = require('..');

const WEB_ROOT = path.join(__dirname, '..', 'web');
const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '0.0.0.0';

// '' for the root, '/tools/zcurve' for a sub path
function normalizeBase(basePath) {
  const trimmed = String(basePath || '/').replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return '';
  return trimmed.startsWith('/') ? trimmed : '/' + trimmed;
}

// `basePath` mounts everything under a prefix, which is how the page is served
// when it is not the whole site.
function createServer({
  webRoot = WEB_ROOT,
  store = new Store(),
  basePath = '/',
  reload = false,
  databaseUrl = 'local'
} = {}) {
  const api = createApi(store);
  const prefix = normalizeBase(basePath);
  const remoteDatabase = createRemoteDatabase(databaseUrl);
  const reloader = reload ? createReloader(webRoot) : null;
  const extraScript = reloader ? '<script>' + RELOAD_CLIENT + '</script>' : '';

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    let rest;
    if (prefix === '') {
      rest = url;
    } else if (url === prefix) {
      rest = '/';
    } else if (url.startsWith(prefix + '/')) {
      rest = url.slice(prefix.length);
    } else {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }

    req.url = rest;
    if (reloader && rest === '/__reload') {
      reloader.handle(req, res);
      return;
    }
    if (remoteDatabase && isDatabasePath(rest.split('?', 1)[0])) {
      remoteDatabase.handle(req, res);
      return;
    }
    if (rest === '/api' || rest.startsWith('/api/')) {
      api.handle(req, res);
      return;
    }
    serveStatic(req, res, webRoot, { extraScript });
  });

  server.sequences = store;
  server.basePath = prefix;
  server.databaseUrl = remoteDatabase ? remoteDatabase.baseUrl : 'local';
  // the plot workers live outside the request cycle; a closed server stops them
  server.on('close', () => {
    if (reloader) reloader.close();
    if (remoteDatabase) remoteDatabase.close();
    try {
      require('./database-plot').closeWorkers();
    } catch {}
  });
  return server;
}

// The list of genomes is a single compressed file of two hundred thousand rows;
// reading it takes about a second, and the first request that needs it should
// not be the one the reader is waiting for.
function warmDatabase() {
  try {
    const database = require('./database');
    if (database.configured(database.root())) database.status();
  } catch {
    // a build without a database warms nothing and says nothing
  }
}

function start({
  port = DEFAULT_PORT,
  host = DEFAULT_HOST,
  basePath = '/',
  store,
  reload = false,
  databaseUrl = DEFAULT_DATABASE_URL
} = {}) {
  const server = createServer({
    basePath,
    reload,
    databaseUrl,
    ...(store ? { store } : {})
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const host_ = address.family === 'IPv6' ? '[' + address.address + ']' : address.address;
      const url = 'http://' + host_ + ':' + address.port + (server.basePath || '') + '/';
      if (server.databaseUrl === 'local') setImmediate(warmDatabase);
      resolve({
        server,
        url,
        port: address.port,
        basePath: server.basePath,
        databaseUrl: server.databaseUrl
      });
    });
  });
}

module.exports = {
  createServer,
  start,
  normalizeBase,
  DEFAULT_DATABASE_URL,
  DEFAULT_PORT,
  DEFAULT_HOST,
  WEB_ROOT,
  version: zcurvejs.version
};
