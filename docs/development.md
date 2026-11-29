# Working on the page

## Live reload

```console
$ npm run dev            # node --watch bin/zcurvejs.js --reload
```

Two things happen:

- **The page holds an event stream** to `/__reload`. When a file under `web/`
  changes, the server pushes an event. A stylesheet is swapped in place, so the
  layout updates without losing state; anything else reloads the page, which
  returns to the same view because the view lives in the hash.
- **`node --watch` restarts the process** when a server file changes. That drops
  the event stream, and the page reloads when it reconnects, so a new endpoint
  or a changed response shows up without anyone pressing anything.

`npm start` is the plain server: no stream, no reload client, no watcher.

## Why not full hot module replacement

The page is a handful of plain scripts with no bundler, and its state is the URL.
Reloading is therefore cheap and correct, and it cannot leave a half-updated
module behind the way an ad-hoc HMR layer can. Stylesheets are the one case where
a swap beats a reload, and that case is handled.

## Cache behaviour

`index.html` is served with `no-store` and every asset URL carries a `?v=` stamp
taken from the file's size and modification time, so an edit changes the URL
itself. The sidebar shows that stamp as the build id: if it does not change after
an edit, the page you are looking at is not the one being served.
