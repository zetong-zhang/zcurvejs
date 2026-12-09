# Overview

ZCURVEDB turns DNA sequences into cumulative Z-curves for genome comparison,
composition inspection, island discovery and replication-origin analysis.

## Views

![How sequences and stored records lead into the four analysis views.](img/docs/views.svg)

| View | Purpose |
| --- | --- |
| Database | Search stored records and inspect their curves, annotations, V types and replication origins |
| Plotter | Analyze a supplied sequence, inspect genomic features and find islands |
| Plotter (3D) | Compare several sequences as paths through the RY–MK–WS coordinate space |
| Encoder | Convert sequences into Z-curve parameter matrices |

The **Documentation** view contains this guide. **About** reports component
definitions and version information.

## Data and privacy

Files opened in the Plotter, 3D Plotter or Encoder are processed in the browser
and are not uploaded. Records opened from the database are retrieved from the
configured ZCURVEDB service.

## Start

Run `npx zcurvejs` and open the printed address. The hosted ZCURVEDB database is
used by default. See **Running it** for local database and connection options.
