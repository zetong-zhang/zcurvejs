'use strict';

// Proxy the database API to a ZCURVEDB server.
//
// The page always calls /api/database/... on its own origin. In remote mode the
// local server forwards those requests and streams the response back, so the
// browser needs neither CORS support nor a second base URL.

const http = require('node:http');
const https = require('node:https');

const DEFAULT_DATABASE_URL = 'https://tubic.tju.edu.cn/zcurve';
const LOCAL_DATABASE = 'local';
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

function normalizeDatabaseUrl(value = DEFAULT_DATABASE_URL) {
  const text = String(value || '').trim();
  if (!text || text.toLowerCase() === LOCAL_DATABASE) return null;

  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('--database-url must be an http(s) URL or "local"');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('--database-url must be an http(s) URL or "local"');
  }
  if (url.search || url.hash) {
    throw new Error('--database-url must not contain a query string or fragment');
  }
  return url.href.replace(/\/+$/, '');
}

function isDatabasePath(pathname) {
  return pathname === '/api/database' || pathname.startsWith('/api/database/');
}

function requestHeaders(req) {
  const headers = {};
  for (const name of ['accept', 'content-type', 'content-length']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  return headers;
}

function responseHeaders(headers) {
  const selected = {};
  for (const name of [
    'content-type',
    'content-length',
    'content-disposition',
    'cache-control',
    'etag',
    'last-modified'
  ]) {
    if (headers[name]) selected[name] = headers[name];
  }
  return selected;
}

function fail(res, error) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const body = JSON.stringify({
    error: 'the remote ZCURVEDB database is unavailable',
    detail: error && error.message ? error.message : String(error)
  });
  res.writeHead(502, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  });
  res.end(body);
}

function createRemoteDatabase(value = DEFAULT_DATABASE_URL) {
  const baseUrl = normalizeDatabaseUrl(value);
  if (!baseUrl) return null;

  const transport = new URL(baseUrl).protocol === 'https:' ? https : http;
  const agent = new transport.Agent({ keepAlive: true });

  function handle(req, res) {
    let target;
    try {
      target = new URL(baseUrl + req.url);
    } catch (error) {
      fail(res, error);
      return;
    }

    const upstream = transport.request(
      target,
      {
        method: req.method,
        headers: requestHeaders(req),
        agent
      },
      (remote) => {
        res.writeHead(remote.statusCode || 502, responseHeaders(remote.headers));
        remote.pipe(res);
        remote.on('error', () => res.destroy());
      }
    );

    upstream.setTimeout(REQUEST_TIMEOUT_MS, () => {
      upstream.destroy(new Error('the remote database timed out'));
    });
    upstream.on('error', (error) => fail(res, error));
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
  }

  return {
    baseUrl,
    handle,
    close() {
      agent.destroy();
    }
  };
}

module.exports = {
  DEFAULT_DATABASE_URL,
  LOCAL_DATABASE,
  createRemoteDatabase,
  isDatabasePath,
  normalizeDatabaseUrl
};
