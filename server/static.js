'use strict';

// A tiny static file server: a fixed set of files, no directory browsing and no
// way to escape the web directory.
//
// index.html is rewritten on the way out: every local asset reference gets a
// `?v=` stamp taken from that file's size and modification time, and the page
// carries a `<meta name="build">` naming the newest of them. A browser can then
// never run an old script after an edit -- the URL itself changes -- and the
// page can show which build it is, so "is this the new version?" stops being a
// guess.

const fs = require('node:fs');
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.gb': 'text/plain; charset=utf-8',
  '.gbk': 'text/plain; charset=utf-8'
};

// The browser backend reuses the very same parser the server uses, so /core/*
// is served straight out of server/ rather than copied into web/.
const CORE = path.join(__dirname);

const ASSET =
  /(href|src)="([A-Za-z0-9_./-]+\.(?:css|js|wasm|png|ico|svg))(?:\?v=[A-Za-z0-9_-]+)?"/g;

// core/ is served from server/, not from web/, so shared scripts must take
// their stamp from the file that is actually sent to the browser.
function assetPath(root, relative) {
  if (relative.startsWith('core/')) {
    return path.join(CORE, relative.slice('core/'.length));
  }
  return path.join(root, relative);
}

// size + mtime of a file, as a short stamp; 0 when it is not there
function stampOf(target) {
  try {
    const stat = fs.statSync(target);
    return (stat.size % 0xffffff).toString(36) + '-' + Math.floor(stat.mtimeMs).toString(36);
  } catch {
    return '0';
  }
}

// rewrite one HTML page: stamped asset URLs plus the build meta tag
function renderIndex(html, root) {
  let build = '0';
  const rewritten = html.replace(ASSET, (match, attribute, relative) => {
    const stamp = stampOf(assetPath(root, relative));
    if (stamp > build) build = stamp;
    return attribute + '="' + relative + '?v=' + stamp + '"';
  });
  return rewritten.replace(
    '<head>',
    '<head>\n    <meta name="build" content="' + build + '" />'
  );
}

function sendFile(req, res, target, { immutable = false, mtimeMs = 0 } = {}) {
  fs.readFile(target, (error, data) => {
    if (error) {
      if (error.code === 'ENOENT' || error.code === 'EISDIR') {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      } else {
        res.writeHead(500).end('internal error');
      }
      return;
    }
    const etag = '"' + data.length.toString(16) + '-' +
      Math.floor(mtimeMs).toString(16) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { etag, 'cache-control': 'no-cache' }).end();
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(target)] || 'application/octet-stream',
      'content-length': data.length,
      etag,
      'cache-control': immutable ? 'private, max-age=31536000, immutable' : 'no-cache'
    });
    res.end(data);
  });
}

function serveStatic(req, res, root, { extraScript = '' } = {}) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('bad request');
    return;
  }
  if (pathname === '/') {
    pathname = '/index.html';
  }

  let base = root;
  if (pathname.startsWith('/core/')) {
    base = CORE;
    pathname = pathname.slice('/core'.length);
    if (!/^\/(fasta|encode)\.js$/.test(pathname)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
  }

  const target = path.join(base, path.normalize(pathname));
  if (!target.startsWith(base + path.sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }

  fs.stat(target, (statError, stat) => {
    if (!statError && stat.isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    if (statError) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }

    if (path.extname(target) !== '.html') {
      sendFile(req, res, target, {
        immutable: new URL(req.url, 'http://x').searchParams.has('v'),
        mtimeMs: stat.mtimeMs
      });
      return;
    }

    fs.readFile(target, 'utf8', (error, html) => {
      if (error) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
        return;
      }
      let page = renderIndex(html, root);
      if (extraScript) {
        page = page.replace('</body>', '    ' + extraScript + '\n  </body>');
      }
      res.writeHead(200, {
        'content-type': TYPES['.html'],
        'content-length': Buffer.byteLength(page),
        'cache-control': 'no-store'
      });
      res.end(page);
    });
  });
}

module.exports = { assetPath, renderIndex, serveStatic };
