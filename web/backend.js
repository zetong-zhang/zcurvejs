'use strict';

// The transport seam.
//
// The page never talks to the network itself: it opens a *session* and asks it
// for curves, islands and encodings.  Two implementations are planned --
//
//   http   a local or hosted Node server keeps the sequence and does the work
//   wasm   the browser parses and computes, nothing leaves the machine
//
// Both expose the same shape, so the UI does not care which one it got:
//
//   backend.open(text) -> { meta, curve(component, prime),
//                           island(options), encode(options) }
//
// Every URL here is *relative* to the page, so the whole app can be mounted
// under any prefix (https://host/tools/zcurve/) without configuration.

(function (global) {
  const API = 'api/';

  async function readJson(response) {
    const text = await response.text();
    if (!response.ok) {
      let message = response.status + ' ' + response.statusText;
      try {
        const payload = text ? JSON.parse(text) : null;
        if (payload && payload.error) message = payload.error;
      } catch {
        // not JSON, keep the status line
      }
      throw new Error(message);
    }
    return text ? JSON.parse(text) : null;
  }

  function postJson(path, body) {
    return fetch(API + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(readJson);
  }

  // A session whose sequence lives on the server.
  function httpSession(meta) {
    const id = meta.id;
    return {
      kind: 'http',
      meta,

      async curve(component, prime) {
        const response = await fetch(API + 'zcurve', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, component, prime })
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload && payload.error ? payload.error : 'the curve failed');
        }
        return {
          values: new Float64Array(await response.arrayBuffer()),
          stats: {
            length: Number(response.headers.get('x-series-length')),
            min: Number(response.headers.get('x-series-min')),
            max: Number(response.headers.get('x-series-max')),
            end: Number(response.headers.get('x-series-end'))
          }
        };
      },

      island(options) {
        return postJson('island', { id, ...options });
      },

      encode(options) {
        return postJson('encode', { id, ...options });
      },

      // the parameters of one stretch of the sequence
      parameters(options) {
        return postJson('parameters', { id, ...options });
      }
    };
  }

  const http = {
    kind: 'http',

    async openRecord(record) {
      const meta = await postJson('open-record', { record });
      return httpSession(meta);
    },

    async open(text) {
      const response = await fetch(API + 'open', {
        method: 'POST',
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body: text
      });
      return httpSession(await readJson(response));
    },

    health() {
      return fetch(API + 'health').then(readJson);
    },

    database() {
      return fetch(API + 'database').then(readJson);
    }
  };

  global.ZCurveBackend = {
    http,
    // filled in by backend-wasm.js once the core is compiled to WebAssembly
    wasm: null,
    current: http
  };
})(window);
