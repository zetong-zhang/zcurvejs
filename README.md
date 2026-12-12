# zcurvejs

Z-curve representation of DNA sequences -- the component series, the Z-islands
inside it and the Z-curve parameters -- with every hot loop in C++ behind a
Node-API addon.

No runtime dependencies and no build system: one `build.js` that calls the
compiler directly, and the algorithms in one header and one source file.

**Status: current.** The package provides the five cumulative Z-curve
components, Z-islands, k-mer parameters, a WebAssembly browser path and
`npx zcurvejs`, which starts **ZCURVEDB** with the Plotter, 3D view, Encoder and
genome database. The numerical core is tested against independent references.

## Install

```console
$ npm install zcurvejs    # builds the addon from source
```

Needs Node 18 or newer and a C++17 compiler: `g++` (MinGW-w64) or MSVC. The
Node headers and, on Windows, `node.lib` are looked up in the usual places; if
they are missing, run `npx node-gyp install` first.

From a checkout:

```console
$ npm install          # runs node build.js
$ npm test             # the suite, node:test, no dependencies
$ npm run dev          # the server, reloading the page as files change
```

`npm run dev` runs the server under `node --watch` and turns on the reload
endpoint. A page opened from it keeps an event stream to `/__reload`: editing a
stylesheet swaps it in place, editing anything else reloads the page, and a
change on the server restarts the process and the page comes back on its own.
The plain `npm start` server sends neither the stream nor the client.

## API

```js
const { zcurve, findIsland, zParam } = require('zcurvejs');

zcurve('ACGT', 0);
// Float64Array(4) [ 1, 0, 1, 0 ]

zcurve('AAAAGGGG', 4, true);
// Float64Array(8) [-0.5714, -1.1429, -1.7143, -2.2857, -1.8571, -1.4286, -1, -0.5714]

zParam('AACG');
// Float64Array(3) [ 0.5, 0.5, 0 ]

zParam('AAAACCCCGGGG', { phase: true });
// Float64Array(9) [ 0.5, 0.5, 0, 0, 0.5, -0.5, 0.5, 0, -0.5 ]

const { filtered, islands } = findIsland(zcurve(seq, 4));
islands;
// [ { start: 8003, end: 11009, slope: 0.479 } ]
```

### `zcurve(sequence, component, prime = false) -> Float64Array`

One value per base, with `component` selecting the series:

| `component` | name | definition |
| --- | --- | --- |
| `0` | RY Disparity | `(A_n + G_n) - (C_n + T_n)` |
| `1` | MK Disparity | `(A_n + C_n) - (G_n + T_n)` |
| `2` | WS Disparity | `(A_n + T_n) - (G_n + C_n)` |
| `3` | AT Disparity | `A_n - T_n` |
| `4` | GC Disparity | `G_n - C_n` |

The short identifiers `x`, `y`, `z`, `AT` and `GC` remain in `COMPONENTS[].name`
for code that needs them; the interface always shows the names above.

**Alphabet.** `A C G T` literally, `U` as `T`, the twelve IUPAC ambiguity codes,
`N` and the gaps `- . ~ *`, in either case. **Every other character counts as
`N`**, i.e. contributes nothing -- including spaces, digits and non-ASCII text.
A string is read one byte per UTF-16 code unit, so positions are preserved.

**Degenerate bases.** A definite base moves the cumulative point by one step:

| base | x | y | z | AT | GC |
| --- | --- | --- | --- | --- | --- |
| `A` | +1 | +1 | +1 | +1 | 0 |
| `C` | -1 | +1 | -1 | 0 | -1 |
| `G` | +1 | -1 | -1 | 0 | +1 |
| `T`/`U` | -1 | -1 | +1 | -1 | 0 |

An ambiguous base contributes the *mean* over the bases it stands for, which is
the only choice that keeps the map linear in the base distributions: `R` (A or G)
gives `(+1, 0, 0, +.5, +.5)`, and `N` (all four) gives zero -- the tetrahedron
centre maps to the origin, so an unknown base leaves the cumulative point where
it was.

**`prime = true`** removes the fitted trend. The slope is the one through the
first and the last value, `k = (s_L - s_1) / (L - 1)`, and every point becomes
`s'_n = s_n - k (n - 1)` for `n = 1 .. L`: the line through the first point is
what is removed, so the first value stays where it was and the last lands on it.
A series shorter than two points has no slope and is returned unchanged.

### `findIsland(values, { window = 60, sigma = 3, minR = 0.98 })`

Locate the Z-islands of one component series. A Z-island is a stretch of the
cumulative series that rises almost linearly, i.e. a segment of the genome whose
base composition is consistently skewed one way. The detection is the algorithm
of the *Zisland* finder:

1. detrend the series through its two endpoints;
2. smooth it with a circular Gaussian of standard deviation `sigma`;
3. slide a window of `window` bases along it while the correlation between the
   smoothed values and the position inside the window stays above `minR`;
4. narrow each region to the stretch between its lowest and highest smoothed
   point, and discard stretches shorter than 10 bases.

It takes the **series**, not the sequence, so it works on all five components
without a special case -- the detection only looks at the shape of the curve.
`start`/`end` are the lowest and highest smoothed point with `end` exclusive;
`slope` is `(high - low) / span`.

The series is always treated as a **ring**, whatever the real topology of the
sequence: the scan walks all the way round, so a stretch that crosses position 0
is found as one island. Its `end` is then greater than the length, meaning it
continues from position 0.

### `zParam(sequence, { k = 1, phase = false })`

The Z-curve parameters of a sequence, up to a k-mer context. With `k = 1` they
are the classical triple, i.e. the base composition in the Z-curve basis:

```js
zParam('AACG');
// Float64Array(3) [ 0.5, 0.5, 0 ]
```

`(L, x, y, z)` is a lossless description of `(A, C, G, T)`, which is what makes
these three *the* parameters. Every sum is divided by the length, so the values
sit in `[-1, 1]` and compare across sequences.

With a larger `k` each k-mer contributes the increments of its **last** base to a
bucket chosen by its first `k - 1` bases, so the array has `3 * 4**(k-1)` values
(`index = context * 3 + component`, context in base-4 with `A=0, C=1, G=2, T=3`).

`phase: true` splits the same k-mers by the phase of their first base and divides
by `L/3` instead, giving `9 * 4**(k-1)` values, indexed
`phase * 3 * 4**(k-1) + context * 3 + component`. The length must then be a
multiple of 3, because a phase only means something for a gene. At `k = 1, 2, 3`
the output is 9, 36 and 144 values, matching the `mono`/`di`/`tri` transforms of
the ZCURVE lineage (up to the order of the context buckets).

A degenerate context base spreads each k-mer over the buckets it could be, by the
uniform distribution over the bases it stands for: `R` gives half to A and half to
G, an unknown base a quarter to each.


## Deployment

The page runs anywhere and under any path: every URL in `web/` is relative, so
`https://host/tools/zcurve/` works without configuration, and
`zcurvejs --base-path /tools/zcurve` mounts the server itself under a prefix.
The UI talks to a *session* (`web/backend.js`), not to `fetch`, which is the seam
the browser-side WebAssembly path plugs into. See [docs/deployment.md](docs/deployment.md).

## Built-in server — ZCURVEDB

```console
$ npx zcurvejs
zcurvejs 0.0.2 -- Z-curve analysis
  listening on http://0.0.0.0:3000
  database: https://tubic.tju.edu.cn/zcurve
  press Ctrl+C to stop
```

That starts **ZCURVEDB** on port 3000 and opens the page. The npm/CLI release is
`0.0.2`, while the numerical core and database interface identify the current
database release as `3.0.0`. Everything
runs in this process -- nothing is uploaded. The server listens on all IPv4
interfaces by default, so other hosts can connect if the firewall allows it;
use `--host 127.0.0.1` to keep it local.

```
-p, --port <n>    port to listen on (default: 3000; 0 picks a free port)
-H, --host <h>    address to bind (default: 0.0.0.0, all IPv4 interfaces)
    --database-url <url|local>
                       database source (default: https://tubic.tju.edu.cn/zcurve)
    --no-open     do not open the browser
```

A standalone server uses the hosted ZCURVEDB database by default. It proxies
the database API through the local server, so the browser remains same-origin
and no genome files are copied to the client. Pass `--database-url local` with
`ZCURVE_DB` set to use a local store instead; `ZCURVE_DATABASE_URL` provides the
same URL override as an environment variable.

The page has the following views:

| view | what it does |
| --- | --- |
| **Home** | the landing page: what the Z-curve is, what the three tools do, and where the database lives |
| **Z-curve Plotter** | an integrated plot for RY, MK, WS, AT and GC disparities and their derivatives, plus CDS Skew and CpG Profile; tracks have independent priming, Y flipping and island finding, and GenBank annotations share their base axis |
| **Z-curve Plotter (3D)** | the Z-curve as a path through space, with the axes fixed at X = RY, Y = MK and Z = WS disparity; several sequences share one space, for comparison. |
| **Z-curve Encoder** | turn a set of sequences into a parameter matrix, one row per sequence. Several *layers* can be stacked -- a layer is one encoding (a k-mer length, optionally with the three phases) -- and the layers are concatenated left to right; Standard or MinMax scaling is applied per column |
| **Z-curve Database** | the genomes held on the server: search, filters, V-shape classification and a record page with RY, MK, AT, GC and CDS Skew together, WS-derived GC Profile, CpG Profile, DoriC origins, pORI/pTER and rotation; `Open in plotter` hands a genome to the full Plotter |
| **Documentation** | the built-in guide to the views, formats, algorithms and deployment options |
| **About** | package version, component definitions and server information |

The Plotter aligns nucleotide-derived Z-curve tracks, annotation-derived signals
and genomic features on one coordinate axis. Component-specific island searches,
V-type landmarks, sequence rotation and a comparative 3D view are integrated
into the same workflow; the user guide describes the individual tracks and
analyses.

The encoder is the machine-learning side of the page. Its input is a set of
sequences and its output is a rectangular matrix: every sequence becomes one row,
and the column count follows from the encoding alone, so a 300 bp fragment and a
3 Mbp chromosome give vectors of equal length while their values differ. The values are
Z-curve parameters -- for a given *k*, each k-mer context contributes
x = (A+G)-(C+T), y = (A+C)-(G+T) and z = (A+T)-(G+C), divided by the length --
and they can be scaled per column with a Standard or MinMax scaler. That is the
input shape genomic-element predictors are trained on: *Ori-FinderH* turns human
replication origins of any length into Z-parameter vectors exactly this way --
stacking k = 2, 3 and 4 gives the 252-dimensional space it found best -- and
*Ori-Finder 3* predicts replication origins across the budding yeast genome.

The **Example genome** button loads a real record: the primary chromosome of
*Treponema pallidum* subsp. *pallidum* str. Nichols (GCF_000410535.2,
NC_021490.2, 1,139,633 bp, 1,095 displayed features, 52.79% GC), bundled under
web/examples/.

The browser tab names the tool you are in: `ZCURVEDB · Z-curve Plotter`, and so on.
Above the plot, the genome card shows what the file said about itself -- length, GC
content, GC and AT skew, the number of ambiguous characters, the base composition
as a bar, and, for GenBank, the accession, topology, organism and feature count. A genome
page also classifies the primary and secondary chromosomes from their RY and MK
Disparity curves as `Full-V`, `RY-V`, `MK-V`, `Mixed` or `Neither`. When neither
composition curve forms a V, annotated chromosomes are tested with the CDS-skew
V model and may receive the fallback label `CDS-V`. For a single assembly, the
type is one of `Full-V`, `RY-V`, `MK-V`, `CDS-V`, `Mixed` or `Neither`. For an
assembly with several replicons, it reads the primary and secondary chromosomes
and leaves plasmids and unplaced sequence out of the result. The first such
visit looks up the deposited sequence roles by assembly accession, then caches
the small metadata report beside the database; sequence data stays local.

Each genome receives one pORI and one pTER. MK Disparity normally supplies the
pair through its maximum and minimum. When both RY and MK are V-shaped, their
endpoint-closed curves are correlated: a correlation greater than 0.1 switches
the pair to the MK minimum and maximum because its polarity is reversed relative
to RY, while other values retain the usual MK maximum and minimum. An RY-only V
uses its minimum and maximum. When neither composition curve supplies a V, a
CDS-V uses its fitted valley as pORI and its maximum as pTER.

The database also carries the DoriC 14.0 origin map. It matches assemblies by
RefSeq accession and chromosomes by accession without the version suffix. More
than one candidate origin is kept for a chromosome; the record page shows the
best-supported candidate, its evidence level and the number of alternatives.

Opening a sequence starts with **RY Disparity**, **MK Disparity** and primed
**WS Disparity**. The remaining components can be added as independent tracks.
All tracks share one base axis, retain their own Prime, Flip Y and island
settings, and are described in the [Plotter guide](docs/guide/plotter.md).

The page keeps the sequences you open in memory (the last eight, for half an
hour), so moving a slider or changing a parameter does not upload the genome
again. It is also a JSON API:

| endpoint | body | returns |
| --- | --- | --- |
| `POST /api/open` | the sequences as `text/plain`, FASTA or plain | `{ id, length, gc, counts, header, records, list }` |
| `POST /api/open-record` | a browser-parsed record, including its annotations | the same session shape as `/api/open` |
| `POST /api/zcurve` | `{ id, index?, component, prime }` | raw `float64`, one value per base; the stats are in `x-series-*` headers |
| `POST /api/plot` | `{ id, index?, columns, start, end, prime }` | one min/max span and one sample value per display column |
| `POST /api/island` | `{ id, index?, component, prime, flip?, window?, sigma?, minR? }` | `{ islands: [{ start, end, slope, gc, gcSkew, atSkew }] }` |
| `POST /api/param` | `{ id, index?, k, phase }` | `{ values: number[], contexts, components }` |
| `POST /api/parameters` | `{ id, index?, from, to, k, phase }` | parameter values for one named sequence interval |
| `POST /api/encode` | `{ id, k, phase, scale, limit? }` | `{ names, values, scaling, rows, columns, sequences }` |
| `GET /api/database` | — | `{ configured, endpoint, categories, note }` |
| `GET /api/health` | — | `{ ok, name, version, packageVersion, components }`; `version` is the database/core release and `packageVersion` is the npm release |

A FASTA file keeps all of its records: `index` picks one for the plotter, the
encoder walks through all of them. `scale` is `none`, `standard` or `minmax` and
is applied per column, across the sequences. `flip` negates the series before the
finder runs, which is how the page turns a track upside down: islands then come
from the falling stretches. The island `window` defaults to 24000 with `minR`
0.98 on the server, and `flip` defaults to false.

The series comes back as bytes rather than JSON on purpose: a 5 Mbase genome is
40 MB of `float64`, which JSON would inflate and the browser would have to parse
element by element. Open the page with `?demo=plotter` or `?demo=encoder` to load
a built-in example.

## Documentation

The page carries its own guide: open `#docs`, or **Documentation** in the sidebar.
It covers what each view does, how to read the figures, the formats and limits it
accepts, and how to run the server. It is written for the person using the tools;
this README, `docs/architecture.md` and `docs/development.md` are for whoever
works on them.

## Design

* **No dependencies.** The addon uses Node-API directly (`node_api.h`), not
  node-addon-api; `build.js` calls the compiler itself. `package.json` declares
  no `dependencies` at all.
* **Node-API, not V8.** The addon is built against the stable ABI, so it does not
  have to be recompiled for every Node release.
* **`Float64Array` output, deliberately.** Every value is an exact integer or an
  exact multiple of 1/2, 1/3 or 1/4, so `float64` represents the series without
  loss.
* **No copies.** The result is allocated as an `ArrayBuffer` by the addon and
  wrapped in a typed array; input arrives through the buffer protocol, so a
  `Buffer`, a `Uint8Array` or an `ArrayBuffer` costs no copy either.
* **No layers to read through.** The C++ core is one header and one source file;
  the JavaScript API is one small module, and the server is `node:http` plus
  three files. See [docs/architecture.md](docs/architecture.md).

## Layout

```
include/zcurve/zcurve.hpp   components, build_profile(), find_islands(), kmer_params()
include/zcurve/version.hpp  database/core release macros
src/zcurve.cpp              lookup table, accumulation loop, both scans, k-mer sums
src/addon.cpp               the Node-API binding (the only file with node_api.h)
src/wasm.cpp                the same core behind a plain C ABI, for Emscripten
index.js                    the public API
index.d.ts                  TypeScript declarations
build.js                    compiles the addon, standard library only
build-wasm.js               compiles the core to web/wasm/ (needs em++)
deploy.js                   assembles the static bundle for a plain web server
bin/zcurvejs.js             the CLI that starts the local server
server/                     the HTTP server: static files, JSON and binary endpoints
web/                        the analysis page (vanilla HTML, CSS and canvas)
  backend.js                the session the page talks to (HTTP)
  backend-wasm.js           the same session, computed in the browser
  core.js                   the shared wrapper over the C ABI
test/                       node:test suite, with an independent oracle
examples/                   runnable demos
bench/                      rough timings
```

## Development

```console
$ npm run build        # (re)build the addon          -> build/Release/zcurvejs.node
$ npm run build:wasm   # (re)build the WebAssembly    -> web/wasm/ (needs em++ on PATH)
$ npm test             # 432 tests
$ npm run bench        # timings on 1 and 10 Mbase
$ npm start            # ZCURVEDB on http://0.0.0.0:3000
$ npm run deploy       # static bundle                -> build/deploy/
$ node examples/basic_usage.js
$ node examples/island_detection.js
```

The page runs on either of two backends, and picks the browser one by default:
`ZCurveBackend.wasm` computes in the tab (uploads never leave it), and
`?backend=http` sends everything to the server instead. Both go through the same
session interface, and `test/wasm.test.js` pins them to identical results.

Each function is checked against an independent oracle in `test/oracle.js`:
`zcurve` against a from-the-definition loop, `findIsland` against a literal
transcription of the Zisland implementation, and `zParam` against an enumeration
of every k-mer. Island comparisons are exact; the smoothed island series is
compared to 1e-9 because `Math.exp` and `std::exp` may differ in the last bit.

## References

* Zhang C.-T., Zhang R., Ou H.-Y., *The Z curve database: a graphic representation
  of genome sequences*, Bioinformatics 19 (2003) 593-599,
  [doi:10.1093/bioinformatics/btg041](https://doi.org/10.1093/bioinformatics/btg041).
* Zhang R., Zhang C.-T., *Z curves, an intutive tool for visualizing and analyzing
  the DNA sequences*, Journal of Biomolecular Structure and Dynamics 11 (1994)
  767-782,
  [doi:10.1080/07391102.1994.10508031](https://doi.org/10.1080/07391102.1994.10508031).
* Zhang C.-T., Zhang R., *Analysis of distribution of bases in the coding sequences
  by a diagrammatic technique*, Nucleic Acids Research 19 (1991) 6313-6317,
  [doi:10.1093/nar/19.22.6313](https://doi.org/10.1093/nar/19.22.6313).
