# Running it

## Local server

```console
$ npx zcurvejs
```

The command starts ZCURVEDB, prints its address and opens the page. Important
options are:

| Option | Purpose |
| --- | --- |
| `-p, --port <n>` | Listen on a port other than 3000; `0` selects a free port |
| `-H, --host <h>` | Bind to another address instead of all IPv4 interfaces |
| `--base-path <path>` | Serve the application below a URL prefix |
| `--database-url <url\|local>` | Select a hosted or local database |
| `--no-open` | Start without opening a browser |

Press `Ctrl+C` in the terminal to stop the server.

## Database

The hosted database is used by default:

```text
https://tubic.tju.edu.cn/zcurve
```

To use a local catalogue:

```console
$ ZCURVE_DB=/path/to/database npx zcurvejs --database-url local
```

`ZCURVE_DATABASE_URL` can replace the hosted URL. Without a configured local
index, the Plotter, 3D view and Encoder remain available while the database view
reports that no catalogue is configured.
