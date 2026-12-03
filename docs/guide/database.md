# The database

ZCURVEDB stores representative genome assemblies and sequence-level records for
Bacteria, Archaea, Eukaryota and their mobile or organellar genomes. The current
release contains 131,716 records, 169,481 sequence units and 193 Gbp of
sequence. It includes 8,002 bacterial assemblies, 470 archaeal assemblies,
75,136 plasmids, 33,254 organelles and 14,422 viruses.

![What the collection stores and what it computes for a record. Sequences and annotations are stored; curves and derived views are produced on demand.](img/docs/database.svg)

## Searching and browsing

The database landing page groups records by biological category and shows
current collection statistics. Search matches accessions, organism names,
species names and any taxon in the resolved lineage. Records can be filtered by
kingdom, assembly level, V-shape status and other catalogue fields.

The result table can be sorted and paged. Current filters and sort order are
preserved in the URL, so a result view can be bookmarked or shared. Plasmids,
mitochondria and chloroplasts are counted as sequence records rather than
species.

## Record page

![The Escherichia coli K-12 MG1655 record, including its V-shape components, pORI/pTER markers and DoriC origin label.](img/docs/database-record.png)

### Summary and annotations

Each record reports accession, organism, taxonomy, assembly level, type-strain
status, length, GC content, sequence count and annotated-feature counts.
Records without annotation are marked accordingly.

### Z curves

The principal figure draws RY, MK, AT and GC disparities together, with CDS
Skew when the selected sequence has at least 100 annotated CDSs. CDS Skew uses a
separate right-hand scale. The GC Profile and CpG Profile appear as separate
figures so that each has an appropriate scale and range.

Hovering shows values at the same base across the visible curves. Drag to select
and zoom to a genomic interval, or double-click to restore the complete
molecule. Legend entries independently show or hide curves, `oriC` markers and
the `pORI / pTER` markers.

### Sequence selection and rotation

Assemblies with multiple replicons provide a sequence selector with accession
names. The selected replicon can be rotated to pORI, pTER or a custom position.
For prokaryotic sequences, rotation is available whenever the sequence can be
meaningfully repositioned. Curves, annotations, gaps, DoriC origins and island
coordinates are transformed together. The plots retain the original coordinate
frame, displaying wrapped windows as interval unions.

Rotation is remembered separately for every sequence in a multi-replicon
assembly. Switching away and back restores that sequence's previous orientation.

## Islands

GC Profile and CpG Profile each have a collapsible island table. Results are
paginated at ten rows per page and can be filtered. GC Profile rows include
measured GC content. The CSV export contains every island matching the current
filter, not only the visible page.

Each profile also displays a secondary-axis GC-content trace for the intervals
between all detected island boundaries. Island tables, chart overlays and
downloads remain synchronized with zooming and sequence rotation.

## V shape and origins

### Classification

The database reports V shape for bacterial and archaeal chromosomes. RY and MK
curves are classified independently; if neither forms a V, annotated records are
tested with CDS Skew. The record summary shows the aggregate status and the
component-level result.

### pORI and pTER

Each genome has at most one pORI and one pTER. MK normally supplies the pair from
its maximum and minimum. When RY and MK are both V-shaped, the correlation of
their endpoint-closed curves resolves MK polarity. RY-only and CDS-only V curves
use the corresponding extrema.

For assemblies with multiple chromosomes, the table identifies the source
chromosome. Plasmids, unlocalized contigs and other non-chromosomal elements are
excluded from chromosome classification.

### DoriC

The database includes DoriC 14.0 candidate origins. Records are matched by RefSeq
accession and replicon, ignoring version suffixes. The record page shows the
best-supported candidate, its evidence level, alternative candidates and a link
to the mapped origin record.

## Downloads

The record page exports:

- plotted figures;
- every sequence in the assembly as FASTA, using each sequence's remembered
  rotation;
- annotations as GFF3, with each sequence rotated independently;
- island coordinates as CSV;
- filtered genome lists as CSV.

Stored sequences and annotations are downloaded on demand. Curve traces and
derived indexes are not treated as source data; they are recomputed or cached
beside the database.

Plotted figures are exported at increased resolution and include a ZCURVEDB
watermark and the public resource address.
