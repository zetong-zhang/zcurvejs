# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/). While the
version is below 1.0 the public API may change between minor releases.

## [0.0.6] - 2026-12-15

### Changed

* **All pages use the ZCURVEDB graph-paper background.** The visual language of
  the home page now extends across the Plotter, Encoder, Database and
  Documentation views while preserving the white content panels used by the
  analysis tools.

* **The database layout is better balanced at desktop widths.** The Database
  view is capped at 1440 pixels and its record tables use tighter font sizes,
  padding and minimum widths, keeping both the landing page and record lists
  readable without unnecessary horizontal scrolling.

* **The Eukaryota card has a new cover image.** The new image was centre-cropped
  horizontally to preserve its full height and compressed to match the existing
  database card assets.

## [0.0.5] - 2026-12-12

### Added and changed

* **Database records are searchable by NCBI accession.** A generated alias index
  resolves NC and NZ accession forms without scanning the full record catalogue,
  and the maintainer can rebuild it through `npm run index:replicons`.

* **The database interface is faster and easier to navigate.** Plot rendering
  work is reduced for large records, complete CSV downloads respect active
  filters across all pages, search controls are aligned consistently, and the
  eukaryotic cards are consolidated into one section.

* **The Plotter opens with a representative chromosome.** The bundled example is
  `GCF_000410535.2`, rotated to base 250,000 with WS Disparity flipped on its
  secondary axis. When CDS Skew is unavailable, WS Disparity uses that axis and
  is labelled as the GC profile.

* **Documentation and deployment output reflect the current application.** The
  guides, examples and generated static assets now describe the updated search,
  plotting and download behaviour.

## [0.0.4] - 2026-12-09

### Added and changed

* **GenBank/RefSeq replication origins are available in the database.** A new
  optional table retains deposited `rep_origin` features for bacteriophages.
  Record summaries, plot markers, source statistics and NCBI links expose these
  annotations alongside DoriC and Ori-Finder-Arch data.

* **The Plotter displays replication origins automatically.** GenBank/RefSeq,
  DoriC and Ori-Finder-Arch origins are passed together when a database record
  is opened. Each source has its own colour, label and legend switch, and markers
  rotate with the sequence.

* **The user guide now matches the application.** Documentation covers current
  sequence selection, rotation rules, origin sources, plotting controls and
  downloads without exposing internal implementation details.

## [0.0.3] - 2026-12-03

### Added and changed

* **Database records now retain rotation independently for every sequence.**
  Custom rotation is available for any loaded sequence, while Origin and
  Terminus remain tied to confirmed prokaryotic V-shapes. FASTA and GFF3
  downloads apply each sequence's remembered orientation.

* **Database charts and downloads reflect the displayed state.** Legends toggle
  curves, origin markers and island bands; exported figures use at least three
  times CSS resolution and include visible markers, legends and the ZCURVEDB
  watermark. Rotated plots retain original genomic coordinates.

* **Missing sequence topology is completed from authoritative NCBI records.**
  The optional topology table fills only absent values, preserves deposited
  topology and contributes topology status to the database API.

* **Plotter tracks expose extrema and preserve their layout through rotation.**
  Each track marks its displayed minimum and maximum with points and can rotate
  to either position. Rotation and reset retain every track and refresh existing
  island results.

* **Database landing statistics use source-neutral collection terms.** Records,
  sequence length, stored features, complete and annotated entries, replication
  origin candidates and V-shaped entries now use consistent terminology and
  percentages.

* **The guides and screenshots match the current interfaces.** Documentation
  generation is synchronized with the Plotter, database and export changes.

## [0.0.2] - 2026-12-01

### Added and changed

* **Archaeal origin predictions are available beside curated DoriC records.**
  The database returns OriFinderArch candidates as a separate prediction layer,
  preserving every candidate and its RIP/type evidence. The record view labels
  the two sources as `oriC (DoriC)` and `oriC (Ori-Finder-Arch)`, and both sets
  are positioned on the database plots with distinct marker styles.

## [0.0.1] - 2026-11-29

### Added and changed

* **Documentation now matches the integrated Plotter.** README, architecture,
  deployment notes and the user guide cover all five composition curves, CDS
  Skew and CpG Profile, their independent right-hand scale, synchronized
  annotations, island and isochore workflows, V-type landmarks and current
  deployment commands.

* **The homepage carries crawler-facing metadata.** Its title, description,
  canonical URL, robots directives, Open Graph fields and WebSite structured
  data identify the production homepage at `/zcurve/`. A homepage-only sitemap
  and matching robots entry are included in both server and static deployments.
  Explicit crawler directives cover the major international and Chinese search
  engines in addition to the generic robots rule.

* **Full-V pORI/pTER polarity is resolved from the two curve directions.** When
  RY and MK are both V-shaped, their endpoint-closed cumulative curves are
  correlated. Values at or below 0.1 keep the usual MK maximum/minimum pair; a
  clearly positive correlation means that the MK and RY extrema identify
  opposite ends, so the MK minimum/maximum ordering is reversed. The same rule
  applies in the database, Plotter, 3D Plotter and rotation targets.

* **Database chart markers stay aligned when the browser is resized.** The
  record plots repaint from their retained series and recompute DoriC origin,
  pORI and pTER markers at the new chart width. A debounced refresh also updates
  the plotted bins so zoomed curves remain sharp at the new resolution.

* **Database hover readouts use the actual plotting area.** Crosshair position,
  tooltip base coordinates and wheel zoom anchors now exclude both the left Y
  axis and the right Y-axis margin instead of treating the whole canvas as data.

* **GC Profile and CpG Profile use new island defaults.** Plotter searches for
  both profiles now start with a 20,000-point window, minimum correlation 0.97
  and sigma 3. Database chromosomes use the same values through a new cache
  policy, and the CpG island route follows the same defaults.

* **GC Profile island results can be inspected by GC content.** Each island now
  carries the GC percentage measured over its full sequence interval, including
  the two ends when a circular island crosses the origin. The database table
  exposes the value as a numeric column and adds controls for island kind and
  minimum/maximum GC content; its pager and CSV export follow the active filter.

* **Profile plots show GC content across every island-delimited segment.** For
  both GC Profile and CpG Profile, all island starts and ends partition the
  complete replicon into consecutive segments. Each segment's measured GC
  percentage is drawn as a teal trace on the profile's secondary Y axis. Each
  trace has a legend toggle, updates with zooming and panning, and reports the
  segment percentage in the hover tooltip.

* **Database records can be rotated without downloading their sequence.**
  Prokaryotic replicons, whether linear or circular, rotate to pORI, pTER or a
  custom base, and every chart is recomputed server-side from the new origin.
  Island bands and tables, GC segments, assembly gaps, DoriC origins and
  pORI/pTER markers move with the curves. FASTA and GFF3 exports follow the
  displayed orientation, and **Open in plotter** preserves the rotation.

* **Every database plot carries its own action row.** Z-curve, GC Profile and
  CpG Profile each repeat the sequence selector, rotation controls, saves,
  downloads and Plotter handoff beside the plot. Selector and rotation state stay
  synchronized, while **Save figure** and **Reset zoom** affect only their own
  plot.

* **Incomplete cached replicon tables no longer disable sequence switching.**
  A cached record is considered complete only when its replicon table is
  non-empty and contains at least the number of sequences reported by the
  catalogue. Other records are refreshed before the per-plot selectors are filled.

* **CDS Skew requires at least 100 CDS records.** Plotter and database now apply
  the classifier's existing minimum to the curve itself. Sparse annotations
  disable the Plotter option, hide the database track and report CDS as
  unavailable instead of drawing an unstable curve.

* **CDS skew is a fallback V-shape classifier.** When a chromosome's RY and MK
  curves are not V-shaped, ZCURVEDB fits the cumulative forward/reverse CDS
  orientation curve and classifies it with the same endpoint closure, smoothing,
  monotone-run count and straightness threshold as RY and MK. A two-run CDS
  curve with `Q >= 0.8` is `CDS-V`; the previous independent `R2` fit is no
  longer used for typing. MK supplies pORI and pTER unless both composition
  curves form a V with opposing polarity; CDS-V supplies the pair only when
  neither composition curve does.

* **The Plotter has a CDS Skew component.** Annotation-bearing GenBank and
  database records can draw the cumulative forward/reverse CDS orientation
  curve alongside the four composition tracks. It supports the existing Prime,
  Flip Y, island finding and curve export controls; unannotated FASTA input
  reports that CDS Skew is unavailable. CDS Skew uses an independent right-hand
  Y scale, so it remains readable beside disparities with much larger values.

* **Database record charts include CDS Skew.** Annotated entries draw the
  binned CDS orientation curve with the other chromosome disparities, using a
  separate right-hand Y scale. Its legend, hover value, zooming and panning
  follow the existing chart controls; unannotated records omit the curve.

* **CpG Profile is available in the Plotter and database.** The cumulative
  binary CpG/non-CpG curve uses +1 for a CpG start, -1 for another unambiguous
  nucleotide and 0 for ambiguity or gaps. Plotter tracks enable Prime by default;
  database records draw the primed profile in its own figure. CpG islands are
  rising stretches only, and both GC Profile and CpG Profile paginate their
  separate island tables at a maximum of ten rows per page. A compact cached CpG
  block index keeps zooming practical for large stored genomes.

* **Database keyword searches now include complete taxonomic lineages.**
  Accessions, organism and species names continue to match as before, while
  searches such as `Cyanobacteriota`, `Enterobacteriaceae` or `Escherichia`
  now retrieve every record beneath the named taxon.

* **A V-shaped sequence can be rotated to its origin.** The **Rotate to
  Origin** Plotter action moves the pORI base to position 1, recomputes the
  curves, and shifts every GenBank or database annotation into the rotated
  coordinate system while preserving features that cross the new origin. The
  button then becomes **Reset**, restoring the original sequence and
  annotation coordinates.

* **The Plotter download menu exports curves and rotated records.** It offers an
  uncompressed trajectory at every base position and island coordinates. After
  rotation it also offers the current sequence as FASTA and the shifted
  annotations as GFF3, with wrapping features split into two GFF3 rows under one
  feature ID. Full trajectories keep integers exact and round fractional values
  to at most three decimal places, removing trailing zeros; rows follow sequence
  order without a separate position column.

* **The 3D Plotter classifies and rotates each path independently.** Every
  sequence now reports its V type and pORI/pTER positions, marks them in the
  3D box, and has its own **Rotate**/**Reset** control. Both Plotter views now
  accept Origin, Terminus and custom 1-based rotation targets; custom rotation
  does not require a V-shape.

* **The 3D Plotter can apply Gaussian smoothing to any trajectory.** A global
  toggle, enabled by default, and a percentage-based sigma control smooth all
  displayed paths without altering the underlying V-shape classification.

* **The curve tests close every temporary-file reader before cleanup.** Both
  comparison loops now release their cursors in `finally`, preventing Windows
  Node 18 and 20 from locking the temporary directory during teardown.

* **macOS builds link the Node-API addon as a bundle.** Apple's linker now
  leaves `napi_*` symbols for the loading Node process to resolve, matching the
  standard Node addon link mode and fixing the arm64 `undefined symbols` error.

* **The documentation's Finder controls example now uses the original Haloferax
  volcanii DS2 example.** It plots the complete 2,847,757 bp chromosome's primed
  WS Disparity and marks the islands found at the genome-scale window.

* **The in-app documentation now reads and navigates like a guide.** Each page
  has a title, summary and position in the guide; the contents panel highlights
  the section currently in view; section URLs are deep-linkable; and previous
  and next links connect the complete reading sequence. The navigation keeps one
  section level, while the page itself retains smaller paragraph headings. The
  Database, Plotter, 3D Plotter and Encoder guides include screenshots of their
  real analysis views alongside the conceptual diagrams. Narrow screens use a
  compact guide selector instead of an expanding sidebar.

* **DoriC rows in a genome record use compact labels.** The record key is simply
  `oriC` rather than repeating the sequence, DoriC version, evidence class,
  comparative support and candidate count in the heading. The sequence name and
  candidate-level details appear in the value.

* **Database entry tables expose more record-level context.** Search results and
  group lists now include assembly level, stored sequence-unit count, type-strain
  status and release date alongside size, GC and feature counts. Group-list
  headers sort their own result set, and release is available as a sort key.

* **A standalone `zcurvejs` server now uses the hosted ZCURVEDB database by
  default.** It proxies `/api/database/*` through the local server to
  `https://tubic.tju.edu.cn/zcurve`, keeping browser requests same-origin and
  streaming JSON or binary responses without copying the genome collection.
  `--database-url local` selects `ZCURVE_DB`, and `ZCURVE_DATABASE_URL` overrides
  the remote URL. The TUBIC deployment continues to use its local database.

* **The Encoder explains its parameter construction more precisely.** The formula
  panel now states the count range, the zero-based first-base definition of a
  k-mer's phase, the phased divisor and both scaling transforms. It distinguishes
  the 12, 48 and 192 unphased parameters whose concatenation gives the
  252-dimensional representation. The formula area itself uses two columns,
  becoming one column on narrow screens.

* **The Plotter's Island Finder starts at Min r 0.98.** The HTTP backend uses
  the same default, while cached database island presets keep their own stored
  policy until they are recalibrated.

* **The bundled example is Escherichia coli K-12 MG1655 (NC_000913.3).** The
  Plotter and the 3D fallback use the 4,641,652 bp bacterial reference chromosome
  in place of the Haloferax record.

* **The built-in server listens on all IPv4 interfaces by default.** `npx
  zcurvejs` and `npm start` now bind to `0.0.0.0`, so another host can connect
  when the firewall permits it. `--host 127.0.0.1` still restores local-only
  access.

* **The database record table states V-shape and predicted boundaries in plain
  terms.** V-shape is a Yes/No field rather than a component-type label, and the
  origin and terminus header spells out the putative pair while the positions
  and plot markers keep the pORI and pTER labels.

* **The database record table shows the complete lineage.** The species-only
  row is replaced by a lineage row that reads either a string or an ordered list
  from a sidecar map. The redundant Kingdom row is removed. The map covers all
  131,716 records and is resolved through NCBI Taxonomy with TaxonKit.

* **The database calls user-visible sequence entries sequences.** Counts,
  selectors and tooltips no longer use Replicon, because a fragmented record is
  not necessarily a biological replicon.

* **The database record page omits the internal assembly grade.** The field
  remains available in the catalogue for provenance, but it no longer occupies
  a row in the user-facing record table.

* **The database combines gene and coding-sequence totals.** The coding count
  now appears beside the annotated-gene count instead of in a separate row.

* **The database summary uses a responsive four-column grid.** Two label/value
  fields share each wide row, and the layout falls back to one field per row
  when the available width is narrow.

* **Non-prokaryotic records state that shape analysis is not applicable.** Their
  V-shape and putative-boundary fields no longer remain in a checking state.

* **The Plotter's island results use the full track width.** Each row now reports
  the interval's GC content, GC skew and AT skew alongside its coordinates,
  length and slope, and the CSV export carries the same values.

* **Each Plotter track can clear its own island results.** The Island Finder's
  Clean button removes that track's table, shaded regions and island legend
  without changing its curve, parameters or other tracks. Island legends bind
  their composition label to the direction actually used for the search, so WS
  Disparity reports AT-rich normally and GC-rich after Flip Y.

### Removed

* **The discontinued standalone signal detector was removed.** Its JavaScript
  API, native and WebAssembly implementations, tests, benchmark, documentation
  and generated figure are no longer part of the package.

### Added

* **The database landing page now exposes additional collection-level
  statistics.** Alongside records, base pairs and annotated features, it reports
  type-strain assemblies, complete records, annotated records and mapped DoriC
  candidate origins. The total number of stored sequence units is reported in the
  page footnote. The values are calculated from the active index at boot.

* **The Plotter and database figures now expose the data rather than a wall of
  summary statistics.** The Plotter's detailed parameter and extended-statistic
  panels were removed; a compact strip retains length, GC, GC/AT skew,
  ambiguous bases, composition and feature count. V-shape is one of those cards
  and reports Yes or No from the loaded sequence's RY and MK curves. When the
  result is Yes, the Plotter marks pORI and pTER and gives both positions and the
  source component in its legend. Plotter legends toggle curves, island regions,
  pORI/pTER markers and base-composition segments; database legends toggle
  individual curves. Database charts now support drag-to-select
  ranges and Shift-drag panning, and every island row and CSV export includes
  its host sequence. The 3D Plotter reports the nearest sampled point under the
  pointer, including its sequence, base position and three component values.

* **The plasmid collection now has a reproducible inclusion standard.** Complete
  plasmid sequences were retained only when their RefSeq descriptions explicitly
  identified a plasmid and a complete sequence. WGS fragments, unlocalized and
  unplaced records, and `NODE_` contigs were excluded. Exact nucleotide
  duplicates, including gap positions, were collapsed with `NC_` records
  preferred over `NZ_CP` and other accessions. The standardized collection
  retains 75,136 of 142,130 source records; 62,402 incomplete or unlocalized
  records and 4,592 exact duplicates were excluded. The site index now contains
  131,716 records and 193,030,447,417 bp.

* **The 3-D plotter opens on a fitted comparison view.** The initial yaw, pitch
  and zoom show both example *E. coli* paths apart, keep the Z axis legible, and
  leave the coordinate box inside the canvas. Double-click resets to the same
  view.

* **A genome has one pORI and one pTER.** MK Disparity has priority: when it is
  V-shaped its maximum is pORI and its minimum is pTER. RY Disparity is used
  only when no chromosome has an MK-V curve; then its minimum is pORI and its
  maximum is pTER. The chosen pair identifies its source component and
  chromosome, comes from the endpoint-closed smoothed series, and is marked on
  the plot when that chromosome is shown. Plot labels show only **pORI** and
  **pTER**; the source component remains in the record table.

* **The origin map carries DoriC 14.0.** The 431,498 DoriC rows were matched to
  the local store by assembly accession and by chromosome accession without its
  version suffix. The mapping covers 6,838 of 8,002 bacterial assemblies, 6,948
  replicons and 9,515 candidate origins; 21 of the mapped candidates have linked
  experimental evidence. Thirty-five replicons had more than one DoriC version,
  resolved by sequence length and then by the newer version. Every candidate is
  retained and drawn at its own position, with the best-supported candidate
  highlighted. Every row in the record table links to its DoriC origin record
  and shows the evidence, comparison support and best-candidate status.

* **A genome record states its RY-V, MK-V or full-V type.** RY Disparity and MK
  Disparity are classified independently. `Full-V` means both are V-shaped,
  `RY-V` means only RY is, `MK-V` means only MK is, and `Neither` means neither
  is. The classifier removes endpoint drift before examining the ring, so a net
  skew in the whole molecule cannot make a real V look flat at the cut.
  Multi-replicon assemblies are read from their NCBI sequence reports: primary
  and secondary chromosomes take part, while plasmids, organelles, unplaced
  scaffolds and unlocalized contigs do not. The reports are cached beside the
  database. A chromosome set with different V types appears as **Mixed** rather
  than being reduced to a single component or chromosome.

* **The island table pages through every result.** It shows 20 islands by
  default and offers 20, 50 or 100 per page, with numbered pages, first and
  last, previous and next, and a jump box. CSV export still contains every
  island rather than one page.

* **The island parameters are calibrated on the genome, and the linearity is
  tested against the genome's own chance level.** The finder's threshold was a
  fixed 0.98 for every genome, which neither scaled with the molecule nor said
  anything about significance. The calibration measures the finder's own
  statistic — the core's `correlation()`, constant and all — on windows placed one
  window apart so the samples do not overlap, takes the 99th percentile of its
  absolute value as the level a random window reaches there, and runs the finder at
  that level. Both directions are searched — AT-rich on the primed WS curve,
  GC-rich on its negation, against one level — and the table and the figure tell
  them apart. The window runs from 5 kb, which keeps a plasmid in play, to a
  fiftieth of the molecule in steps of four, and the smoothing stays at the
  finder's default,
  because a ten-point kernel is ten bases. Among scales where significance holds,
  the record page shows the largest that still reports at least five islands,
  falling back to three and then one; the whole table is cached, so the rule can
  change without recomputation.

  *Fixed after the first release of the calibration:* the island kinds were
  swapped. The drawn profile is the negated cumulative (A+T)-(G+C), so a stretch
  that rises on it is GC-rich, not AT-rich; the code assigned the two labels the
  other way round, and the guide claimed a GC-rich segment appeared as a descent.
  The labels, the guide and the figure comment now agree with the arithmetic, and a
  test pins the convention on a sequence with a GC-rich middle third. The cached
  records were relabelled in place, since only the word changed and not the
  geometry.

  The scale policy was revised once the first full calibration was measured: the
  median island tracks the window rather than the threshold (5 kb gives 5.4 kb,
  20 kb gives 21 kb, 80 kb gives 102 kb on *E. coli* K-12), so the earlier ceiling
  of a two-hundredth of the genome left bacteria with windows of 5 kb and their
  islands as fragments. With the ceiling at a fiftieth, the same genome chooses
  80 kb and reports 5 islands with a median of 101.9 kb, at a level of 0.9809 and
  2.3 s per genome.
* **The feature names, and a list that sorts.** The feature endpoint returns the
  gene, the locus tag and the product apart from one another, and a gene takes the
  product of the coding sequence that describes it, so a feature carries a name
  rather than a locus tag alone. The genome list sorts by organism, size, GC,
  feature count or accession, takes a size range, and writes its filters into the
  address, so a search is a link. Two data repairs ride along: 699 products in the
  store kept a stray opening quote from the GenBank qualifier and are cleaned on
  the way out, and the figure index -- which had silently emptied the chart
  loading badges -- is carried on the figure itself.
* **The data leave the page.** `?format=fasta` on the sequence endpoint writes
  one record per replicon, wrapped at sixty bases, with an assembly gap as `N`;
  the writer decodes a megabase at a time, so a three billion base genome never
  becomes one string. `?format=gff3` on the feature endpoint writes one line per
  interval with a shared ID for a spliced frame. `?format=csv` on the search
  endpoint writes the whole filtered set -- eight thousand rows for the bacteria,
  not the five hundred a page can hold. The record page offers FASTA, GFF3 and a
  PNG of its two charts; the plotter offers its figure and its island and peak
  tables; the list offers its CSV. The landing page now states where the data
  come from, the date of the snapshot and how to cite it.
* **The islands the GC Profile shows.** `POST /api/database/islands` runs the
  island finder over the primed WS curve of one replicon -- the curve the second
  figure draws -- and returns the stretches with their position, length and
  slope. The record page shades them under the curve and lists them below it,
  with the window, sigma and min r that produced them. The finder sees
  the curve as drawn, so a positive slope is a rise on screen. A four megabase
  genome answers in about 0.8 s and the answer is cached per replicon.
* **A curated origin, when the collection carries one.** The store reads an
  optional `doric/index.json.gz` beside the genomes, keyed by replicon
  accession, and the record page draws the best-supported origin as a dashed
  line on both figures and states its position and the table's version. Without
  the table the field is null and no position is invented: the curve reading is
  offered separately. The figure
  index was also carried on the figure copies rather than looked up in the
  original array, which had silently emptied the loading badges.
* **The parameters of a sequence, and of any stretch of it.** `POST
  /api/parameters` reports the length, the base counts and the three Z-curve
  parameters of a named range, in the server build and in the browser build
  alike. The plotter shows them in a panel under the sequence card: the whole
  sequence first, then the stretch the reader names with two positions or with
  the window that is on screen. A stretch is named, never slid, because a
  parameter belongs to a piece of sequence and not to a moving window.

* **A shape reading of a chromosome's MK Disparity curve.** `POST
  /api/database/shape` labels a single circular prokaryotic chromosome as V (one
  origin and one terminus, two monotone runs), Z (two of each, four runs) or
  neither, and answers `applicable: false` with the reason for anything else --
  a eukaryote, a multi-replicon assembly, a linear molecule. The series is
  decimated, smoothed circularly and rotated to begin at its maximum, so the
  count does not depend on where the sequence was cut; runs shorter than a
  fifth of the range are treated as wobble, and the remaining turns must explain
  the curve to 0.9. Over a sample of forty bacterial and archaeal chromosomes,
  sixteen read as V, two as Z and twenty-two as neither.

* **A documentation view, served by the page itself.** The sidebar entry and the
  home page's Documentation chip now open `#docs` instead of the repository's
  README. The view holds a guide written for the reader of the page -- overview,
  the database, the plotter, the encoder, the Z-curve, formats and limits, and
  how to run it -- and renders it through `build/make-docs.js`, which writes
  `web/docs.json` and runs as part of `node deploy.js`. Contents on the left, the
  page on the right. The package's API reference, the build and test notes and
  the repository layout stay in the repository and in the README, where their
  readers are.
  Ten figures illustrate it, drawn by `build/make-doc-figures.js` from the
  example genome through the core itself -- the walk of a sequence, the four
  disparities, the effect of prime, the islands and the peak the finders
  report, the GC Profile, and three diagrams of what is stored, what a layer
  adds, and how the page is served -- so a picture cannot claim something the
  code does not do.

### Fixed

* **The database Plot tooltip now follows the pointer.** Its containing block
  had no positioned ancestor, so the browser measured the tooltip from a higher
  element and placed it away from the cursor. The curves region now owns the
  positioning context, and the tooltip flips above or left when it would leave
  that region.

* **Bacterial and archaeal chromosome islands now use the plotter defaults.**
  The database had calibrated a different window and threshold for every
  chromosome, so the same stretch could move between records and could not be
  reproduced by entering the plotter defaults. Every complete or
  chromosome-level bacterial and archaeal assembly now caches its primary
  chromosome at a 24 kb window, sigma 3 and min r 0.985. Plasmids and fragmented
  assemblies keep the calibrated policy. A group calibration recomputes only
  the chromosomes whose policy differs, so restoring a uniform island set does
  not require touching every plasmid.
* **The database figure draws one curve, defined in one place.** The drawing code
  carried its own accumulation, its own detrend and its own gap arithmetic beside
  the core's, and the three had drifted apart: the slope came from the whole
  assembly while the window was one chromosome, the distance was counted in packed
  positions while the length was the genome's, and the polyline began one column
  into the window. `server/curve.js` now owns the definition -- the cumulative
  values the core returns for the sequence, relative to the molecule's first base,
  detrended over the replicon -- and offers two cursors over it, one counted from
  the block index and one walked over the packed bytes. `server/database-plot.js`
  only picks positions: one point per column boundary, a few dozen samples per
  column for the envelope. Measured on the record page, the 249 Mb human
  chromosome went from a 1 070 995 unit gap between its ends to 0.0000, and a
  bacterial chromosome closes equally; the figure is drawn in 320 ms. Seven new
  tests pin both cursors to the core at every position, and the detrended range to
  the core applied to that slice.
* **A large genome draws in a fraction of a second.** The figure used to walk
  the stored sequence base by base, and the primed curve needed a second walk of
  the whole genome to find its detrend slope: a quarter of a gigabase cost 2.2 s
  for the four disparities and 15.6 s for the GC Profile. The server now keeps a
  counting index -- how many A, C, G and T in every block of 4096 bases -- beside
  each genome, so both curves are a lookup per block and per column, and the
  slope comes from those totals. Measured on the 3.3 Gbp human assembly: 2 206 ms
  to 212 ms, 15 611 ms to 134 ms, and 6 to 9 ms once a window is cached. The
  record itself also stopped parsing a hundred thousand features to learn its
  replicon table: the small part is cached beside the genome, which takes the
  detail response from 2 639 ms to 25 ms. `--index` and `--index-group` build the
  index ahead of time. Two tests pin the counting path to the core: the curve at
  every column boundary and the detrended curve must equal what the addon returns.
* **A large genome no longer freezes the drawing area.** Opening a record asked
  the server for the GC Profile islands, and that handler read the whole packed
  genome and then decoded it into a buffer the size of the genome -- three
  gigabytes for a mammal, allocated synchronously inside the request, so every
  plot request behind it waited and the page appeared dead. The handler now reads
  only the bytes of the replicon it needs, refuses a replicon above 8 Mb with a
  sentence, and the page starts the walk by itself only up to 5 Mb, above which a
  **Find islands** button asks for it. Two requests for the same window are now
  one computation, so the four curves of a figure cost one pass instead of four:
  a 249 Mb chromosome paints in 8.3 s with the server still answering in 320 ms.
* **The references now match the publishers' records.** The database paper was
  cited as 2005 with its authors in the order Zhang, Ou, Zhang; it is Zhang,
  Zhang and Ou, *Bioinformatics* 19(5), 593-599, 2003, and it carries a subtitle.
  The 1991 paper was cited under a title it does not have: the published title is
  "Analysis of distribution of bases in the coding sequences by a diagrammatic
  technique". All three entries gained the volume and issue, the page range and a
  DOI, checked against the metadata deposited with Crossref. The provenance card
  also moved to the foot of the landing page, below the group cards.
* **The genome list did not load.** The route handler kept the query of the
  address in a local called `search`, which is also the name of the function that
  fetches a list; the name shadowed the function, and every visit to a group
  (`#database/bacteria`) threw `search is not a function`. The boot code caught
  it and replaced the landing page with a notice, so the page looked broken
  rather than wrong. The local is now `searchText`, and the catch reports the
  error it caught instead of the sentence "the endpoint did not answer" -- which
  is what made the cause visible.


* **A gene that runs over the origin no longer covers the whole genome.** On a
  circular molecule the annotation can split such a gene into two intervals, one
  at each end. The feature endpoint took the smallest start and the largest end
  of every interval, which turned a `1..40` plus `2088700..2088737` gene into one
  span across the entire molecule, and the track drew a box over everything. The
  intervals now travel as their own segments and the track draws each of them;
  the hover reports the same ranges. A gene the store holds as one interval is
  untouched.


* **The 3-D plotter's example compares two real genomes.** It used to draw one
  genome and its reverse complement; it now loads *Escherichia coli* K-12 MG1655
  and O157:H7 Sakai from the database, one path each. O157:H7 Sakai
  (GCF_000008865.2) joins the store as a comparison strain beside the E. coli
  species representative, which brings bacteria to 8,002 and the total to
  131,716. Without a database behind the page the button falls back to the
  bundled Haloferax volcanii pair.


### Changed

* **The local server starts on a stable default port.** `npx zcurvejs` and
  `npm start` now listen on `http://127.0.0.1:3000/`. `--port 0` still asks the
  operating system for a free port when 3000 is unavailable.

* **The plotter's curves now match the database preview.** Each track is drawn
  as a faint envelope for the spread inside a pixel column, then a crisp 1.6 px
  line through the middle of that spread, clipped to the plot; the four shared
  components take the preview's exact hues. A redraw of a 2.85 Mbp genome over
  three tracks costs 18.9 ms at the last draw and 24.5 ms at the worst.


### Changed

* **Every label, phrase and sentence now starts with a capital letter.** The
  page had drifted into lowercase heads and buttons -- "organism", "next ›",
  "go to", "drag to rotate", "loading this genome…" -- which reads as code rather
  than as copy. Data values, mathematical symbols and proper nouns are untouched.


### Changed

* **The database pager grew up.** Both lists now have first and last buttons,
  page numbers with an ellipsis where the run skips, a jump box that accepts a
  page on Enter, and a per-page choice of 20, 50 or 100 rows. A single pager
  serves the group list and the landing search, and a page change no longer
  leaves the reader half way down the previous page.


### Changed

* **The sidebar folds into a bar on a narrow screen.** Below 1000 px the column
  becomes a 52 px bar across the top holding the name and one button; the menu
  opens under it and closes on a choice, on Escape, or on a tap outside. The
  logo, the version line and the TUBIC link stay out of the way until there is
  room for them again.


### Added

* **Z-curve Plotter (3D).** A new view draws the Z-curve as a path through
  space: the three axes are fixed at X = RY disparity, Y = MK disparity and
  Z = WS disparity, accumulated base by base. Any number of sequences can share
  the space -- pasted, dropped, or several records in one file -- each with its
  own colour, a visibility toggle and a remove button. Drag rotates, the wheel
  zooms, a double-click resets the view. Each axis fills the box on its own,
  because the WS sum of a GC-rich genome drifts hundreds of times further than
  the other two, and the hint says so rather than hiding it.


### Changed

* **The two example figures on the home page were invented.** They drew a
  zigzag and a grid of coloured squares under captions naming *Escherichia coli*
  and *Cupriavidus necator*, which neither figure contained. Both cards now show
  the figures ZcurveHub's own home page plots, rendered from that project's
  example data: the plotter card carries the four disparity curves of *E. coli*
  with the origin and terminus marked, and the encoder card carries the
  seven-class scatter of Z-curve parameters that separates coding genes.


* **The home page now reads as ZcurveHub reads.** It opens on the ring of
  drifting dots, over graph paper, under a gradient title that slides; the panels
  are translucent and lift in as they scroll into view; the database card carries
  the rotating Z-curve and its three counters climb to their totals when the card
  is first seen.


### Fixed

* **A feature count called itself a gene count.** The stored number adds gene
  rows, CDS rows and the source row of every replicon together, so it runs about
  twice the gene count, and for an unannotated assembly it equals the replicon
  count -- 35 genes for a 3.45 Gbp genome that ships no annotation at all. The
  detail response now carries the split (genes, CDSs, sources), the page shows
  the gene and CDS counts separately, and an unannotated assembly says so
  instead of printing a small number. The list and the home page call the field
  what it is: features.


* **A genome opened from the list showed one replicon.** The list row the page
  caches holds the accession, the organism and the length, and nothing else; the
  detail view treated that as a complete record and never fetched the replicon
  table, so a first visit drew a single replicon named after the accession. Only
  a reload (which empties the cache) fetched it. A record now counts as complete
  only when it carries 
epliconTable, and the previous genome's information is
  cleared while the next one loads.


### The local Z-curve database

* **A curated list.** 23,332 genomes: one representative
  assembly per species across Bacteria (8,001), Archaea (470), Eukaryota (439)
  and Viruses (14,422), complete assemblies first, drafts accepted only when
  `N50 >= 500 kb` and at most 50 pieces (`grade` A/B).
* **Ingest.** Each GenBank flat file becomes a 2-bit
  sequence, a compact feature table and a replicon table: 23,332 genomes,
  43.4 GB, of which 42.06 GB is sequence -- exactly `length / 4`.
* **Query index.** An `index.json.gz` (0.77 MB) answers search without reading
  the sequences;
  `server/database.js` serves `/api/database`, `/api/database/search` and
  `/api/database/genome/<accession>`.
* **Drawing.** `POST /api/database/plot` bins the stored sequence without ever
  materialising it (~130 Mbase/s, 4.6 Mbp in 87 ms), and the page can also pull
  `api/database/sequence/<accession>` and `api/database/features/<accession>`.
* **Encoder layers.** One encoding is one *layer* -- a k-mer length, optionally
  with the three phases. The encoder stacks up to eight of them into a single
  matrix and names every column after its layer (`k1.x`, `k2.A.x`,
  `k3[ph].p0.AA.x`); the editor replaces the old single `k` dropdown, and the
  matrix page lists a chip per layer with its column range.
* **The page.** `#database` is a real browser: a landing page with one card per
  kingdom (eukaryotes split into fungi, animals, plants and protists by their
  NCBI lineage), search and level/type-strain filters, a paged table, a
  server-drawn preview, and "Open in plotter", which decodes the stored sequence
  in the page and hands it to the full plotter with its feature track -- islands
  and the encoder all work from there.
* **Fixed:** the sidebar used to call `showView()` from its click handler, and
  `showView()` rewrites the hash with `replaceState`. The link's own jump then
  changed nothing, so no `hashchange` fired and a view that boots from the hash
  -- the database -- stayed empty until the page was reloaded. The menu now lets
  the navigation happen and only short-circuits a click on the view already
  shown.

## [3.0.0] - Unreleased

### Added

* **A landing page.** `#home` is now where the page opens, built to the ZcurveHub
  layout with the ZcurveHub wording: the welcome line and its subtitle, five entry
  chips (database, tools, software, documentation, TUBIC), an "About the ZCURVEDB Database"
  panel, one card per tool with a figure and the original
  example-figure captions, the TUBIC lists of software and databases, and the
  copyright line. Only the paragraphs about where the work happens are new --
  everything else is the copy this page replaces.
* **The navigation survives a narrow window.** Below 1000px the sidebar used to be
  hidden outright, which left the page with no way to move between the tools; it
  now folds into a bar across the top with the same entries.

* **Deployed at `https://tubic.tju.edu.cn/zcurve/`**, replacing ZcurveHub at that
  path. `node deploy.js` assembles a static bundle (`build/deploy/`, 7.5 MiB) with
  the wasm core, the shared parser and two static `api/` answers, so the site runs
  with no process beside it -- which is what the CentOS 7 host needs, since it
  cannot run Node 18+.

* **GenBank support.** A `.gb` / `.gbk` upload is parsed for its header (accession,
  definition, organism, topology, molecule) and its `FEATURES` block, and the
  locations become 0-based half-open ranges, `complement` and `join` included.
* **A CDS that has a parent gene is folded into it**: only the gene is drawn,
  and a CDS with no gene above it is drawn on its own. The match is by locus tag,
  by gene name, or by an identical span, which is how GenBank expresses the
  relationship -- in a bacterial record the `gene` and `CDS` features of the same
  locus carry the same coordinates, so drawing both put two arrows on every gene.
  *Haloferax volcanii* now shows 3,081 features instead of 6,039.
* **A feature track** under the plot, on the same base axis: CDS, genes, tRNA,
  rRNA and the rest are drawn as arrows -- the box itself comes to a point at its
  3' end, mirrored for the minus strand -- zooming together with the curves. A
  feature only a few pixels wide is drawn as a plain bar, because at that size a
  point would be the whole box. Features that overlap are packed onto separate rows -- as many as
  the visible slice needs, up to eight, so the track grows taller as you zoom in
  and shorter as you zoom out. Anything that would need a ninth row is **hidden**
  rather than stacked, and the header says how many ("1,237 hidden"). Hovering
  names the feature and its coordinates.
* **A genome information card** replacing the old four-cell table: accession and
  description, format/topology/molecule badges, length, GC content, **GC skew**,
  **AT skew**, ambiguous characters, feature count with the most common types, and
  the base composition as a bar with a legend.
* **One example, and it is a real genome**: the Example genome button loads the
  *Haloferax volcanii* DS2 chromosome (NC_013967.1, 2,847,757 bp, 6,039 features)
  from web/examples/haloferax-volcanii.gb. The synthetic FASTA and GenBank
  examples are gone.
* The browser tab names the open tool: `ZCURVEDB 脗路 Z-curve Plotter`.
* Loading a sequence **scrolls down to the Tracks section** once the curve is
  ready, so the plot, the legend and the feature track are in view without a
  manual scroll. The jump is smooth, and instant when the system asks for
  reduced motion.
* A **Clean** button in both tools, putting the page back to the state it opens
  in: the plotter drops the sequence, every track, the results, the genome card
  and the feature track; the encoder drops the sequences, the matrix and the
  download. A response that is still in flight is discarded rather than painted
  over the cleared page.

### Fixed

* A GenBank feature that **crosses the origin** of a circular genome -- written
  `join(11600..12000,1..400)`, with or without `complement` -- used to lose its
  shape: the bounding box made it span the whole chromosome. It is now recognised
  as a wrapped range, reported with `end` greater than the length (the same
  convention the island finder uses) and drawn as two boxes, one at each end of
  the track, both on the same row.
* The `join` detection also stops `<1..>10` from collapsing to a single base.

### Added

* **The analysis core now runs in the browser.** `src/zcurve.cpp` compiles to
  `web/wasm/zcurve.wasm` (25 KiB) through `build-wasm.js`, and
  `web/backend-wasm.js` turns it into the same session the page already uses, so
  an uploaded file is parsed and computed in the tab -- the example genome loads
  in 688 ms instead of shipping 23 MB of series per curve. `?backend=http` forces
  the server path. `test/wasm.test.js` pins the two to the same answers.
* `POST /api/plot` returns the server-rendered form of a curve: one min/max pair
  and a sample per pixel column of the requested span. A 2.8 Mbase genome costs
  34 KiB there instead of 23 MB, which is what the database path will use.

### Changed

* **The page no longer talks to the network.** `web/backend.js` opens a *session*
  (`open`, `curve`, `island`, `peak`, `encode`) and `app.js` only ever sees that;
  the HTTP implementation shipped here is one of two planned, the other being a
  WebAssembly session that computes in the browser. See `docs/deployment.md`.
* **Every URL in `web/` is relative**, so the page runs under any prefix
  (`/tools/zcurve/`) without configuration, and `zcurvejs --base-path <prefix>`
  mounts the server itself under one. Anything outside the prefix answers 404.

* The five components are named **RY Disparity**, **MK Disparity**, **WS
  Disparity**, **AT Disparity** and **GC Disparity** (`COMPONENTS[].label`), and
  that is all the interface shows: the `x`, `y`, `z` shorthands are gone from the
  component picker, the legend, the hover tooltip and the About panel.
* **A new sequence opens with its three Z-curve components already drawn**:
  RY Disparity, MK Disparity and WS Disparity, the last one **primed**. Loading
  another sequence rebuilds that set, so the page always starts from the same
  three curves. The **Example genome** button goes one step further and runs
  *Find islands* on the **WS** track by itself; RY and MK stay as plain curves.
* The island finder starts at the width a genome needs: window 20000 and PCC
  threshold 0.96 (it was 10000 / 0.95, tuned for a few-kilobase toy sequence).
* The plot has proper axes. The value axis gets a rotated **component value**
  title, round tick values, tick marks and a line at zero whenever the range
  crosses it; the base axis gets round positions (`0`, `2 kb`, `4 kb`...),
  tick marks and a **base position (bp)** title. Labels on one axis share their
  unit and their number of decimals, and a tick is never printed as `-0`.
* `/api/open` returns `format`, `accession`, `description`, `organism`,
  `topology`, `molecule`, `gcSkew`, `atSkew` and `features`.

## [0.5.0] - Unreleased

### Changed

* **`findIsland()` always treats the series as a ring**, whatever the topology of
  the sequence. The scan used to stop one window short of the end, so a stretch
  that crossed position 0 was missed or cut in two. It now walks the whole ring,
  starting at a window that is below the threshold so that the choice of origin
  cannot split an island, and an island that runs past the end is reported with
  `end` greater than the length (it continues from position 0). The endpoint
  detrend already closes the loop -- the first and the last detrended value are
  equal -- so the ring has no step at the origin.
* The islands come back sorted by `start`, which the ring walk makes necessary.

## [0.4.0] - Unreleased

### Added

* The plotter draws **several tracks in one plot**: the curves share the base
  axis and one Y scale, and a legend names them. Each track chooses its own
  component and `prime`, and carries its own island finder with its own results
  table.
* The island `window` slider is **logarithmic** over 10 to 100000, and has a
  **number box** beside it; a typed value is validated (whole number, inside the
  range) before it is accepted, and the finder also refuses a window longer than
  the sequence.
* `sigma` is bounded to **1.0-3.0** in both the slider and the box.
* A **flip Y** switch **per track**. It is not only a view: the finder runs on
  the negated curve, so a flipped track's islands are the **falling** stretches
  of the original curve. The curve is drawn inverted in the shared scale, so the
  bands and markers match the picture.
* The island `window` now starts at **10000** (and the server's default too).
* `web/slider.js`, the log mapping and the validation, shared by the page and
  `test/slider.test.js` (12 tests).
* Dragging on any track zooms every track, because they share the same axis.

## [0.3.0] - Unreleased

### Added

* The local server is branded **ZCURVEDB** throughout, and the sidebar is
  organised the way the database will need it: **Z-curve Plotter**, **Z-curve
  Encoder** and **Z-curve Database**.
* `Z-curve Encoder`: a set of sequences becomes a parameter matrix, one row per
  sequence and one column per parameter, with a `Standard scaler`
  (`(x - mean) / std`) and a `MinMax scaler` (`(x - min) / (max - min)`) applied
  per column across the sequences. The matrix and its column names are exported
  as CSV.
* `POST /api/encode`, returning `{ names, values, scaling, rows, columns,
  sequences }`.
* `POST /api/open` now keeps **every** FASTA record, and the single-sequence
  endpoints take an optional `index`.
* `GET /api/database`, reporting that the connection to tubic.tju.edu.cn is
  reserved, with the endpoint and the categories it will serve.
* The page uses the ZcurveHub logo and keeps its visual language.
* `test/encode.test.js`, and the server tests now cover multiple records, the
  encoder and the database placeholder.

### Changed

* The parameter panel moved from the plotter to the encoder, which is now the
  only place that produces parameters.

## [0.2.0] - Unreleased

### Added

* `npx zcurvejs`, a local server for Z-curve analysis. It serves one page that
  plots any component, finds islands, and shows the parameters, and it exposes
  the same analysis core as a JSON API. There are still no
  dependencies: `node:http` and a hand written canvas plot.
* `POST /api/open`, `/api/zcurve`, `/api/island`, `/api/param` and
  `GET /api/health`, with the series returned as raw `float64` rather than JSON.
* The server keeps the last eight sequences in memory for half an hour, so
  changing a parameter does not mean uploading the genome again.
* `test/server.test.js`, 25 tests over every endpoint, the error paths and the
  static page.
* The page follows the ZcurveHub layout: dark sidebar, white card, dashed
  dividers, gradient buttons and a cyan accent.

## [0.1.0] - Unreleased

The JavaScript port of `zcurvepy` 3.0.0. The C++ core is unchanged; the CPython
binding was replaced by a Node-API one, the Python package by a plain CommonJS
module, and the custom `build.py` by a `build.js` that does the same job.

### Added

* `zcurvejs`, an npm package with no dependencies.
* `zcurve(sequence, component, prime = false)`, the cumulative component series
  as a `Float64Array`. Strings, `Buffer`s, `Uint8Array`s and `ArrayBuffer`s are
  all accepted, and the result is allocated by the addon, so nothing is copied.
* `findIsland(values, { window, sigma, minR })`, the island detection of the
  *Zisland* finder, returning `{ filtered, islands }` where each island is
  `{ start, end, slope }`.
* `zParam(sequence, { k, phase })`, the Z-curve parameters: `[x, y, z] / L`, or
  `[x, y, z] / (L / 3)` per codon phase, and with a k-mer length `k` in `[1, 8]`
  the `3 * 4**(k-1)` contextual versions.
* `COMPONENTS`, `BASES`, `componentCount` and `version`.
* `index.d.ts`, so the whole surface is typed.
* A `node:test` suite of 225 tests with its own independent oracle, plus two
  examples and a benchmark.
* `build.js`, which finds the Node headers and `node.lib`, prefers g++ and falls
  back to MSVC, and links the C++ runtime statically on Windows.

### Changed

* The public names follow JavaScript convention: `find_island` became
  `findIsland` and `z_param` became `zParam`.
* The multi-parameter functions take an options object instead of positional
  arguments -- `findIsland(values, { window: 100 })` -- so a wrong argument
  cannot silently land in the wrong slot.
* Tuples became objects: islands are `{ start, end, slope }`.
* `z_phase_param` is folded into `zParam` as `{ phase: true }`, mirroring the
  `prime` switch on `zcurve`.
* Versions restart at 0.1.0 for the new package name.
