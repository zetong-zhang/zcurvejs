# The database

ZCURVEDB stores representative genome assemblies and sequence-level records for
Bacteria, Archaea, Eukaryota, plasmids, organelles and viruses. The current
release contains 131,716 records and 169,481 sequence units.

![The main record groups in the database catalogue.](img/docs/database.svg)

## Searching and browsing

The landing page groups records by biological category and summarises collection
coverage. Search accepts assembly accessions (`GCF`/`GCA`), replicon accessions
(`NC`/`NZ`, with or without a version suffix), organism names, species names and
taxonomic lineage terms. Results can be filtered by group, assembly level,
type-strain status, V shape and sequence length.

Click a sortable column to change the order and use the pager to browse. Current
filters, sorting and page position are preserved in the URL.

## Record page

![A database record showing its summary, Z-curve components, replication origins and pORI/pTER markers.](img/docs/database-record.png)

### Summary and annotations

The summary reports accession, organism, lineage, length, GC content, sequence
count, assembly level, type-strain status and available annotations. Origin rows
identify whether a record comes from DoriC, Ori-Finder-Arch or a deposited
GenBank/RefSeq `rep_origin`.

### Z curves

The Z-curve figure shows RY, MK, AT and GC disparities, plus CDS Skew when the
sequence has enough annotated CDSs. CDS Skew uses a separate right-hand scale.
GC Profile and CpG Profile appear in their own figures.

Hover to compare visible curves at one base. Drag to zoom, use Shift-drag to pan,
and double-click to restore the full molecule. Legend entries independently show
or hide curves, replication origins, pORI/pTER and island bands.

### Sequence selection and rotation

Assemblies with multiple sequences provide a Sequence selector. **Custom**
rotation is available for any loaded sequence. **Origin** and **Terminus**
require a prokaryotic V-shaped chromosome with assigned pORI and pTER positions.

Curves, features and origin markers rotate together, while plot labels continue
to show positions in the original coordinate frame. Rotation is remembered for
each sequence and restored when you switch back.

## Islands

GC Profile Islands and CpG Profile Islands are collapsible. Their tables can be
filtered and show at most ten rows per page. GC Profile results include GC
content. **Download CSV** contains all islands matching the current filter.

Both profile plots include a secondary GC-content trace for the segments between
island boundaries.

## V shape and origins

The V-shape column applies to bacterial and archaeal chromosomes. RY and MK are
assessed first, with CDS Skew as a fallback. The record summary reports the
overall result and the individual component results.

When a chromosome is V-shaped, the database assigns one pORI and one pTER and
marks them on the plots. MK normally determines the pair; RY or CDS Skew is used
when needed. Plasmids, unlocalised contigs and other non-chromosomal elements are
excluded from chromosome typing.

Replication origins are shown with their source:

- **oriC (DoriC)** for curated candidate origins.
- **oriC (Ori-Finder-Arch)** for archaeal predictions.
- **rep_origin (GenBank/RefSeq)** for origins deposited with the sequence record.

## Downloads

**Save figure** exports the current plot at high resolution with a ZCURVEDB
watermark. **FASTA** and **GFF3** download every sequence in the assembly using
each sequence's remembered rotation. Island tables and filtered result lists can
also be downloaded as CSV.
