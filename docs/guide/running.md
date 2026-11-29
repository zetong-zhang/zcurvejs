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
| `--reload` | Reload the page when development files change |

The server retains recently opened sequences so repeated plotting and island
searches do not require another upload.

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

## Performance caches

Large stored genomes use counting indexes beside their sequence files. The first
plot builds an index when necessary; later plots can reuse it.

```console
$ npx zcurvejs --index GCF_000001405.40
$ npx zcurvejs --index-group bacteria
```

Database island parameters are cached similarly:

```console
$ npx zcurvejs --island-calibrate GCF_000005845.2
$ npx zcurvejs --island-calibrate-group bacteria
$ npx zcurvejs --island-calibrate-all --island-calibrate-jobs 14
```

`--island-calibrate-force` recomputes existing entries. These caches can be
deleted and rebuilt without affecting source sequences or annotations.

## Static deployment

![The server and static deployment arrangements. The static bundle supports browser-side analysis but does not include the genome database.](img/docs/hosting.svg)

```console
$ node deploy.js
```

This writes `build/deploy/`. The static site contains the browser application,
WebAssembly core, documentation and metadata endpoints, but not the genome
database. Every link is relative, so the folder can be hosted at a site root or
under a prefix.
