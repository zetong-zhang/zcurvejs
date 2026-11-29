'use strict';

// Live reload for development.
//
// A page opened from this server keeps a Server-Sent Events connection to
// `/__reload`. When a file under web/ changes, the server pushes an event and
// the page either swaps the stylesheet in place (CSS) or reloads itself. A
// server-side change makes the watcher process restart, which drops the
// connection; the client reloads when it reconnects, so a new route or a new
// endpoint shows up without anyone pressing F5.

const fs = require('node:fs');
const path = require('node:path');

function createReloader(webRoot) {
  const clients = new Set();
  let timer = null;
  let pending = new Set();

  function broadcast(kind, payload) {
    for (const res of clients) {
      res.write('event: ' + kind + '\ndata: ' + payload + '\n\n');
    }
  }

  function flush() {
    timer = null;
    const names = [...pending];
    pending = new Set();
    const onlyStyles = names.every((name) => name.endsWith('.css'));
    if (onlyStyles) {
      broadcast('css', String(Date.now()));
      return;
    }
    broadcast('reload', String(Date.now()));
  }

  const watcher = fs.watch(webRoot, { recursive: true }, (event, file) => {
    if (!file) return;
    const name = String(file);
    if (/(^|[\\/])\.|~$|\.swp$/.test(name)) return;
    pending.add(name);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 120);
  });
  watcher.on('error', () => {});

  function handle(req, res) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive'
    });
    res.write('retry: 1000\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
  }

  function close() {
    if (timer) clearTimeout(timer);
    watcher.close();
    for (const res of clients) res.end();
    clients.clear();
  }

  return { handle, close, clientCount: () => clients.size };
}

// the snippet the page runs; it is only injected when reload is on
const CLIENT = `(() => {
  let dropped = false;
  const source = new EventSource(new URL('__reload', location.href.replace(/[#?].*$/, '')));
  source.addEventListener('css', (event) => {
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      const url = new URL(link.href);
      url.searchParams.set('v', event.data);
      link.href = url.toString();
    }
  });
  source.addEventListener('reload', () => location.reload());
  source.addEventListener('open', () => { if (dropped) location.reload(); });
  source.addEventListener('error', () => { dropped = true; });
})();`;

module.exports = { createReloader, RELOAD_CLIENT: CLIENT };
