# Overview

ZCURVEDB represents DNA sequences as cumulative Z-curves. The curve preserves
the sequence while making global and local compositional patterns visible. It
can be used for genome comparison, island detection, annotation-guided
inspection and replication-origin analysis.

## Views

![What leads into each view. A user sequence reaches the Plotter, 3D view and Encoder; the database adds stored assemblies and annotations.](img/docs/views.svg)

| View | Purpose |
| --- | --- |
| Database | Search the genome catalogue and inspect stored sequences, annotations, V types and replication origins |
| Plotter | Analyze a supplied sequence, compare Z-curve tracks, find islands and inspect genomic features |
| Plotter (3D) | Compare several sequences as paths through the RY–MK–WS coordinate space |
| Encoder | Convert sequences into Z-curve parameter matrices for downstream models |

The **Documentation** view contains this guide. **About** reports component
definitions, package version and server information.

## Computation

Uploaded sequences are analyzed in the browser with WebAssembly. Database
records are analyzed on the server, which sends only the data required to draw
the charts. In both cases, the page and local server use the same C++ numerical
core.

## Start

Run `npx zcurvejs` and open the printed address. By default, the server uses the
hosted ZCURVEDB database. Use `--database-url local` with `ZCURVE_DB` to select a
local database. The **Running it** page lists all options.
