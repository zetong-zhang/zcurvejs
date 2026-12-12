'use strict';

// The database view, laid out like the ZcurveHub database:
//
//   #database                     the landing page: header, summary statistics,
//                                 one card per kingdom
//   #database/<kingdom>           the genome list of that kingdom
//   #database/<kingdom>/<acc>     one genome: an info table and its curve
//
// Everything is drawn from the local index through server/database.js.

(function () {
  const PAGE_SIZE = 20;
  const PAGE_SIZES = [20, 50, 100];
  // `group` is the card a genome belongs to. NCBI splits the eukaryotes into
  // several lineage groups, while the database presents them as one section.
  const EUKARYOTE_GROUPS = new Set(['animals', 'plants', 'fungi']);
  const EUKARYOTA = {
    id: 'eukaryota',
    label: 'Eukaryota'
  };
  const CELLULAR_GROUPS = [
    { id: 'bacteria', label: 'Bacteria' },
    { id: 'archaea', label: 'Archaea' },
    EUKARYOTA
  ];
  const VIRUS_GROUPS = [
    { id: 'viruses', label: 'Viruses' }
  ];
  const COMPLETE_GROUPS = CELLULAR_GROUPS.concat(VIRUS_GROUPS);
  const ELEMENT_GROUPS = [
    { id: 'plasmids', label: 'Plasmids' },
    { id: 'mitochondria', label: 'Mitochondria' },
    { id: 'chloroplasts', label: 'Chloroplasts' }
  ];
  const GROUPS = COMPLETE_GROUPS.concat(ELEMENT_GROUPS);

  function canonicalGroup(group) {
    const value = String(group || '');
    return EUKARYOTE_GROUPS.has(value) ? EUKARYOTA.id : value;
  }

  function groupLabel(group) {
    const id = canonicalGroup(group);
    const metadata = GROUPS.find((entry) => entry.id === id);
    return metadata ? metadata.label : id;
  }

  function setGroupParam(params, group) {
    const value = canonicalGroup(group);
    if (!value) return;
    if (value === EUKARYOTA.id) params.set('kingdom', EUKARYOTA.id);
    else params.set('group', value);
  }
  const FALLBACK_COMPONENTS = [
    { name: 'RY', label: 'RY Disparity' },
    { name: 'MK', label: 'MK Disparity' },
    { name: 'WS', label: 'WS Disparity' },
    { name: 'AT', label: 'AT Disparity' },
    { name: 'GC', label: 'GC Disparity' }
  ];
  const PLOTTER_LIMIT = 100e6;
  const DORIC_RECORD_BASE = 'https://tubic.tju.edu.cn/doric/genome/';
  const NCBI_NUCCORE_BASE = 'https://www.ncbi.nlm.nih.gov/nuccore/';
  const ISLAND_PAGE_SIZES = [5, 10];

  const components = typeof COMPONENTS !== 'undefined' ? COMPONENTS : FALLBACK_COMPONENTS;

  const state = {
    replicon: null,
    islandSet: null,
    cpgIslandSet: null,
    gcIslandFilter: {
      kind: '',
      minGc: null,
      maxGc: null
    },
    islandRequest: 0,
    shapeSet: null,
    shapeChecked: false,
    rotation: null,
    rotations: Object.create(null),
    markerVisible: { origin: true, turns: true },
    islandKindVisible: {
      'AT-rich': true,
      'GC-rich': true,
      'CpG-rich': true
    },
    booted: false,
    landing: {
      query: '',
      group: '',
      level: '',
      typeStrain: false,
      vShape: '',
      sort: 'species',
      dir: 'asc',
      minLength: 0,
      maxLength: 0,
      page: 1,
      total: 0,
      request: 0,
      timer: 0
    },
    ready: false,
    status: null,
    kingdom: '',
    accession: '',
    islandPage: 1,
    cpgIslandPage: 1,
    islandPageSize: 10,
    page: 1,
    pageSize: PAGE_SIZE,
    total: 0,
    request: 0,
    records: new Map(),
    query: '',
    level: '',
    typeStrain: false,
    vShape: '',
    sort: 'species',
    dir: 'asc',
    component: 0,
    timer: 0
  };

  const $ = (id) => document.getElementById(id);
  const numberFormat = new Intl.NumberFormat('en-US');
  const enhancedSelects = new WeakSet();
  const selectMenu = document.createElement('div');
  let openSelect = null;

  selectMenu.className = 'db-select-menu';
  selectMenu.hidden = true;
  selectMenu.setAttribute('role', 'listbox');

  function closeSelectMenu(restoreFocus = false) {
    if (!openSelect) return;
    const current = openSelect;
    openSelect = null;
    current.trigger.setAttribute('aria-expanded', 'false');
    selectMenu.hidden = true;
    selectMenu.replaceChildren();
    if (restoreFocus) current.trigger.focus();
  }

  function refreshSelectTrigger(select) {
    const custom = select._dbCustomSelect;
    if (!custom) return;
    const option = select.options[select.selectedIndex];
    const text = option ? option.textContent.trim() : 'Select';
    custom.value.textContent = text;
    custom.trigger.title = text;
    custom.trigger.disabled = select.disabled;
    const staticValue = select.disabled && select.options.length === 1;
    custom.trigger.dataset.static = String(staticValue);
    if (staticValue) {
      custom.trigger.removeAttribute('aria-haspopup');
      custom.trigger.setAttribute('aria-expanded', 'false');
    } else {
      custom.trigger.setAttribute('aria-haspopup', 'listbox');
    }
    const label = select.getAttribute('aria-label');
    if (label) custom.trigger.setAttribute('aria-label', label);
  }

  function selectOption(select, option) {
    if (option.disabled) return;
    select.value = option.value;
    refreshSelectTrigger(select);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    closeSelectMenu(true);
  }

  function moveMenuFocus(direction) {
    const options = [...selectMenu.querySelectorAll('.db-select-option:not(:disabled)')];
    if (!options.length) return;
    const current = options.indexOf(document.activeElement);
    const next = current < 0
      ? (direction > 0 ? 0 : options.length - 1)
      : (current + direction + options.length) % options.length;
    options[next].focus();
  }

  function positionSelectMenu(trigger) {
    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const edge = 10;
    const menuWidth = Math.min(
      Math.max(rect.width, 180),
      Math.max(180, window.innerWidth - edge * 2)
    );
    selectMenu.style.width = menuWidth + 'px';
    selectMenu.style.left = Math.max(
      edge,
      Math.min(rect.left, window.innerWidth - menuWidth - edge)
    ) + 'px';

    selectMenu.style.top = '0px';
    const menuHeight = selectMenu.offsetHeight;
    const below = window.innerHeight - rect.bottom - gap;
    const above = rect.top - gap;
    const top = below >= menuHeight || below >= above
      ? Math.min(window.innerHeight - menuHeight - edge, rect.bottom + gap)
      : Math.max(edge, rect.top - menuHeight - gap);
    selectMenu.style.top = Math.max(edge, top) + 'px';
  }

  function openSelectMenu(select, trigger) {
    if (select.disabled) return;
    if (openSelect && openSelect.select === select) {
      closeSelectMenu(true);
      return;
    }
    closeSelectMenu();
    selectMenu.replaceChildren();

    for (const option of select.options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'db-select-option';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      item.disabled = option.disabled;
      item.title = option.textContent.trim();
      item.textContent = option.textContent.trim();
      item.addEventListener('click', () => selectOption(select, option));
      item.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          moveMenuFocus(event.key === 'ArrowDown' ? 1 : -1);
        } else if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          const options = [...selectMenu.querySelectorAll('.db-select-option:not(:disabled)')];
          options[event.key === 'Home' ? 0 : options.length - 1]?.focus();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          closeSelectMenu(true);
        } else if (event.key === 'Tab') {
          closeSelectMenu();
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectOption(select, option);
        }
      });
      selectMenu.append(item);
    }

    openSelect = { select, trigger };
    trigger.setAttribute('aria-expanded', 'true');
    selectMenu.hidden = false;
    positionSelectMenu(trigger);
    const selected = selectMenu.querySelector('[aria-selected="true"]:not(:disabled)');
    (selected || selectMenu.querySelector('.db-select-option:not(:disabled)'))?.focus({
      preventScroll: true
    });
  }

  function enhanceSelect(select) {
    if (enhancedSelects.has(select) || !select.parentNode) return;
    enhancedSelects.add(select);

    const wrapper = document.createElement('span');
    wrapper.className = 'db-custom-select';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'db-select-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    const value = document.createElement('span');
    value.className = 'db-select-value';
    trigger.append(value);

    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.parentNode.insertBefore(wrapper, select);
    wrapper.append(select, trigger);
    select._dbCustomSelect = { trigger, value };

    const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (nativeValue) {
      Object.defineProperty(select, 'value', {
        configurable: true,
        get() {
          return nativeValue.get.call(this);
        },
        set(next) {
          nativeValue.set.call(this, next);
          refreshSelectTrigger(this);
        }
      });
    }

    trigger.addEventListener('click', () => openSelectMenu(select, trigger));
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        openSelectMenu(select, trigger);
      }
    });
    select.addEventListener('change', () => refreshSelectTrigger(select));
    new MutationObserver(() => refreshSelectTrigger(select)).observe(select, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'aria-label']
    });
    refreshSelectTrigger(select);
  }

  function enhanceDatabaseSelects(root = document) {
    if (root.matches?.('select')) enhanceSelect(root);
    for (const select of root.querySelectorAll?.('select') || []) enhanceSelect(select);
  }

  selectMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSelectMenu(true);
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (!openSelect) return;
    if (
      !selectMenu.contains(event.target) &&
      !openSelect.trigger.contains(event.target)
    ) {
      closeSelectMenu();
    }
  });
  window.addEventListener('resize', () => closeSelectMenu());
  window.addEventListener('scroll', (event) => {
    if (selectMenu.contains(event.target)) return;
    closeSelectMenu();
  }, true);
  document.body.append(selectMenu);
  enhanceDatabaseSelects($('view-database'));
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) enhanceDatabaseSelects(node);
      }
    }
  }).observe($('view-database'), { childList: true, subtree: true });

  function formatSize(bp) {
    if (!bp) return '—';
    if (bp >= 1e9) return (bp / 1e9).toFixed(2) + ' Gb';
    if (bp >= 1e6) return (bp / 1e6).toFixed(1) + ' Mb';
    if (bp >= 1e3) return (bp / 1e3).toFixed(0) + ' kb';
    return bp + ' bp';
  }

  function formatLineage(value) {
    if (Array.isArray(value)) {
      return value
        .map((item) => item && typeof item === 'object' ? item.name : item)
        .filter(Boolean)
        .join(' > ');
    }
    return typeof value === 'string' ? value.trim() : '';
  }

  function yesNoBadge(value) {
    const yes = Boolean(value);
    return '<span class="db-badge ' + (yes ? 'is-yes' : 'is-no') + '">' +
      (yes ? 'Yes' : 'No') + '</span>';
  }

  function escape(text) {
    return String(text).replace(/[&<>"]/g, (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])
    );
  }

  function csvCell(value) {
    const text = String(value ?? '');
    return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function plotActionGroups() {
    return Array.from(document.querySelectorAll('.db-preview-actions[data-plot-actions]'));
  }

  function buildPlotActionGroups() {
    const template = $('database-plot-actions-template');
    if (!template) return;
    for (const target of document.querySelectorAll('[data-plot-actions]')) {
      if (target.children.length) continue;
      const fragment = template.content.cloneNode(true);
      const figure = Number(target.dataset.plotActions);
      for (const button of fragment.querySelectorAll('[data-db-action]')) {
        button.dataset.figure = String(figure);
      }
      const select = fragment.querySelector('.database-rotate-target');
      if (select) select.setAttribute('aria-label', 'Plot ' + (figure + 1) + ' rotation target');
      const custom = fragment.querySelector('.database-rotate-position');
      if (custom) custom.setAttribute('aria-label', 'Plot ' + (figure + 1) + ' custom rotation base');
      target.append(fragment);
    }
  }

  function syncRepliconSelects(value) {
    for (const select of document.querySelectorAll('.database-replicon')) {
      select.value = String(value);
    }
  }

  function syncRotationControl(selector, value) {
    for (const control of document.querySelectorAll(selector)) {
      control.value = value;
    }
  }

  // ------------------------------------------------------------------ boot

  async function boot() {
    if (state.booted) return;
    state.booted = true;
    buildPlotActionGroups();

    $('db-list-back').addEventListener('click', () => (location.hash = '#database'));
    $('db-detail-back').addEventListener('click', () => {
      location.hash = '#database/' + state.kingdom;
    });
    $('database-query').addEventListener('input', () => {
      state.query = $('database-query').value.trim();
      state.page = 1;
      window.clearTimeout(state.timer);
      state.timer = window.setTimeout(search, 250);
    });
    $('database-level').addEventListener('change', () => {
      state.level = $('database-level').value;
      state.page = 1;
      search();
    });
    $('database-type').addEventListener('change', () => {
      state.typeStrain = $('database-type').checked;
      state.page = 1;
      search();
    });
    for (const input of document.querySelectorAll('input[name="database-vshape"]')) {
      input.addEventListener('change', () => {
        if (!input.checked) return;
        state.vShape = input.value;
        state.page = 1;
        search();
      });
    }
    bindPager('database-pager', {
      page: () => state.page,
      total: () => state.total,
      setPage: (page) => {
        state.page = page;
        search();
      }
    });
    bindPager('db-islands-pager', {
      page: () => state.islandPage,
      total: () => filteredIslands(state.islandSet, 'gc').length,
      setPage: (page) => {
        state.islandPage = page;
        if (state.islandSet) renderIslands(state.islandSet);
      },
      pageSize: () => state.islandPageSize,
      setPageSize: (size) => {
        state.islandPageSize = Math.min(10, size);
        state.islandPage = 1;
        state.cpgIslandPage = 1;
        if (state.islandSet) renderIslands(state.islandSet);
        if (state.cpgIslandSet) renderIslands(state.cpgIslandSet, 'cpg');
      }
    });
    $('db-islands-kind-filter').addEventListener('change', applyGcIslandFilter);
    $('db-islands-gc-min').addEventListener('input', applyGcIslandFilter);
    $('db-islands-gc-max').addEventListener('input', applyGcIslandFilter);
    $('db-islands-filter-reset').addEventListener('click', () => {
      resetGcIslandFilter();
      state.islandPage = 1;
      if (state.islandSet) renderIslands(state.islandSet);
    });
    for (const toggle of document.querySelectorAll('.db-islands-toggle')) {
      toggle.addEventListener('click', () => {
        const panel = $(toggle.dataset.islandPanel);
        const expanded = toggle.getAttribute('aria-expanded') !== 'true';
        setIslandPanelExpanded(panel, expanded);
      });
    }
    bindPager('db-cpg-islands-pager', {
      page: () => state.cpgIslandPage,
      total: () => (state.cpgIslandSet?.islands || []).length,
      setPage: (page) => {
        state.cpgIslandPage = page;
        if (state.cpgIslandSet) renderIslands(state.cpgIslandSet, 'cpg');
      },
      pageSize: () => state.islandPageSize,
      setPageSize: (size) => {
        state.islandPageSize = Math.min(10, size);
        state.islandPage = 1;
        state.cpgIslandPage = 1;
        if (state.islandSet) renderIslands(state.islandSet);
        if (state.cpgIslandSet) renderIslands(state.cpgIslandSet, 'cpg');
      }
    });

    function wirePlotActionGroups() {
      for (const group of plotActionGroups()) {
        const figure = Number(group.dataset.plotActions);
        group.querySelector('.database-replicon').addEventListener('change', (event) => {
          const accession = state.accession;
          const record = accession ? state.records.get(accession) : null;
          if (!record) return;
          syncRepliconSelects(event.target.value);
          selectReplicon(record, event.target.value);
          renderVTurnPoints();
          updateVTypeMarks();
          drawAll(accession);
          loadIslands(record);
        });
        group.querySelector('.database-rotate-target').addEventListener('change', (event) => {
          syncRotationControl('.database-rotate-target', event.target.value);
          updateDatabaseRotation();
        });
        group.querySelector('.database-rotate-position').addEventListener('input', (event) => {
          syncRotationControl('.database-rotate-position', event.target.value);
          updateDatabaseRotation();
        });
        group.querySelector('.database-rotate').addEventListener('click', () => rotateDatabase());
        group.querySelector('[data-db-action="save"]').addEventListener('click', () =>
          saveDatabasePlot(figure)
        );
        group.querySelector('[data-db-action="reset-zoom"]').addEventListener('click', () =>
          resetDatabasePlotZoom(figure)
        );
        group.querySelector('[data-db-action="fasta"]').addEventListener('click', downloadDatabaseFasta);
        group.querySelector('[data-db-action="gff3"]').addEventListener('click', downloadDatabaseGff3);
        group.querySelector('[data-db-action="open"]').addEventListener('click', openInPlotter);
      }
    }

    wirePlotActionGroups();

    // The wheel and the drag leave the two figures somewhere in the middle of a
    // molecule; this puts both back on the whole of it.
    // the filters the list is showing, as a query string
    function currentQuery() {
      const params = new URLSearchParams();
      const landing = state.landing;
      if (landing.query) params.set('q', landing.query);
      setGroupParam(params, state.kingdom);
      if (landing.level) params.set('level', landing.level);
      if (landing.typeStrain) params.set('typeStrain', 'true');
      if (landing.vShape) params.set('vShape', landing.vShape);
      return params.toString() ? '?' + params.toString() : '';
    }

    function saveDatabasePlot(index) {
      const accession = state.accession || 'figure';
      const figure = figures[index];
      if (!figure) return;
      const legend = document.querySelector(
        '.db-legend[data-figure="' + figure.index + '"]'
      );
      const legendHeight = legend
        ? Math.ceil(legend.getBoundingClientRect().height) + 16
        : 0;
      const redraw = () =>
        drawFigure(figure, accession);
      window.ZCurveExports.png(
        [document.getElementById(figure.canvas)],
        'zcurvedb-' + accession + '-plot-' + (index + 1) + '.png',
        {
          render: redraw,
          restore: redraw,
          overlay: (context, area) => drawDatabasePlotOverlay(context, area, figure),
          extraHeight: legendHeight,
          drawExtra: (context, area) =>
            drawDatabaseLegend(context, area, legend)
        }
      ).catch((error) => {
        $('database-hint').textContent = 'Could not save figure: ' + error.message;
      });
    }

    function downloadDatabaseFasta() {
      if (!state.accession) return;
      const link = document.createElement('a');
      const params = new URLSearchParams({ format: 'fasta' });
      const rotations = rememberedRotationOffsets();
      if (Object.keys(rotations).length) {
        params.set('rotations', JSON.stringify(rotations));
      }
      link.href =
        'api/database/sequence/' + encodeURIComponent(state.accession) + '?' + params.toString();
      link.download = state.accession + '.fasta';
      link.click();
    }

    function downloadDatabaseGff3() {
      if (!state.accession) return;
      const link = document.createElement('a');
      const params = new URLSearchParams({ format: 'gff3' });
      const rotations = rememberedRotationOffsets();
      if (Object.keys(rotations).length) {
        params.set('rotations', JSON.stringify(rotations));
      }
      link.href =
        'api/database/features/' + encodeURIComponent(state.accession) + '?' + params.toString();
      link.download = state.accession + '.gff3';
      link.click();
    }

    function resetDatabasePlotZoom(index) {
      if (!state.accession) return;
      const figure = figures[index];
      if (!figure) return;
      const bounds = repliconBounds();
      figure.view.start = bounds.start;
      figure.view.end = bounds.end;
      drawFigure(figure, state.accession);
      updateOriginMarks();
      updateVTypeMarks();
    }

    function downloadIslandCsv(data, label) {
      if (!data) return;
      const profile = label === 'cpg-profile' ? 'cpg' : 'gc';
      const islands = filteredIslands(data, profile);
      const host = data.replicon || state.replicon?.name || data.accession || '';
      const columns = ['host_sequence', 'kind'];
      if (profile === 'gc') columns.push('gc_content_percent');
      columns.push('start', 'end', 'length', 'slope');
      const rows = [columns.join(',')];
      for (const island of islands) {
        const values = [csvCell(host), csvCell(island.kind || '')];
        if (profile === 'gc') values.push(gcContentText(island));
        values.push(
          displayedIslandStart(island),
          displayedIslandEnd(island),
          island.length,
          island.slope
        );
        rows.push(values.join(','));
      }
      window.ZCurveExports.text(
        'zcurvedb-' + label + '-islands-' + (state.accession || 'genome') + '.csv',
        rows.join('\n')
      );
    }

    $('db-islands-csv').addEventListener('click', () =>
      downloadIslandCsv(state.islandSet, 'gc-profile')
    );
    $('db-cpg-islands-csv').addEventListener('click', () =>
      downloadIslandCsv(state.cpgIslandSet, 'cpg-profile')
    );

    $('db-list-csv').addEventListener('click', () => {
      const link = document.createElement('a');
      const query = currentQuery();
      link.href =
        'api/database/search' + (query ? query + '&' : '?') + 'format=csv';
      link.download = 'zcurvedb-list.csv';
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
    });

    wireChart(0);
    wireChart(1);
    wireChart(2);
    watchChartResize();
    wireLegends();

    // the landing page searches across every group at once
    $('db-landing-group').innerHTML += GROUPS.map(
      (group) => '<option value="' + group.id + '">' + group.label + '</option>'
    ).join('');
    $('db-landing-query').addEventListener('input', () => {
      state.landing.query = $('db-landing-query').value.trim();
      state.landing.page = 1;
      window.clearTimeout(state.landing.timer);
      state.landing.timer = window.setTimeout(searchLanding, 250);
    });
    $('db-landing-group').addEventListener('change', () => {
      state.landing.group = $('db-landing-group').value;
      state.landing.page = 1;
      searchLanding();
    });
    $('db-landing-level').addEventListener('change', () => {
      state.landing.level = $('db-landing-level').value;
      state.landing.page = 1;
      searchLanding();
    });
    $('db-landing-type').addEventListener('change', () => {
      state.landing.typeStrain = $('db-landing-type').checked;
      state.landing.page = 1;
      searchLanding();
    });
    for (const input of document.querySelectorAll('input[name="db-landing-vshape"]')) {
      input.addEventListener('change', () => {
        if (!input.checked) return;
        state.landing.vShape = input.value;
        state.landing.page = 1;
        searchLanding();
      });
    }
    $('db-landing-min').addEventListener('change', () => {
      state.landing.minLength = Math.max(0, Math.round((Number($('db-landing-min').value) || 0) * 1e6));
      state.landing.page = 1;
      searchLanding();
    });
    $('db-landing-max').addEventListener('change', () => {
      state.landing.maxLength = Math.max(0, Math.round((Number($('db-landing-max').value) || 0) * 1e6));
      state.landing.page = 1;
      searchLanding();
    });

    // a header sorts by its column; a second click turns the order round
    for (const table of document.querySelectorAll('#db-landing-results thead, #db-list thead')) {
      table.addEventListener('click', (event) => {
        const header = event.target.closest('[data-sort]');
        if (!header) return;
        const sort = header.dataset.sort;
        const landing = Boolean(header.closest('#db-landing-results'));
        const current = landing ? state.landing : state;
        if (current.sort === sort) current.dir = current.dir === 'asc' ? 'desc' : 'asc';
        else {
          current.sort = sort;
          current.dir = sort === 'species' || sort === 'accession' ? 'asc' : 'desc';
        }
        current.page = 1;
        if (landing) searchLanding();
        else search();
      });
    }
    bindPager('db-landing-pager', {
      page: () => state.landing.page,
      total: () => state.landing.total,
      setPage: (page) => {
        state.landing.page = page;
        searchLanding();
      }
    });

    try {
      const response = await fetch('api/database');
      const status = await response.json();
      state.status = status;
      if (!status.configured) {
        $('db-landing').innerHTML =
          '<div class="notice"><strong>Not available.</strong> ' +
          escape(status.note || 'This build has no database index.') +
          '</div>';
        return;
      }
      state.ready = true;
      renderLanding(status);
      route();
    } catch (error) {
      if (window.console && console.error) console.error('database boot failed', error);
      $('db-landing').innerHTML =
        '<div class="notice"><strong>Not available.</strong> ' +
        escape(String((error && error.message) || error)) +
        '</div>';
    }
  }

  // --------------------------------------------------------------- landing

  function renderLanding(status) {
    $('db-stat-genomes').textContent = numberFormat.format(status.genomes);
    $('db-stat-bases').textContent = formatSize(status.totalLength);
    $('db-stat-features').textContent = numberFormat.format(status.features);
    $('db-stat-type-strains').textContent = numberFormat.format(status.typeStrains || 0);
    $('db-stat-complete').textContent = numberFormat.format(status.completeRecords || 0);
    $('db-stat-annotated').textContent = numberFormat.format(status.annotatedRecords || 0);
    $('db-stat-complete-note').textContent = status.genomes
      ? ((100 * (status.completeRecords || 0)) / status.genomes).toFixed(1) + '% of all entries'
      : 'Share of all entries';
    $('db-stat-annotated-note').textContent = status.genomes
      ? ((100 * (status.annotatedRecords || 0)) / status.genomes).toFixed(1) + '% of all entries'
      : 'Entries with stored features';

    const doric = status.doric || {};
    const orifinderarch = status.orifinderarch || {};
    const genbankOrigins = status.genbankOrigins || {};
    const curatedOrigins = doric.configured ? Number(doric.origins) || 0 : 0;
    const predictedOrigins = orifinderarch.configured
      ? Number(orifinderarch.candidates) || 0
      : 0;
    const annotatedOrigins = genbankOrigins.configured
      ? Number(genbankOrigins.origins) || 0
      : 0;
    const originRecords = curatedOrigins + predictedOrigins + annotatedOrigins;
    $('db-stat-origins').textContent = originRecords
      ? numberFormat.format(originRecords)
      : '—';
    const originSources = [];
    if (curatedOrigins) {
      originSources.push(numberFormat.format(curatedOrigins) + ' curated');
    }
    if (predictedOrigins) {
      originSources.push(numberFormat.format(predictedOrigins) + ' predicted');
    }
    if (annotatedOrigins) {
      originSources.push(numberFormat.format(annotatedOrigins) + ' annotated');
    }
    $('db-stat-origins-note').textContent = originSources.length
      ? originSources.join(' · ')
      : 'No origin candidates in this snapshot';

    const shapes = status.vShape || {};
    const assessed = Number(shapes.assessed) || 0;
    const vShaped = Number(shapes.yes) || 0;
    $('db-stat-vshape').textContent = assessed ? numberFormat.format(vShaped) : '—';
    $('db-stat-vshape-share').textContent = assessed
      ? ((100 * vShaped) / assessed).toFixed(1) + '% of ' +
        numberFormat.format(assessed) + ' assessed prokaryotic entries'
      : 'No V-shape results in this snapshot';

    const snapshot = $('db-snapshot');
    if (snapshot && status.built) {
      snapshot.textContent = String(status.built).slice(0, 10);
    }
    $('db-updated').textContent = status.built
      ? 'Last updated: ' + status.built.slice(0, 10)
      : 'Last updated: —';

    const counts = Object.assign({}, status.byGroup || {}, status.byKingdom || {});
    const card = (group) =>
      '<button class="db-card ' + group.id + '" data-group="' + group.id + '">' +
      '<strong>' + group.label + '</strong>' +
      '<em>' + numberFormat.format(counts[group.id] || 0) + ' entries</em>' +
      '</button>';

    $('db-cards').innerHTML = CELLULAR_GROUPS.map(card).join('');
    $('db-other-cards').innerHTML = VIRUS_GROUPS.concat(ELEMENT_GROUPS).map(card).join('');
    for (const element of document.querySelectorAll('.db-card')) {
      element.addEventListener('click', () => {
        location.hash = '#database/' + element.dataset.group;
      });
    }
  }

  // ------------------------------------------------------------------ list

  function route() {
    const raw = (location.hash || '').replace(/^#/, '');
    const queryAt = raw.indexOf('?');
    const path = queryAt < 0 ? raw : raw.slice(0, queryAt);
    const searchText = queryAt < 0 ? '' : raw.slice(queryAt + 1);
    const parts = path.split('/').filter(Boolean);

    if (parts[0] !== 'database') return;

    if (parts.length === 1) {
      state.kingdom = '';
      state.accession = '';
      applyLandingQuery(searchText);
      show('landing');
      // keep whatever the landing page was searching for
      if (state.ready) searchLanding();
      return;
    }

    const requestedKingdom = parts[1];
    const kingdom = canonicalGroup(requestedKingdom);
    if (kingdom !== requestedKingdom) {
      location.hash =
        '#database/' + kingdom +
        (parts.length > 2 ? '/' + parts.slice(2).join('/') : '');
      return;
    }
    const metadata = GROUPS.find((entry) => entry.id === kingdom);
    if (!metadata) {
      location.hash = '#database';
      return;
    }

    if (parts.length === 2) {
      if (state.kingdom !== kingdom) {
        state.kingdom = kingdom;
        state.page = 1;
        state.query = '';
        state.level = '';
        state.typeStrain = false;
        state.vShape = '';
        state.sort = 'species';
        state.dir = 'asc';
        $('database-query').value = '';
        $('database-level').value = '';
        $('database-type').checked = false;
        const anyVShape = document.querySelector(
          'input[name="database-vshape"][value=""]'
        );
        if (anyVShape) anyVShape.checked = true;
      }
      state.accession = '';
      show('list');
      $('db-list-title').textContent = metadata.label + ' — records';
      search();
      return;
    }

    state.kingdom = kingdom;
    state.accession = decodeURIComponent(parts[2]);
    show('detail');
    showDetail(state.accession);
  }

  function show(which) {
    $('db-landing').hidden = which !== 'landing';
    $('db-list').hidden = which !== 'list';
    $('db-detail').hidden = which !== 'detail';
  }

  async function search() {
    if (!state.ready) return;
    const request = ++state.request;
    const params = new URLSearchParams({
      page: String(state.page),
      pageSize: String(state.pageSize)
    });
    setGroupParam(params, state.kingdom);
    if (state.query) params.set('q', state.query);
    if (state.level) params.set('level', state.level);
    if (state.typeStrain) params.set('typeStrain', '1');
    if (state.vShape) params.set('vShape', state.vShape);
    if (state.sort !== 'species' || state.dir !== 'asc') {
      params.set('sort', state.sort);
      params.set('dir', state.dir);
    }

    $('database-count').textContent = 'searching…';
    try {
      const response = await fetch('api/database/search?' + params.toString());
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Search failed');
      if (request !== state.request) return;
      renderList(result);
    } catch (error) {
      if (request !== state.request) return;
      $('database-count').textContent = 'Search failed: ' + error.message;
    }
  }

  function renderList(result) {
    state.total = result.total;
    state.records = new Map(result.items.map((item) => [item.accession, item]));
    markSort();
    $('database-count').textContent = numberFormat.format(result.total) + ' records';

    const rows = result.items
      .map(
        (item) =>
          '<tr data-accession="' + item.accession + '">' +
          '<td title="' + escape(item.organism) + '">' + escape(item.organism) + '</td>' +
          '<td>' + formatLevel(item.level) + '</td>' +
          '<td class="num" title="Stored sequence units">' + formatSequences(item) + '</td>' +
          '<td class="num">' + formatSize(item.length) + '</td>' +
          '<td class="num">' + (item.gc ? item.gc.toFixed(1) + '%' : '—') + '</td>' +
          '<td>' + formatVShape(item) + '</td>' +
          '<td class="num"' + (isAnnotated(item) ? '' : ' title="No annotation in the deposited record"') +
            '>' + formatFeatures(item) + '</td>' +
          '<td>' + formatTypeStrain(item) + '</td>' +
          '<td>' + formatRelease(item) + '</td>' +
          '<td class="mono" title="' + escape(item.accession) + '">' +
            escape(item.accession) + '</td>' +
          '</tr>'
      )
      .join('');

    $('database-rows').innerHTML =
      rows || '<tr><td colspan="10">No genome matches that query.</td></tr>';

    for (const row of $('database-rows').querySelectorAll('tr[data-accession]')) {
      row.addEventListener('click', () => {
        location.hash = '#database/' + state.kingdom + '/' + row.dataset.accession;
      });
    }

    state.total = result.total;
    renderPager('database-pager', {
      page: result.page,
      total: result.total,
      unit: 'records'
    });
  }

  // The numbers, with a gap where the run skips: 1 2 3 … 12 … 40 41 rather than
  // a row that looks consecutive.
  function pageItems(current, total) {
    const pages = new Set([1, total, current - 1, current, current + 1]);
    if (current <= 4) [2, 3, 4, 5].forEach((page) => pages.add(page));
    if (current >= total - 3) {
      [total - 1, total - 2, total - 3, total - 4].forEach((page) => pages.add(page));
    }
    const sorted = [...pages].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
    const items = [];
    let previous = 0;
    for (const page of sorted) {
      if (previous && page - previous > 1) items.push('…');
      items.push(page);
      previous = page;
    }
    return items;
  }

  // One pager for both lists: ends, numbers, a count, a jump box and a size.
  function renderPager(
    id,
    { page, total, unit, pageSize = state.pageSize, pageSizes = PAGE_SIZES }
  ) {
    const container = $(id);
    if (!container) return;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.min(Math.max(1, page || 1), pages);
    const atStart = current <= 1;
    const atEnd = current >= pages;

    const numbers = pageItems(current, pages)
      .map((item) =>
        item === '…'
          ? '<span class="page-gap">…</span>'
          : '<button type="button" class="page-number' + (item === current ? ' active' : '') +
            '" data-page="' + item + '" aria-label="Page ' + item + '">' +
            numberFormat.format(item) + '</button>'
      )
      .join('');

    const sizes = pageSizes.map(
      (size) =>
        '<option value="' + size + '"' + (size === pageSize ? ' selected' : '') + '>' +
        size + '</option>'
    ).join('');

    container.innerHTML =
      '<button type="button" class="button page-edge" data-act="first" title="First page" aria-label="First page"' +
        (atStart ? ' disabled' : '') + '>«</button>' +
      '<button type="button" class="button" data-act="prev" aria-label="Previous page"' +
        (atStart ? ' disabled' : '') + '>‹ Previous</button>' +
      '<span class="page-numbers">' + numbers + '</span>' +
      '<button type="button" class="button" data-act="next" aria-label="Next page"' +
        (atEnd ? ' disabled' : '') + '>Next ›</button>' +
      '<button type="button" class="button page-edge" data-act="last" title="Last page" aria-label="Last page"' +
        (atEnd ? ' disabled' : '') + '>»</button>' +
      '<span class="page-info">Page ' + numberFormat.format(current) + ' of ' +
        numberFormat.format(pages) + ' · ' + numberFormat.format(total) + ' ' + unit + '</span>' +
      '<label class="page-jump">Go to <input type="number" min="1" max="' + pages +
        '" value="' + current + '" aria-label="Page number"></label>' +
      '<label class="page-size">Per page <select aria-label="Rows per page">' + sizes + '</select></label>';
  }

  // Bound once per list: the pager is rebuilt on every render, so the handlers
  // hang off the container rather than off the buttons inside it.
  function bindPager(id, list) {
    const container = $(id);
    if (!container) return;
    const pageSize = () => (list.pageSize ? list.pageSize() : state.pageSize);

    const go = (page) => {
      const pages = Math.max(1, Math.ceil(list.total() / pageSize()));
      const wanted = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
      if (wanted === list.page()) return;
      list.setPage(wanted);
    };

    container.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if (button.dataset.page) {
        go(Number(button.dataset.page));
        return;
      }
      const pages = Math.max(1, Math.ceil(list.total() / pageSize()));
      const action = button.dataset.act;
      if (action === 'first') go(1);
      else if (action === 'last') go(pages);
      else if (action === 'prev') go(list.page() - 1);
      else if (action === 'next') go(list.page() + 1);
    });

    container.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !event.target.matches('.page-jump input')) return;
      event.preventDefault();
      go(Number(event.target.value));
    });

    container.addEventListener('change', (event) => {
      if (!event.target.matches('.page-size select')) return;
      const size = Number(event.target.value) || PAGE_SIZE;
      if (list.setPageSize) list.setPageSize(size);
      else state.pageSize = size;
      list.setPage(1);
    });
  }

  // The filters live in the address, so a search can be sent to someone else.
  function applyLandingQuery(search) {
    const landing = state.landing;
    const params = new URLSearchParams(search);
    landing.query = params.get('q') || '';
    landing.group = params.get('group') || '';
    landing.level = params.get('level') || '';
    landing.typeStrain = params.get('typeStrain') === '1';
    landing.vShape = params.get('vShape') === 'yes' || params.get('vShape') === 'no'
      ? params.get('vShape')
      : '';
    landing.sort = params.get('sort') || 'species';
    landing.dir = params.get('dir') === 'desc' ? 'desc' : 'asc';
    landing.minLength = Number(params.get('minLength')) || 0;
    landing.maxLength = Number(params.get('maxLength')) || 0;
    landing.page = Math.max(1, Number(params.get('page')) || 1);

    if ($('db-landing-query')) $('db-landing-query').value = landing.query;
    if ($('db-landing-group')) $('db-landing-group').value = landing.group;
    if ($('db-landing-level')) $('db-landing-level').value = landing.level;
    if ($('db-landing-type')) $('db-landing-type').checked = landing.typeStrain;
    const vShape = document.querySelector(
      'input[name="db-landing-vshape"][value="' + landing.vShape + '"]'
    );
    if (vShape) vShape.checked = true;
    if ($('db-landing-min')) $('db-landing-min').value = landing.minLength ? landing.minLength / 1e6 : '';
    if ($('db-landing-max')) $('db-landing-max').value = landing.maxLength ? landing.maxLength / 1e6 : '';
    markSort();
  }

  function writeLandingQuery() {
    const landing = state.landing;
    const params = new URLSearchParams();
    if (landing.query) params.set('q', landing.query);
    if (landing.group) params.set('group', landing.group);
    if (landing.level) params.set('level', landing.level);
    if (landing.typeStrain) params.set('typeStrain', '1');
    if (landing.vShape) params.set('vShape', landing.vShape);
    if (landing.sort !== 'species' || landing.dir !== 'asc') {
      params.set('sort', landing.sort);
      params.set('dir', landing.dir);
    }
    if (landing.minLength) params.set('minLength', String(landing.minLength));
    if (landing.maxLength) params.set('maxLength', String(landing.maxLength));
    if (landing.page > 1) params.set('page', String(landing.page));
    const text = params.toString();
    const wanted = '#database' + (text ? '?' + text : '');
    if (location.hash !== wanted) {
      history.replaceState(null, '', wanted);
    }
  }

  function landingActive() {
    const landing = state.landing;
    return Boolean(
      landing.query || landing.group || landing.level || landing.typeStrain || landing.vShape ||
      landing.minLength || landing.maxLength
    );
  }

  // the arrow follows the state, so a shared link shows where it sorts
  function markSort() {
    for (const table of document.querySelectorAll('#db-landing-results thead, #db-list thead')) {
      const current = table.closest('#db-list') ? state : state.landing;
      for (const cell of table.querySelectorAll('[data-sort]')) {
        const active = cell.dataset.sort === current.sort;
        cell.classList.toggle('sorted', active);
        cell.dataset.dir = active ? current.dir : '';
      }
    }
  }

  async function searchLanding() {
    if (!state.ready) return;
    if (!landingActive()) {
      state.landing.request++;
      $('db-genome-catalog').hidden = false;
      $('db-landing-results').hidden = true;
      $('db-landing-count').textContent = '';
      return;
    }

    const landing = state.landing;
    const request = ++landing.request;
    writeLandingQuery();
    const params = new URLSearchParams({
      page: String(landing.page),
      pageSize: String(state.pageSize)
    });
    if (landing.query) params.set('q', landing.query);
    setGroupParam(params, landing.group);
    if (landing.level) params.set('level', landing.level);
    if (landing.typeStrain) params.set('typeStrain', '1');
    if (landing.vShape) params.set('vShape', landing.vShape);
    if (landing.sort !== 'species' || landing.dir !== 'asc') {
      params.set('sort', landing.sort);
      params.set('dir', landing.dir);
    }
    if (landing.minLength > 0) params.set('minLength', String(landing.minLength));
    if (landing.maxLength > 0) params.set('maxLength', String(landing.maxLength));

    $('db-landing-count').textContent = 'searching…';
    try {
      const response = await fetch('api/database/search?' + params.toString());
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Search failed');
      if (request !== landing.request) return;
      renderLandingResults(result);
    } catch (error) {
      if (request !== landing.request) return;
      $('db-landing-count').textContent = 'Search failed: ' + error.message;
    }
  }

  function renderLandingResults(result) {
    const landing = state.landing;
    landing.total = result.total;
    markSort();
    for (const item of result.items) state.records.set(item.accession, item);
    $('db-genome-catalog').hidden = true;
    $('db-landing-results').hidden = false;
    $('db-landing-count').textContent = numberFormat.format(result.total) + ' records';

    const rows = result.items
      .map(
        (item) =>
          '<tr data-accession="' + item.accession + '" data-group="' + canonicalGroup(item.group || item.kingdom) + '">' +
          '<td title="' + escape(item.organism) + '">' + escape(item.organism) + '</td>' +
          '<td title="' + escape(groupLabel(item.group || item.kingdom)) + '">' +
            escape(groupLabel(item.group || item.kingdom)) + '</td>' +
          '<td>' + formatLevel(item.level) + '</td>' +
          '<td class="num" title="Stored sequence units">' + formatSequences(item) + '</td>' +
          '<td class="num">' + formatSize(item.length) + '</td>' +
          '<td class="num">' + (item.gc ? item.gc.toFixed(1) + '%' : '—') + '</td>' +
          '<td>' + formatVShape(item) + '</td>' +
          '<td class="num"' + (isAnnotated(item) ? '' : ' title="No annotation in the deposited record"') +
            '>' + formatFeatures(item) + '</td>' +
          '<td>' + formatTypeStrain(item) + '</td>' +
          '<td>' + formatRelease(item) + '</td>' +
          '<td class="mono" title="' + escape(item.accession) + '">' +
            escape(item.accession) + '</td>' +
          '</tr>'
      )
      .join('');

    $('db-landing-rows').innerHTML =
      rows || '<tr><td colspan="11">No genome matches that query.</td></tr>';

    for (const row of $('db-landing-rows').querySelectorAll('tr[data-accession]')) {
      row.addEventListener('click', () => {
        location.hash = '#database/' + row.dataset.group + '/' + row.dataset.accession;
      });
    }

    landing.total = result.total;
    renderPager('db-landing-pager', {
      page: result.page,
      total: result.total,
      unit: 'records'
    });
  }

  // `features` adds gene, CDS and source rows together, so a genome whose count
  // equals its replicon count has none of the first two: it ships sequence
  // without annotation, and the column says so rather than printing 35.
  function isAnnotated(item) {
    return Boolean(item.features && item.replicons && item.features > item.replicons);
  }

  function formatFeatures(item) {
    if (!item.features) return '—';
    return isAnnotated(item) ? numberFormat.format(item.features) : 'unannotated';
  }

  function formatLevel(value) {
    const text = String(value || '').trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
  }

  function formatSequences(item) {
    return item.replicons > 0 ? numberFormat.format(item.replicons) : '—';
  }

  function formatTypeStrain(item) {
    return yesNoBadge(item.typeStrain);
  }

  function formatVShape(item) {
    if (!item.vShapeApplicable) {
      return '<span class="db-badge is-not-applicable" ' +
        'title="V-shape classification applies to prokaryotic chromosomes">N/A</span>';
    }
    if (typeof item.vShape !== 'boolean') {
      return '<span class="db-badge is-pending" ' +
        'title="No V-shape result is stored for this record">Not assessed</span>';
    }
    const title = item.vType
      ? ' title="' + escape(item.vType) + '"'
      : '';
    return '<span class="db-badge ' + (item.vShape ? 'is-yes' : 'is-no') + '"' + title + '>' +
      (item.vShape ? 'Yes' : 'No') + '</span>';
  }

  function formatRelease(item) {
    return item.release ? escape(item.release) : '—';
  }

  // ---------------------------------------------------------------- detail

  // A row from the list carries what the table shows -- accession, organism,
  // length -- and nothing else. Only the detail response has the replicon table
  // and the gap runs, so "we have a record" is not "we have the whole record":
  // the extra fields decide whether a fetch can be skipped.
  function isComplete(record) {
    if (!record || !Array.isArray(record.repliconTable) || !record.repliconTable.length) {
      return false;
    }
    const expected = Number(record.replicons) || 0;
    return expected <= 1 || record.repliconTable.length >= expected;
  }

  function hasCdsAnnotations(record = state.records.get(state.accession)) {
    const required = window.ZCurveCdsSkew ? window.ZCurveCdsSkew.MIN_CDS : 100;
    return Boolean(
      record &&
      record.featureBreakdown &&
      record.featureBreakdown.cdss >= required
    );
  }

  function syncCdsLegend(record, available = hasCdsAnnotations(record)) {
    const item = document.querySelector('.db-cds-legend');
    if (!item) return;
    item.hidden = !available;
  }

  function segmentsForCurrentReplicon(profile = 'gc') {
    const set = profile === 'cpg' ? state.cpgIslandSet : state.islandSet;
    const replicon = state.replicon;
    if (!set || !Array.isArray(set.segments) || !set.segments.length) return [];
    if (set.replicon && replicon?.name && set.replicon !== replicon.name) return [];
    return set.segments;
  }

  function segmentsForFigure(figure) {
    return segmentsForCurrentReplicon(
      figure.canvas === 'database-cpg-canvas' ? 'cpg' : 'gc'
    );
  }

  function syncSegmentLegend(profile, visible = true) {
    const selector = profile === 'cpg'
      ? '.db-cpg-segment-legend'
      : '.db-gc-segment-legend';
    const item = document.querySelector(selector);
    if (!item) return;
    item.hidden = !visible || segmentsForCurrentReplicon(profile).length === 0;
  }

  // The table above the figures: what the record holds, and, when the store
  // carries one, the origin the table of curated origins lists for a replicon.
  function renderInfo(record) {
    const breakdown = record.featureBreakdown;
    const annotated = Boolean(breakdown && (breakdown.genes || breakdown.cdss));
    const rows = [
      ['Accession', escape(record.accession || '—')],
      ['Organism', escape(record.organism || '—')],
      ['Lineage', escape(formatLineage(record.lineage) || '—')],
      ['Genome size', numberFormat.format(record.length || 0) + ' bp'],
      ['Sequences', numberFormat.format(record.replicons || 0)],
      ['GC content', record.gc ? record.gc.toFixed(2) + ' %' : '—'],
      [
        'Annotated genes',
        annotated
          ? numberFormat.format(breakdown.genes) + ' (' +
            numberFormat.format(breakdown.cdss) + ' coding)'
          : 'None in the deposited record'
      ],
      ['Assembly level', escape(record.level || '—')],
      ['Type strain', yesNoBadge(record.typeStrain)],
      [
        'V-shape',
        '<span class="db-v-summary">' +
          '<span class="db-badge is-pending" id="db-v-shape"></span>' +
          '<span class="db-v-components" id="db-v-components">Checking…</span>' +
        '</span>'
      ],
      ['Putative origin / terminus', '<span id="db-v-turns">Checking…</span>'],
      ['Released', escape(record.release || '—')]
    ];

    // a curated origin belongs to a replicon, so it says which one
    for (const replicon of (record.doric && record.doric.replicons) || []) {
      if (!replicon.oriC || replicon.oriC.length < 2) continue;
      const origins = Array.isArray(replicon.origins) ? replicon.origins : [];
      const candidates = origins.length > 1
        ? ' · ' + origins.length + ' candidates'
        : '';
      const spans = origins.length
        ? '<br><span class="db-origin-candidates">' +
          origins.map((origin) => {
            const href =
              DORIC_RECORD_BASE + encodeURIComponent(origin.id) + '/';
            const support = origin.comparativeSupport
              ? ' / ' + escape(origin.comparativeSupport)
              : '';
            return (
              '<a href="' + href + '" target="_blank" rel="noopener">' +
              escape(origin.id) + '</a> ' +
              numberFormat.format(origin.start) + '–' +
              numberFormat.format(origin.end) +
              ' (' + escape(origin.evidenceLevel || '') + support + ')' +
              (origin.id === replicon.bestId ? ' · best' : '')
            );
          }).join('; ') +
          '</span>'
        : '';
      rows.push([
        'oriC (DoriC)',
        escape(replicon.name) + ' · ' +
          numberFormat.format(replicon.oriC[0] + 1) + '–' +
          numberFormat.format(replicon.oriC[1]) +
          ' bp' + candidates + spans
      ]);
    }

    // rep_origin features are deposited with the sequence record. They remain
    // annotations rather than a curated DoriC replacement or a prediction.
    for (const replicon of (record.genbankOrigins && record.genbankOrigins.replicons) || []) {
      const origins = Array.isArray(replicon.origins) ? replicon.origins : [];
      if (!origins.length) continue;
      const href =
        NCBI_NUCCORE_BASE + encodeURIComponent(replicon.accession || replicon.name) + '/';
      const spans = origins.map((origin, index) =>
        'G' + (index + 1) + ' ' +
        numberFormat.format(origin.start) + '–' +
        numberFormat.format(origin.end) +
        (origin.end < origin.start ? ' (wraps)' : '')
      ).join('; ');
      rows.push([
        'rep_origin (GenBank/RefSeq)',
        '<a href="' + href + '" target="_blank" rel="noopener">' +
          escape(replicon.accession || replicon.name) + '</a>' +
          ' · ' + origins.length + (origins.length === 1 ? ' record' : ' records') +
          '<br><span class="db-origin-candidates is-annotated">' +
          spans + '</span>' +
          (replicon.host ? ' · host: ' + escape(replicon.host) : '')
      ]);
    }

    // OriFinderArch contributions are computational predictions. They remain
    // a separate row so they are never presented as curated DoriC records.
    for (const replicon of (record.orifinderarch && record.orifinderarch.replicons) || []) {
      const candidates = Array.isArray(replicon.candidates) ? replicon.candidates : [];
      const summary = candidates.length
        ? ' · ' + candidates.length + (candidates.length === 1 ? ' candidate' : ' candidates')
        : ' · no candidate';
      const spans = candidates.length
        ? '<br><span class="db-origin-candidates is-predicted">' +
          candidates.map((candidate, index) => {
            const support = [candidate.type, candidate.rip].filter(Boolean).join(' / ');
            return (
              '<span>P' + (index + 1) + ' ' +
              numberFormat.format(candidate.start) + '–' +
              numberFormat.format(candidate.end) +
              (candidate.wraps ? ' (wraps)' : '') +
              (support ? ' (' + escape(support) + ')' : '') +
              '</span>'
            );
          }).join('; ') +
          '</span>'
        : '';
      rows.push([
        'oriC (Ori-Finder-Arch)',
        escape(replicon.name) + summary + spans
      ]);
    }

    $('db-detail-info').innerHTML = rows
      .map(
        ([label, value]) =>
          '<div class="db-info-item">' +
            '<dt class="db-info-key">' + label + '</dt>' +
            '<dd class="db-info-value"><div class="db-info-value-inner">' +
              value +
            '</div></dd>' +
          '</div>'
      )
      .join('');
    syncCdsLegend(record);
  }

  async function showDetail(accession) {
    const cached = state.records.get(accession);
    const complete = isComplete(cached);
    $('db-detail-title').textContent = accession;

    // a new genome always starts at the whole sequence, in both figures
    state.length = cached ? cached.length : 1;
    state.gaps = (cached && cached.gaps) || [];
    state.replicon = null;
    state.shapeSet = null;
    state.shapeChecked = false;
    state.rotation = null;
    state.rotations = Object.create(null);
    syncRotationControl('.database-rotate-target', 'origin');
    syncRotationControl('.database-rotate-position', '');
    updateDatabaseRotation();
    for (const figure of figures) {
      figure.origin = 0;
      figure.originName = '';
      figure.view.start = 0;
      figure.view.end = state.length;
      figure.series = [];
      figure.loading = 0;
      for (const curve of figure.curves) curve.visible = true;
    }
    syncCdsLegend(null);
    if (complete) {
      renderInfo(cached);
      fillReplicons(cached);
      renderShapeNote(cached);
    } else {
      // nothing of the previous genome may stay on screen while this one loads
      $('db-detail-info').innerHTML = '';
      $('database-hint').textContent = 'Loading this genome…';
      for (const select of document.querySelectorAll('.database-replicon')) {
        select.innerHTML = '<option>loading…</option>';
        select.disabled = true;
      }
    }

    if (!complete) {
      const response = await fetch('api/database/genome/' + encodeURIComponent(accession));
      if (response.ok) {
        const full = await response.json();
        state.records.set(accession, full);
        renderInfo(full);
        state.length = full.length;
        state.gaps = full.gaps || [];
        fillReplicons(full);
        renderShapeNote(full);
      } else {
        $('database-hint').textContent = 'Could not load this genome: ' + response.status;
        return;
      }
    }
    drawAll(accession);
    loadIslands(state.records.get(accession) || { accession });
  }

  // ---------------------------------------------------------------- islands

  // The islands of one molecule come with the policy that applies to it: the
  // plotter defaults for a prokaryotic chromosome, otherwise a calibration. The
  // page prints the parameters so the figure can be reproduced.
  async function loadIslands(record, { refresh = false } = {}) {
    const section = $('db-islands');
    const cpgSection = $('db-cpg-islands');
    if (!section || !record || !record.accession) return;
    if (!refresh) {
      setIslandPanelExpanded(section, false);
      if (cpgSection) setIslandPanelExpanded(cpgSection, false);
    }
    const request = ++state.islandRequest;
    const replicon = state.replicon || (record.repliconTable && record.repliconTable[0]) || null;
    const note = $('db-islands-note');

    section.hidden = false;
    if (cpgSection) cpgSection.hidden = false;
    if (!refresh) resetGcIslandFilter();
    setIslandTableVisible('gc', false);
    setIslandTableVisible('cpg', false);
    state.islandSet = null;
    state.cpgIslandSet = null;
    state.islandPage = 1;
    state.cpgIslandPage = 1;
    $('db-islands-rows').innerHTML = '';
    $('db-islands-more').textContent = '';
    $('db-islands-pager').innerHTML = '';
    $('db-cpg-islands-rows').innerHTML = '';
    $('db-cpg-islands-more').textContent = '';
    $('db-cpg-islands-pager').innerHTML = '';
    $('db-cpg-islands-note').textContent = 'Reading CpG islands…';

    if (!isComplete(record)) {
      section.hidden = true;
      if (cpgSection) cpgSection.hidden = true;
      return;
    }

    note.textContent = refresh ? 'Refreshing islands after rotation…' : 'Reading the cache…';
    let data;
    try {
      const response = await fetch(
        'api/database/islands/' + encodeURIComponent(record.accession) +
        '?replicon=' + encodeURIComponent(replicon ? replicon.name : '')
      );
      if (!response.ok) throw new Error('HTTP ' + response.status);
      data = await response.json();
      if (request !== state.islandRequest) return;
    } catch (error) {
      if (request !== state.islandRequest) return;
      note.textContent = 'Could not read the islands: ' + error.message;
      loadCpgIslands(record, replicon, { window: 20000, sigma: 3, minR: 0.97 }, request);
      return;
    }

    if (!data.calibrated) {
      note.textContent = 'Island parameters are not available for this molecule yet';
      loadCpgIslands(record, replicon, { window: 20000, sigma: 3, minR: 0.97 }, request);
      return;
    }
    if (data.skipped) {
      note.textContent = 'Islands are not available: ' + data.skipped;
      loadCpgIslands(record, replicon, { window: 20000, sigma: 3, minR: 0.97 }, request);
      return;
    }
    if (!data.chosen) {
      note.textContent = data.reason || 'No island passed the significance level';
      loadCpgIslands(record, replicon, { window: 20000, sigma: 3, minR: 0.97 }, request);
      return;
    }

    state.islandSet = data;
    const chosen = data.chosen;
    const method = data.policy === 'plotter-defaults-v3' ? ' · Plotter defaults' : '';
    note.textContent =
      'window ' + formatBp(chosen.window) +
      ' · linearity ≥ ' + chosen.minR.toFixed(4) + ' at that scale' +
      ' · ' + numberFormat.format(chosen.count) + ' islands (' +
      numberFormat.format(chosen.atRich || 0) + ' AT-rich, ' +
      numberFormat.format(chosen.gcRich || 0) + ' GC-rich) · ' +
      (100 * chosen.covered / (data.length || 1)).toFixed(1) + '% of the molecule' + method;
    renderIslands(data);
    setIslandTableVisible('gc', (data.islands || []).length > 0);
    scheduleDraw(figureByCanvas('database-ws-canvas'), record.accession);
    loadCpgIslands(record, replicon, chosen, request);
  }

  function setIslandPanelExpanded(panel, expanded) {
    if (!panel) return;
    const toggle = panel.querySelector('.db-islands-toggle');
    const body = panel.querySelector('.db-islands-body');
    if (!toggle || !body) return;
    toggle.setAttribute('aria-expanded', String(expanded));
    body.hidden = !expanded;
  }

  function setIslandTableVisible(profile, visible) {
    const prefix = profile === 'cpg' ? 'db-cpg-islands' : 'db-islands';
    $(prefix + '-table').hidden = !visible;
    $(prefix + '-csv').hidden = !visible;
    if (profile === 'gc') {
      $('db-islands-filters').hidden = !visible;
    }
    syncSegmentLegend(profile, visible);
    if (!visible) $(prefix + '-pager').hidden = true;
  }

  function figureByCanvas(canvas) {
    return figures.find((figure) => figure.canvas === canvas);
  }

  function gcContentText(island) {
    return Number.isFinite(island.gc) ? (island.gc * 100).toFixed(2) : '—';
  }

  function gcIslandFilterIsActive() {
    const filter = state.gcIslandFilter;
    return Boolean(filter.kind) || filter.minGc !== null || filter.maxGc !== null;
  }

  function filteredIslands(data, profile = 'gc') {
    const islands = data?.islands || [];
    if (profile !== 'gc' || !gcIslandFilterIsActive()) return islands;
    const filter = state.gcIslandFilter;
    return islands.filter((island) => {
      if (filter.kind && island.kind !== filter.kind) return false;
      if (filter.minGc === null && filter.maxGc === null) return true;
      if (!Number.isFinite(island.gc)) return false;
      const percent = island.gc * 100;
      if (filter.minGc !== null && percent < filter.minGc) return false;
      if (filter.maxGc !== null && percent > filter.maxGc) return false;
      return true;
    });
  }

  function filterNumber(id) {
    const value = $(id).value.trim();
    if (!value) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function applyGcIslandFilter() {
    state.gcIslandFilter = {
      kind: $('db-islands-kind-filter').value,
      minGc: filterNumber('db-islands-gc-min'),
      maxGc: filterNumber('db-islands-gc-max')
    };
    state.islandPage = 1;
    if (state.islandSet) renderIslands(state.islandSet);
  }

  function resetGcIslandFilter() {
    state.gcIslandFilter = { kind: '', minGc: null, maxGc: null };
    if ($('db-islands-kind-filter')) $('db-islands-kind-filter').value = '';
    if ($('db-islands-gc-min')) $('db-islands-gc-min').value = '';
    if ($('db-islands-gc-max')) $('db-islands-gc-max').value = '';
    if ($('db-islands-filter-count')) $('db-islands-filter-count').textContent = '';
  }

  function renderIslands(data, profile = 'gc') {
    const cpg = profile === 'cpg';
    const prefix = cpg ? 'db-cpg-islands' : 'db-islands';
    const pageKey = cpg ? 'cpgIslandPage' : 'islandPage';
    const allIslands = data.islands || [];
    const islands = filteredIslands(data, profile);
    const host = data.replicon || state.replicon?.name || data.accession || '';
    const pages = Math.max(1, Math.ceil(islands.length / state.islandPageSize));
    const page = Math.min(pages, Math.max(1, state[pageKey]));
    state[pageKey] = page;
    const start = (page - 1) * state.islandPageSize;
    const shown = islands.slice(start, start + state.islandPageSize);
    const rows = shown.map(
      (island, index) =>
        '<tr>' +
        '<td>' + (start + index + 1) + '</td>' +
        '<td class="host">' + escape(host || '—') + '</td>' +
        '<td class="kind ' +
          (island.kind === 'GC-rich' ? 'gc' : island.kind === 'CpG-rich' ? 'cpg' : 'at') + '">' +
        escape(island.kind || '') + '</td>' +
        '<td class="num">' + numberFormat.format(displayedIslandStart(island)) + '</td>' +
        '<td class="num">' + numberFormat.format(displayedIslandEnd(island)) + '</td>' +
        '<td class="num">' + numberFormat.format(island.length) + '</td>' +
        (cpg
          ? ''
          : '<td class="num">' +
            (Number.isFinite(island.gc) ? gcContentText(island) + '%' : '—') +
            '</td>') +
        '<td class="num">' + island.slope.toFixed(4) + '</td>' +
        '</tr>'
    );
    $(prefix + '-rows').innerHTML = rows.join('');
    const total = islands.length;
    const filtered = !cpg && gcIslandFilterIsActive();
    if (!cpg) {
      $('db-islands-filter-count').textContent = filtered
        ? numberFormat.format(total) + ' of ' + numberFormat.format(allIslands.length) +
          ' islands match'
        : numberFormat.format(allIslands.length) + ' islands';
    }
    $(prefix + '-more').textContent = total
      ? 'Showing ' + numberFormat.format(start + 1) + '–' +
        numberFormat.format(Math.min(total, start + shown.length)) +
        ' of ' + numberFormat.format(total) +
        (filtered ? ' matching islands.' : '.')
      : filtered && allIslands.length
        ? 'No island matches the current filters.'
        : 'No island passed the significance level at any scale.';
    if (total) {
      $(prefix + '-pager').hidden = false;
      renderPager(prefix + '-pager', {
        page,
        total,
        unit: 'islands',
        pageSize: state.islandPageSize,
        pageSizes: ISLAND_PAGE_SIZES
      });
    } else {
      $(prefix + '-pager').hidden = true;
      $(prefix + '-pager').innerHTML = '';
    }
  }

  async function loadCpgIslands(record, replicon, parameters, request) {
    const section = $('db-cpg-islands');
    const note = $('db-cpg-islands-note');
    if (!section || !note || !parameters) return;
    section.hidden = false;
    note.textContent = 'Reading CpG islands…';
    setIslandTableVisible('cpg', false);
    const params = new URLSearchParams({
      replicon: replicon ? replicon.name : '',
      window: String(parameters.window),
      sigma: String(parameters.sigma),
      minR: String(parameters.minR)
    });
    try {
      const response = await fetch(
        'api/database/cpg-islands/' + encodeURIComponent(record.accession) +
        '?' + params.toString()
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status);
      if (request !== state.islandRequest) return;
      if (!data.calibrated || !data.chosen) {
        note.textContent = data.skipped || data.reason || 'CpG islands are not available';
        return;
      }
      state.cpgIslandSet = data;
      note.textContent =
        'window ' + formatBp(data.chosen.window) +
        ' · linearity ≥ ' + data.chosen.minR.toFixed(4) +
        ' · ' + numberFormat.format(data.chosen.count) + ' rising stretches · ' +
        (100 * data.chosen.covered / (data.length || 1)).toFixed(1) + '% of the molecule';
      renderIslands(data, 'cpg');
      setIslandTableVisible('cpg', (data.islands || []).length > 0);
      scheduleDraw(figureByCanvas('database-cpg-canvas'), record.accession);
    } catch (error) {
      if (request !== state.islandRequest) return;
      note.textContent = 'Could not read CpG islands: ' + error.message;
    }
  }

  // Whether the chromosome set has a usable V shape, with the component-level
  // answer shown beside the summary badge.
  const shapeCache = new Map();
  let shapeRequest = 0;

  function setVShape(value, tone, title = '') {
    const status = $('db-v-shape');
    if (!status) return;
    status.className = 'db-badge ' + tone;
    status.textContent = value;
    status.title = title;
  }

  function setVComponents(value, tone = '') {
    const components = $('db-v-components');
    if (!components) return;
    components.className = 'db-v-components' + (tone ? ' is-' + tone : '');
    components.textContent = value;
  }

  function componentSummary(chromosomes) {
    const yes = (component) =>
      chromosomes.some(
        (chromosome) => chromosome[component] && chromosome[component].shape === 'V'
      );
    return 'RY: ' + (yes('RY') ? 'Yes' : 'No') +
      ' · MK: ' + (yes('MK') ? 'Yes' : 'No') +
      ' · CDS-skew: ' + (yes('CDS') ? 'Yes' : 'No');
  }

  async function renderShapeNote(record) {
    const request = ++shapeRequest;
    state.shapeChecked = false;
    const prokaryote = record.kingdom === 'bacteria' || record.kingdom === 'archaea';
    if (!prokaryote) {
      state.shapeSet = {
        applicable: false,
        notApplicable: true,
        reason: 'the shape reading applies to prokaryotic chromosomes'
      };
      state.shapeChecked = true;
      setVShape(
        'Not applicable',
        'is-not-applicable',
        'The shape reading applies to prokaryotic chromosomes.'
      );
      setVComponents('(RY: N/A · MK: N/A · CDS-skew: N/A)', 'muted');
      renderVTurnPoints();
      updateVTypeMarks();
      return;
    }

    let data = shapeCache.get(record.accession);
    if (!data) {
      try {
        const response = await fetch('api/database/shape', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ accession: record.accession })
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        data = await response.json();
        shapeCache.set(record.accession, data);
      } catch {
        if (request !== shapeRequest || state.accession !== record.accession) return;
        state.shapeSet = null;
        state.shapeChecked = true;
        setVShape('No', 'is-no', 'The server could not read this sequence.');
        setVComponents('(unavailable)', 'muted');
        renderVTurnPoints();
        updateVTypeMarks();
        return;
      }
    }

    if (request !== shapeRequest || state.accession !== record.accession) return;
    state.shapeSet = data;
    state.shapeChecked = true;
    renderVTurnPoints();
    updateVTypeMarks();
    if (!data.applicable) {
      setVShape('No', 'is-no', data.reason || '');
      setVComponents('(not assessed)', 'muted');
      return;
    }
    const chromosomes = Array.isArray(data.chromosomes) ? data.chromosomes : [];
    if (data.vType && chromosomes.length) {
      const hasVShape = data.vType !== 'Neither';
      setVShape(
        hasVShape ? 'Yes' : 'No',
        hasVShape ? 'is-yes' : 'is-no',
        data.vType
      );
      setVComponents('(' + componentSummary(chromosomes) + ')');
      return;
    }
    if (chromosomes.length) {
      const vCount = chromosomes.filter((chromosome) => chromosome.shape === 'V').length;
      setVShape(vCount ? 'Yes' : 'No', vCount ? 'is-yes' : 'is-no');
      setVComponents('(' + componentSummary(chromosomes) + ')');
      return;
    }
    if (data.shape === 'V' || data.shape === 'Z') {
      setVShape(data.shape === 'V' ? 'Yes' : 'No', data.shape === 'V' ? 'is-yes' : 'is-no');
      setVComponents(
        '(RY: No · MK: ' + (data.shape === 'V' ? 'Yes' : 'No') + ' · CDS-skew: No)'
      );
      return;
    }
    setVShape('No', 'is-no');
    setVComponents('(RY: No · MK: No · CDS-skew: No)');
  }

  function selectedShapeChromosome() {
    const data = state.shapeSet;
    const replicon = state.replicon;
    if (!data || !data.applicable || !Array.isArray(data.chromosomes) || !replicon) return null;
    const wanted = String(replicon.name || '').replace(/\.\d+$/, '').toUpperCase();
    return data.chromosomes.find(
      (chromosome) =>
        String(chromosome.name || '').replace(/\.\d+$/, '').toUpperCase() === wanted
    ) || null;
  }

  function rotationLength() {
    return state.replicon?.length || state.length || 1;
  }

  function rememberCurrentRotation() {
    const name = state.replicon?.name;
    if (!name) return;
    if (state.rotation && Number.isInteger(state.rotation.offset)) {
      state.rotations[name] = { ...state.rotation };
    } else {
      delete state.rotations[name];
    }
  }

  function rememberedRotationOffsets() {
    const rotations = {};
    for (const [name, rotation] of Object.entries(state.rotations)) {
      if (!name || !Number.isInteger(rotation?.offset) || rotation.offset === 0) continue;
      rotations[name] = rotation.offset;
    }
    return rotations;
  }

  function rotatedPosition(position) {
    if (!state.rotation) return position;
    const length = rotationLength();
    return ((position - state.rotation.offset) % length + length) % length;
  }

  function displayedLocalPosition(position) {
    if (!state.rotation) return position;
    const length = rotationLength();
    const index = Math.max(0, Math.min(length - 1, Math.floor(position)));
    return window.ZCurveRotation.originalCoordinate(
      index,
      length,
      state.rotation.offset
    );
  }

  function displayedLocalRanges(start, end) {
    if (!state.rotation) return [[start, end]];
    return window.ZCurveRotation.originalCoordinateSegments(
      Math.floor(start),
      Math.ceil(end),
      rotationLength(),
      state.rotation.offset
    );
  }

  function formatDisplayedLocalRange(start, end) {
    return displayedLocalRanges(start, end)
      .map(([from, to]) => '[' + formatBp(from) + ', ' + formatBp(to) + ']')
      .join(' ∪ ');
  }

  function displayRangesForLocal(start, end) {
    const length = rotationLength();
    const from = Number(start);
    const to = Number(end);
    if (!state.rotation) return [[from, to]];
    const span = Math.max(0, to - from);
    if (span >= length) return [[0, length]];
    const rotatedStart = ((from - state.rotation.offset) % length + length) % length;
    const rotatedEnd = rotatedStart + span;
    if (rotatedEnd <= length) return [[rotatedStart, rotatedEnd]];
    return [[rotatedStart, length], [0, rotatedEnd - length]];
  }

  function displayRangesForAssembly(start, end) {
    const replicon = state.replicon;
    if (!state.rotation || !replicon) {
      return [[start, Math.max(start + 1, end)]];
    }
    const from = Math.max(start, replicon.offset);
    const to = Math.min(end, replicon.offset + replicon.length);
    if (to <= from) return [];
    return displayRangesForLocal(from - replicon.offset, to - replicon.offset);
  }

  function displayedIslandStart(island) {
    return (state.rotation ? rotatedPosition(island.start) : island.start) + 1;
  }

  function displayedIslandEnd(island) {
    return state.rotation ? rotatedPosition(island.end - 1) + 1 : island.end;
  }

  function currentRotationPoints() {
    const chromosome = selectedShapeChromosome();
    if (
      !chromosome ||
      !Number.isInteger(chromosome.pORI) ||
      !Number.isInteger(chromosome.pTER)
    ) {
      return null;
    }
    return {
      pORI: chromosome.pORI,
      pTER: chromosome.pTER,
      type: chromosome.vType
    };
  }

  function vRotationApplicable() {
    const record = state.records.get(state.accession);
    return Boolean(record && (record.kingdom === 'bacteria' || record.kingdom === 'archaea'));
  }

  function customRotationApplicable() {
    return Boolean(state.replicon && Number(state.replicon.length) > 1);
  }

  function setDatabaseViewBounds() {
    const replicon = state.replicon;
    const length = replicon?.length || state.length || 1;
    const origin = state.rotation ? 0 : (replicon?.offset || 0);
    for (const figure of figures) {
      figure.origin = origin;
      figure.originName = replicon?.name || '';
      figure.view.start = origin;
      figure.view.end = origin + length;
    }
  }

  function updateDatabaseRotation() {
    const groups = plotActionGroups();
    if (!groups.length) return;
    const first = groups[0];
    const firstSelect = first.querySelector('.database-rotate-target');
    const firstCustom = first.querySelector('.database-rotate-position');
    if (!firstSelect || !firstCustom) return;
    const rotation = state.rotation;
    const vApplicable = vRotationApplicable();
    const rotationApplicable = customRotationApplicable();
    const points = currentRotationPoints();
    const vUnavailable = state.shapeChecked && !points;
    let target = rotation ? rotation.target : firstSelect.value;
    let customPosition = rotation && rotation.customPosition !== undefined
      ? rotation.customPosition
      : firstCustom.value;
    if (!rotation && ((target === 'origin' && (!vApplicable || vUnavailable)) ||
        (target === 'terminus' && (!vApplicable || vUnavailable)))) {
      target = 'custom';
    }
    syncRotationControl('.database-rotate-target', target);
    syncRotationControl('.database-rotate-position', customPosition);
    const selected = window.ZCurveRotation.rotationTargetOffset({
      target,
      points,
      customPosition,
      length: rotationLength()
    });
    const buttonState = rotation
      ? {
          disabled: false,
          label: 'Reset',
          title: 'Restore the original sequence orientation'
        }
      : window.ZCurveRotation.rotationButtonState({
          hasRecord: rotationApplicable,
          offset: selected.offset,
          error: selected.error
        });
    const isCustom = target === 'custom';
    for (const group of groups) {
      const button = group.querySelector('.database-rotate');
      const select = group.querySelector('.database-rotate-target');
      const custom = group.querySelector('.database-rotate-position');
      const originOption = select.querySelector('option[value="origin"]');
      const terminusOption = select.querySelector('option[value="terminus"]');
      originOption.disabled = !vApplicable || vUnavailable;
      terminusOption.disabled = !vApplicable || vUnavailable;
      select.value = target;
      custom.value = customPosition;
      custom.hidden = !isCustom;
      custom.max = String(rotationLength());
      select.disabled = Boolean(rotation) || !rotationApplicable;
      custom.disabled = Boolean(rotation) || !rotationApplicable || !isCustom;
      button.disabled = buttonState.disabled;
      button.textContent = buttonState.label;
      button.title = rotationApplicable
        ? buttonState.title
        : 'Rotation is available after loading a sequence';
    }
  }

  async function rotateDatabase() {
    const refreshIslands = Boolean(state.islandSet || state.cpgIslandSet);
    if (state.rotation) {
      state.rotation = null;
      rememberCurrentRotation();
      setDatabaseViewBounds();
      updateDatabaseRotation();
      const record = state.records.get(state.accession);
      if (record) {
        renderInfo(record);
        renderShapeNote(record);
      }
      if (state.islandSet) renderIslands(state.islandSet);
      if (state.cpgIslandSet) renderIslands(state.cpgIslandSet, 'cpg');
      updateOriginMarks();
      updateVTypeMarks();
      drawAll(state.accession);
      if (refreshIslands) loadIslands(record, { refresh: true });
      return;
    }

    const record = state.records.get(state.accession);
    if (!record || !customRotationApplicable()) return;
    const controls = plotActionGroups()[0];
    if (!controls) return;
    const target = controls.querySelector('.database-rotate-target').value;
    const customPosition = controls.querySelector('.database-rotate-position').value;
    const selected = window.ZCurveRotation.rotationTargetOffset({
      target,
      points: currentRotationPoints(),
      customPosition,
      length: rotationLength()
    });
    if (!Number.isInteger(selected.offset)) return;
    if (selected.offset === 0) {
      $('database-hint').textContent = 'The sequence already starts at that position.';
      return;
    }
    state.rotation = {
      offset: selected.offset,
      target,
      customPosition
    };
    rememberCurrentRotation();
    setDatabaseViewBounds();
    updateDatabaseRotation();
    renderInfo(record);
    renderShapeNote(record);
    if (state.islandSet) renderIslands(state.islandSet);
    if (state.cpgIslandSet) renderIslands(state.cpgIslandSet, 'cpg');
    updateOriginMarks();
    updateVTypeMarks();
    drawAll(state.accession);
    if (refreshIslands) loadIslands(record, { refresh: true });
  }

  function renderVTurnPoints() {
    const output = $('db-v-turns');
    if (!output) return;
    updateDatabaseRotation();
    const data = state.shapeSet;
    if (!data) {
      output.textContent = 'No pORI/pTER.';
      return;
    }
    if (data.notApplicable) {
      output.textContent = 'Not applicable';
      return;
    }
    if (!data.applicable) {
      output.textContent = 'No pORI/pTER.';
      return;
    }
    if (!data.pointSource || !Number.isInteger(data.pORI) || !Number.isInteger(data.pTER)) {
      output.textContent = 'No pORI/pTER: none of RY, MK or CDS Skew is V-shaped.';
      return;
    }
    output.textContent =
      'pORI ' + numberFormat.format(data.pORI + 1) + ' bp · ' +
      'pTER ' + numberFormat.format(data.pTER + 1) + ' bp · ' +
      data.pointSource + ' · ' + data.pointRole + ' ' + data.pointReplicon;
  }

  // ---------------------------------------------------------- interaction

  // The two figures. The first carries the four disparities of a chromosome, in
  // the colours of the legend above it; the second carries the primed WS curve with
  // its sign negated, so that a stretch of higher GC content runs upwards: the
  // cumulative (A+T)-(G+C) falls through GC-rich sequence, and negating it turns
  // that fall into a rise.
  const FIGURES = [
    {
      canvas: 'database-canvas',
      curves: [
        { component: 0, prime: false, colour: '#228be6', visible: true },
        { component: 1, prime: false, colour: '#2f9e44', visible: true },
        { component: 3, prime: false, colour: '#e8590c', visible: true },
        { component: 4, prime: false, colour: '#7950f2', visible: true },
        { component: 5, prime: false, colour: '#c2255c', visible: true }
      ]
    },
    {
      canvas: 'database-ws-canvas',
      curves: [
        { component: 2, prime: true, flip: true, colour: '#fab005', visible: true },
        {
          component: 7,
          prime: false,
          flip: false,
          colour: '#0b7285',
          visible: true,
          independent: true,
          segmentGc: true,
          unit: 'percent'
        }
      ]
    },
    {
      canvas: 'database-cpg-canvas',
      curves: [
        {
          component: 6,
          prime: true,
          flip: false,
          colour: '#0c8599',
          visible: true,
          independent: false
        },
        {
          component: 7,
          prime: false,
          flip: false,
          colour: '#0b7285',
          visible: true,
          independent: true,
          segmentGc: true,
          unit: 'percent'
        }
      ]
    }
  ];

  // Each figure keeps its own window: zooming the disparities must not zoom the
  // WS curve as well.
  const figures = FIGURES.map((figure, index) => ({
    ...figure,
    index,
    view: { start: 0, end: 1 },
    origin: 0, // the base the x labels count from: 0, or the replicon offset
    series: [],
    loading: 0,
    timer: 0,
    drag: null
  }));

  function activeFigureCurves(figure) {
    return figure.curves.filter(
      (curve) =>
        curve.component < 5 ||
        curve.component === 6 ||
        (curve.component === 7 && segmentsForFigure(figure).length > 0) ||
        (curve.component === 5 && hasCdsAnnotations())
    );
  }

  function figureHasIndependentAxis(figure) {
    return activeFigureCurves(figure).some(
      (curve) =>
        curve.component >= 5 &&
        curve.independent !== false &&
        curve.visible !== false
    );
  }

  function axisRightFor(figure) {
    return figureHasIndependentAxis(figure) ? 76 : AXIS.right;
  }

  function independentAxisTitle(figure) {
    const names = activeFigureCurves(figure)
      .filter(
        (curve) =>
          curve.component >= 5 &&
          curve.independent !== false &&
          curve.visible !== false
      )
      .map((curve) =>
        curve.component === 5
          ? 'CDS Skew'
          : curve.component === 7
            ? 'GC content (%)'
            : 'CpG Profile'
      );
    return [...new Set(names)].join(' / ');
  }

  function showLoading(figure) {
    const wrap = document.querySelector('.db-chart[data-figure="' + figure.index + '"]');
    const badge = wrap && wrap.querySelector('.db-chart-loading');
    if (badge) badge.hidden = figure.loading === 0;
  }

  // A view is a window inside one replicon, never across two: the bases of one
  // molecule are all a plot may ever show.
  function repliconBounds() {
    const replicon = state.replicon;
    if (!replicon) return { start: 0, end: Math.max(1, state.length || 1) };
    if (state.rotation) return { start: 0, end: replicon.length };
    return { start: replicon.offset, end: replicon.offset + replicon.length };
  }

  function totalLength() {
    const bounds = repliconBounds();
    return Math.max(1, bounds.end - bounds.start);
  }

  // the endpoint takes integer base coordinates, so the window is snapped here
  function clampView(figure) {
    const bounds = repliconBounds();
    const total = Math.max(1, bounds.end - bounds.start);
    const minimum = Math.min(200, total);
    let span = Math.round(figure.view.end - figure.view.start);
    if (span < minimum) span = Math.round(minimum);
    if (span > total) span = Math.round(total);
    const start = Math.round(Math.min(bounds.end - span, Math.max(bounds.start, figure.view.start)));
    figure.view.start = start;
    figure.view.end = Math.round(Math.min(bounds.end, start + span));
  }

  function scheduleDraw(figure, accession) {
    window.clearTimeout(figure.timer);
    figure.timer = window.setTimeout(() => drawFigure(figure, accession), 140);
  }

  // The GC-content trace is one value per boundary-defined region. It is
  // generated from the cached partition rather than requested as another curve,
  // and sampled at the same display columns as the GC Profile.
  function segmentGcSeries(figure, width) {
    const segments = segmentsForFigure(figure);
    if (!segments.length) return null;
    const start = figure.view.start;
    const end = figure.view.end;
    const span = Math.max(1, end - start);
    const columns = Math.max(1, Math.min(width, span));
    const origin = figure.origin || 0;
    const sample = [];
    const min = [];
    const max = [];
    let low = Infinity;
    let high = -Infinity;

    const valueAt = (globalPosition) => {
      let local = globalPosition - origin;
      if (state.rotation) {
        local = (local + state.rotation.offset) % (state.replicon?.length || totalLength());
      }
      local = Math.max(0, Math.min((state.replicon?.length || totalLength()) - 1, local));
      let left = 0;
      let right = segments.length - 1;
      while (left <= right) {
        const middle = (left + right) >> 1;
        const segment = segments[middle];
        if (local < segment.start) right = middle - 1;
        else if (local >= segment.end) left = middle + 1;
        else return segment.gc * 100;
      }
      return (segments[segments.length - 1].gc || 0) * 100;
    };

    for (let index = 0; index <= columns; index++) {
      const boundary = Math.min(
        end - 1,
        start + Math.round((index * span) / columns)
      );
      const value = valueAt(boundary);
      sample.push(value);
      min.push(value);
      max.push(value);
      low = Math.min(low, value);
      high = Math.max(high, value);
    }

    return {
      start,
      end,
      length: state.replicon?.length || totalLength(),
      columns: columns + 1,
      min,
      max,
      sample,
      stats: { min: low, max: high },
      segmentCount: segments.length
    };
  }

  async function drawFigure(figure, accession) {
    const canvas = $(figure.canvas);
    const hint = $('database-hint');
    clampView(figure);
    figure.loading++;
    showLoading(figure);

    try {
      // one column per device pixel of the plot area, the way the plotter draws:
      // asking for fewer columns than the canvas has pixels is what made the
      // curves look coarse
      const ratio = window.ZCurveExports?.pixelRatio
        ? window.ZCurveExports.pixelRatio()
        : window.devicePixelRatio || 1;
      const plotPixels = Math.round(
        ((canvas.clientWidth || 900) - AXIS.left - axisRightFor(figure)) * ratio
      );
      const width = Math.max(200, Math.min(4000, plotPixels));
      let anyComputed = false;
      const curves = activeFigureCurves(figure);
      let cdsUnavailable = false;
      let firstError = null;
      const settled = await Promise.allSettled(
        curves.map(async (curve) => {
          if (curve.component === 7) {
            const data = segmentGcSeries(figure, width);
            return data ? { ...curve, data } : null;
          }
          const response = await fetch('api/database/plot', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              accession,
              component: curve.component,
              prime: curve.prime,
              replicon: state.replicon ? state.replicon.name : '',
              start: figure.view.start,
              end: figure.view.end,
              baseline: figure.origin,
              // a primed curve is detrended over its replicon, not over the
              // window: zooming in must show a part of the same curve
              primeStart: state.replicon ? state.replicon.offset : figure.origin,
              primeEnd: state.replicon
                ? state.replicon.offset + state.replicon.length
                : figure.origin + totalLength(),
              ...(state.rotation ? { rotation: state.rotation.offset } : {}),
              width
            })
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || 'Plot failed');
          if (!data.cached) anyComputed = true;
          return { ...curve, data };
        })
      );
      const results = [];
      for (let index = 0; index < settled.length; index++) {
        const outcome = settled[index];
        const curve = curves[index];
        if (outcome.status === 'fulfilled') {
          if (outcome.value) results.push(outcome.value);
        } else if (curve.component === 5) {
          cdsUnavailable = true;
        } else if (!firstError) {
          firstError = outcome.reason;
        }
      }
      if (!results.length) throw firstError || new Error('Plot failed');
      if (figure.canvas === 'database-canvas') {
        const requestedCds = curves.some((curve) => curve.component === 5);
        syncCdsLegend(state.records.get(accession), requestedCds && !cdsUnavailable);
      }
      figure.series = results;
      paint(figure, canvas, withIslands(figure, results));
      updateOriginMarks();
      updateVTypeMarks();
      hint.textContent =
        numberFormat.format(figure.view.end - figure.view.start) + ' bp shown · ' +
        (anyComputed ? 'Computed on the server' : 'cached');
    } catch (error) {
      hint.textContent = 'Could not draw: ' + error.message;
    } finally {
      figure.loading--;
      showLoading(figure);
    }
  }

  function drawAll(accession) {
    for (const figure of figures) drawFigure(figure, accession);
  }

  function setMarkerPlotRange(mark, wrap) {
    mark.style.top = AXIS.top + 'px';
    mark.style.bottom = 'auto';
    mark.style.height = Math.max(1, wrap.clientHeight - AXIS.top - AXIS.bottom) + 'px';
  }

  function visibleStyle(element) {
    const style = window.getComputedStyle(element);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      Number(style.opacity) === 0 ||
      element.getClientRects().length === 0
    ) {
      return null;
    }
    return style;
  }

  function roundedRect(context, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.lineTo(x + width - r, y);
    context.quadraticCurveTo(x + width, y, x + width, y + r);
    context.lineTo(x + width, y + height - r);
    context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    context.lineTo(x + r, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - r);
    context.lineTo(x, y + r);
    context.quadraticCurveTo(x, y, x + r, y);
    context.closePath();
  }

  function drawDatabaseLegend(context, area, legend) {
    if (!legend || area.height <= 0) return;
    const ratio = area.pixelRatio;
    const width = area.width / ratio;
    context.save();
    context.translate(area.x, area.y);
    context.scale(ratio, ratio);
    let cursorX = 5;
    let cursorY = 10;
    let rowHeight = 18;
    for (const button of legend.querySelectorAll('.db-legend-toggle')) {
      if (!visibleStyle(button)) continue;
      const buttonRect = button.getBoundingClientRect();
      const swatch = button.querySelector('.swatch');
      const swatchRect = swatch && swatch.getBoundingClientRect();
      const itemWidth = buttonRect.width;
      if (cursorX > 5 && cursorX + itemWidth > width - 5) {
        cursorX = 5;
        cursorY += rowHeight + 7;
      }
      if (swatch && swatchRect) {
        const swatchStyle = window.getComputedStyle(swatch);
        const x = cursorX + swatchRect.left - buttonRect.left;
        const y = cursorY + (rowHeight - swatchRect.height) / 2;
        const swatchAlpha =
          button.classList.contains('is-hidden')
            ? 0.25
            : Number(swatchStyle.opacity) || 1;
        context.save();
        context.globalAlpha = swatchAlpha;
        if (swatch.classList.contains('origin')) {
          context.lineWidth = 1;
          context.setLineDash([2, 2]);
          context.strokeStyle = '#1c7ed6';
          context.beginPath();
          context.moveTo(x, y);
          context.lineTo(x, y + swatchRect.height);
          context.stroke();
          context.setLineDash([]);
          context.fillStyle = '#e8590c';
          context.fillRect(x + 7, y, 2, swatchRect.height);
          context.strokeStyle = '#6741d9';
          context.setLineDash([1.5, 2.5]);
          context.beginPath();
          context.moveTo(x + 15.5, y);
          context.lineTo(x + 15.5, y + swatchRect.height);
          context.stroke();
          context.setLineDash([]);
          context.fillStyle = '#0b7285';
          context.fillRect(x + 21, y, 1, swatchRect.height);
        } else if (swatch.classList.contains('turns')) {
          context.fillStyle = '#0a2463';
          context.fillRect(x, y, 1, swatchRect.height);
          context.strokeStyle = '#0a2463';
          context.setLineDash([2, 2]);
          context.beginPath();
          context.moveTo(x + 7.5, y);
          context.lineTo(x + 7.5, y + swatchRect.height);
          context.stroke();
        } else if (
          swatch.classList.contains('gc-rich') ||
          swatch.classList.contains('at-rich') ||
          swatch.classList.contains('cpg-rich')
        ) {
          context.fillStyle = swatchStyle.backgroundColor;
          context.fillRect(x, y, swatchRect.width, swatchRect.height);
          context.strokeStyle = swatchStyle.borderTopColor;
          context.lineWidth = 1;
          context.strokeRect(x + 0.5, y + 0.5, swatchRect.width - 1, swatchRect.height - 1);
        } else {
          context.fillStyle = swatchStyle.backgroundColor;
          context.fillRect(
            x,
            y + (swatchRect.height - 3) / 2,
            swatchRect.width,
            3
          );
        }
        context.restore();
      }
      const buttonStyle = window.getComputedStyle(button);
      context.fillStyle = buttonStyle.color;
      context.font =
        buttonStyle.fontWeight + ' ' + buttonStyle.fontSize + ' ' +
        buttonStyle.fontFamily;
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      const textX =
        cursorX +
        (swatchRect ? swatchRect.left - buttonRect.left + swatchRect.width + 7 : 5);
      context.fillText(button.textContent.trim(), textX, cursorY + rowHeight / 2);
      cursorX += itemWidth + 22;
      rowHeight = Math.max(18, buttonRect.height);
    }
    context.restore();
  }

  // The origin and V-turn markers are DOM overlays above the plot canvas. Draw
  // only the markers that are visible now, using their actual box geometry and
  // computed styles, so the exported image matches the screen.
  function drawDatabasePlotOverlay(context, area, figure) {
    const wrap = document.querySelector(
      '.db-chart[data-figure="' + figure.index + '"]'
    );
    if (!wrap) return;
    const canvasRect = area.canvas.getBoundingClientRect();
    context.save();
    context.translate(area.x, area.y);
    context.scale(area.pixelRatio, area.pixelRatio);
    for (const marker of wrap.querySelectorAll('.db-origin, .db-v-turn')) {
      const style = visibleStyle(marker);
      if (!style) continue;
      const rect = marker.getBoundingClientRect();
      const x = rect.left - canvasRect.left;
      const top = Math.max(0, rect.top - canvasRect.top);
      const bottom = Math.min(
        canvasRect.height,
        rect.bottom - canvasRect.top
      );
      if (bottom <= top) continue;

      context.save();
      context.globalAlpha = Number(style.opacity) || 1;
      context.strokeStyle = style.borderLeftColor;
      context.lineWidth =
        Number.parseFloat(style.borderLeftWidth) || 1;
      if (style.borderLeftStyle === 'dotted') context.setLineDash([1.5, 3]);
      else if (style.borderLeftStyle === 'dashed') context.setLineDash([5, 4]);
      context.beginPath();
      context.moveTo(x + context.lineWidth / 2, top);
      context.lineTo(x + context.lineWidth / 2, bottom);
      context.stroke();
      context.setLineDash([]);

      if (marker.classList.contains('db-origin')) {
        context.font =
          style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
        context.fillStyle = style.color;
        context.textAlign = 'left';
        context.textBaseline = 'top';
        context.fillText(marker.textContent.trim(), x + 3, 0);
        if (marker.classList.contains('is-predicted')) {
          context.fillStyle = '#7950f2';
          context.beginPath();
          context.arc(x - 0.5, 2.5, 2.5, 0, Math.PI * 2);
          context.fill();
        }
      } else {
        const label = marker.querySelector('.db-v-turn-label');
        const labelStyle = label && visibleStyle(label);
        if (label && labelStyle) {
          const labelRect = label.getBoundingClientRect();
          const left = labelRect.left - canvasRect.left;
          const labelTop = labelRect.top - canvasRect.top;
          roundedRect(
            context,
            left,
            labelTop,
            labelRect.width,
            labelRect.height,
            4
          );
          context.fillStyle = labelStyle.backgroundColor;
          context.fill();
          context.font =
            labelStyle.fontWeight + ' ' + labelStyle.fontSize + ' ' +
            labelStyle.fontFamily;
          context.fillStyle = labelStyle.color;
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText(
            label.textContent.trim(),
            left + labelRect.width / 2,
            labelTop + labelRect.height / 2
          );
        }
      }
      context.restore();
    }
    context.restore();
  }

  // Origin annotations are positions in the molecule, so they are drawn where
  // they fall in the current window. Curated, predicted and deposited
  // candidates share geometry but keep distinct provenance and marker styles.
  function updateOriginMarks() {
    const record = state.accession ? state.records.get(state.accession) : null;
    const curatedTable = record && record.doric ? record.doric.replicons : null;
    const predictedTable =
      record && record.orifinderarch ? record.orifinderarch.replicons : null;
    const annotatedTable =
      record && record.genbankOrigins ? record.genbankOrigins.replicons : null;
    const replicon = state.replicon || (record && record.repliconTable ? record.repliconTable[0] : null);
    const curated =
      curatedTable && replicon
        ? curatedTable.find((item) => item.name === replicon.name)
        : null;
    const predicted =
      predictedTable && replicon
        ? predictedTable.find((item) => item.name === replicon.name)
        : null;
    const annotated =
      annotatedTable && replicon
        ? annotatedTable.find((item) => item.name === replicon.name)
        : null;

    for (const figure of figures) {
      const wrap = document.querySelector('.db-chart[data-figure="' + figure.index + '"]');
      if (!wrap) continue;
      for (const old of wrap.querySelectorAll('.db-origin')) old.remove();
      if (!replicon) continue;
      const sources = [];
      if (curated) {
        const origins = Array.isArray(curated.origins) && curated.origins.length
          ? curated.origins
          : curated.oriC && curated.oriC.length
            ? [{ id: curated.bestId || 'origin', start: curated.oriC[0] + 1, end: curated.oriC[1] }]
            : [];
        if (origins.length) sources.push({ entry: curated, origins, kind: 'curated' });
      }
      if (predicted && Array.isArray(predicted.candidates) && predicted.candidates.length) {
        sources.push({
          entry: predicted,
          origins: predicted.candidates,
          kind: 'predicted'
        });
      }
      if (annotated && Array.isArray(annotated.origins) && annotated.origins.length) {
        sources.push({
          entry: annotated,
          origins: annotated.origins,
          kind: 'annotated'
        });
      }
      if (!sources.length) continue;
      const span = Math.max(1, figure.view.end - figure.view.start);
      const width = wrap.clientWidth;
      const plotWidth = width - AXIS.left - axisRightFor(figure);
      if (plotWidth <= 10) continue;
      sources.forEach(({ entry, origins, kind }) => {
        origins.forEach((origin, index) => {
          const wrapped = origin.end < origin.start;
          const centreLocal = wrapped
            ? ((origin.start - 1 + origin.end + replicon.length) / 2) % replicon.length
            : (origin.start - 1 + origin.end) / 2;
          const coordinateStart = state.rotation ? 0 : replicon.offset;
          const centreBase = state.rotation ? rotatedPosition(centreLocal) : centreLocal;
          const centre = centreBase - ((figure.origin || 0) - coordinateStart);
          const fraction = (centre - figure.view.start) / span;
          if (fraction < 0 || fraction > 1) return;
          const mark = document.createElement('div');
          const isBest = kind === 'curated' && origin.id === entry.bestId;
          const isPrediction = kind === 'predicted';
          const isAnnotated = kind === 'annotated';
          mark.className =
            'db-origin' +
            (isBest ? ' is-best' : '') +
            (isPrediction ? ' is-predicted' : '') +
            (isAnnotated ? ' is-annotated' : '');
          setMarkerPlotRange(mark, wrap);
          mark.dataset.originId = origin.id || '';
          mark.dataset.originSource = kind;
          mark.textContent =
            (isPrediction ? 'P' : isAnnotated ? 'G' : '') + (index + 1);
          mark.hidden = state.markerVisible.origin === false;
          mark.style.left = Math.round(AXIS.left + fraction * plotWidth) + 'px';
          mark.title =
            (isPrediction
              ? 'OriFinderArch prediction · '
              : isAnnotated
                ? 'GenBank/RefSeq rep_origin · '
                : 'DoriC · ') +
            (origin.id || 'origin') +
            (origin.evidenceLevel ? ' · ' + origin.evidenceLevel : '') +
            (origin.comparativeSupport ? ' / ' + origin.comparativeSupport : '') +
            (origin.type ? ' · ' + origin.type : '') +
            (origin.rip ? ' / ' + origin.rip : '') +
            (isAnnotated && entry.host ? ' · host: ' + entry.host : '') +
            (isBest ? ' · best-supported' : '');
          wrap.append(mark);
        });
      });
    }
  }

  function updateVTypeMarks() {
    const figure = figures[0];
    const wrap = document.querySelector('.db-chart[data-figure="0"]');
    const replicon = state.replicon;
    if (!figure || !wrap) return;
    for (const old of wrap.querySelectorAll('.db-v-turn')) old.remove();
    const chromosome = selectedShapeChromosome();
    const data = state.shapeSet;
    if (!chromosome || !replicon || !data || !data.pointSource) return;
    const wanted = String(data.pointReplicon || '').replace(/\.\d+$/, '').toUpperCase();
    if (String(replicon.name || '').replace(/\.\d+$/, '').toUpperCase() !== wanted) return;
    const points = [
      { component: data.pointSource, kind: 'pORI', position: data.pORI },
      { component: data.pointSource, kind: 'pTER', position: data.pTER }
    ].filter((point) => Number.isInteger(point.position));

    const span = Math.max(1, figure.view.end - figure.view.start);
    const plotWidth = wrap.clientWidth - AXIS.left - axisRightFor(figure);
    if (plotWidth <= 10) return;
    points.forEach((point, index) => {
      const globalPosition = replicon.offset + point.position;
      const displayPosition = state.rotation ? rotatedPosition(point.position) : globalPosition;
      const fraction = (displayPosition - figure.view.start) / span;
      if (fraction < 0 || fraction > 1) return;
      const mark = document.createElement('div');
      mark.className = 'db-v-turn is-' + (point.kind === 'pORI' ? 'ori' : 'ter');
      setMarkerPlotRange(mark, wrap);
      mark.hidden = state.markerVisible.turns === false;
      mark.style.left = Math.round(AXIS.left + fraction * plotWidth) + 'px';
      mark.style.setProperty('--label-offset', index * 16 + 'px');
      mark.dataset.component = point.component;
      mark.dataset.kind = point.kind;
      const label = document.createElement('span');
      label.className = 'db-v-turn-label';
      label.textContent = point.kind;
      mark.append(label);
      mark.title =
        point.kind + ' · ' +
        numberFormat.format(point.position + 1) +
        ' bp';
      wrap.append(mark);
    });
  }

  // A genome can be several molecules concatenated. The picker narrows both
  // figures to one of them; the wheel and the drag then work inside that view.
  // The picker lists molecules, never a concatenation: a plot shows one
  // replicon at a time, so there is no "all" entry to choose.
  function fillReplicons(record) {
    const selects = Array.from(document.querySelectorAll('.database-replicon'));
    if (!selects.length) return;
    const table = record.repliconTable && record.repliconTable.length
      ? record.repliconTable
      : [{ name: record.accession, offset: 0, length: record.length, topology: '' }];

    const options = table
      .map(
        (replicon, index) =>
          '<option value="' + index + '">' +
          (table.length > 1 ? index + 1 + '. ' : '') +
          escape(replicon.name || 'unnamed') +
          ' · ' + formatSize(replicon.length) +
          (replicon.topology ? ' · ' + escape(replicon.topology) : '') +
          '</option>'
      )
      .join('');
    for (const select of selects) {
      const field = select.closest('.db-replicon-field');
      if (field) field.hidden = false;
      select.disabled = table.length <= 1;
      select.innerHTML = options;
      select.value = '0';
    }
    selectReplicon(record, 0);
  }

  function selectReplicon(record, index) {
    const table = record.repliconTable && record.repliconTable.length
      ? record.repliconTable
      : [{ name: record.accession, offset: 0, length: record.length, topology: '' }];
    const chosen = table[Math.max(0, Math.min(table.length - 1, Number(index) || 0))];
    syncRepliconSelects(table.indexOf(chosen));
    state.replicon = chosen;
    state.rotation = state.rotations[chosen.name] || null;
    setDatabaseViewBounds();
    updateDatabaseRotation();
  }

  // ------------------------------------------------------------ pointer

  function positionOf(event, canvas, figure) {
    const rect = canvas.getBoundingClientRect();
    const localX = event.clientX - rect.left;
    const plotLeft = AXIS.left;
    const plotRight = Math.max(plotLeft + 1, rect.width - axisRightFor(figure));
    const plotWidth = Math.max(1, plotRight - plotLeft);
    const fraction = (localX - plotLeft) / plotWidth;
    return {
      x: localX,
      width: rect.width,
      plotLeft,
      plotRight,
      fraction: Math.min(1, Math.max(0, fraction)),
      inside: localX >= plotLeft && localX <= plotRight
    };
  }

  function syncMarkerLegend(button) {
    const kind = button.dataset.marker;
    if (kind !== 'origin' && kind !== 'turns') return;
    const visible = state.markerVisible[kind] !== false;
    button.classList.toggle('is-hidden', !visible);
    button.setAttribute('aria-pressed', String(visible));
    button.title = visible
      ? 'Hide ' + (kind === 'origin' ? 'oriC markers' : 'pORI and pTER markers')
      : 'Show ' + (kind === 'origin' ? 'oriC markers' : 'pORI and pTER markers');
  }

  function syncIslandKindLegend(button) {
    const kind = button.dataset.islandBand;
    if (!kind) return;
    const visible = state.islandKindVisible[kind] !== false;
    button.classList.toggle('is-hidden', !visible);
    button.setAttribute('aria-pressed', String(visible));
    button.title = visible ? 'Hide ' + kind + ' bands' : 'Show ' + kind + ' bands';
  }

  function wireLegends() {
    for (const button of document.querySelectorAll('.db-legend-toggle')) {
      if (button.dataset.islandBand) {
        syncIslandKindLegend(button);
        button.addEventListener('click', () => {
          const kind = button.dataset.islandBand;
          state.islandKindVisible[kind] = state.islandKindVisible[kind] === false;
          for (const other of document.querySelectorAll('.db-legend-toggle[data-island-band]')) {
            if (other.dataset.islandBand === kind) syncIslandKindLegend(other);
          }
          for (const figure of figures) {
            if (figure.series.length) {
              paint(figure, $(figure.canvas), withIslands(figure, figure.series));
            }
          }
        });
        continue;
      }
      if (button.dataset.marker) {
        syncMarkerLegend(button);
        button.addEventListener('click', () => {
          const kind = button.dataset.marker;
          state.markerVisible[kind] = state.markerVisible[kind] === false;
          for (const other of document.querySelectorAll(
            '.db-legend-toggle[data-marker="' + kind + '"]'
          )) {
            syncMarkerLegend(other);
          }
          if (kind === 'origin') updateOriginMarks();
          else if (kind === 'turns') updateVTypeMarks();
        });
        continue;
      }
      const list = button.closest('.db-legend');
      const figure = figures[Number(list?.dataset.figure)];
      const component = Number(button.dataset.component);
      const curve = figure?.curves.find((entry) => entry.component === component);
      if (!figure || !curve) continue;
      const sync = () => {
        button.classList.toggle('is-hidden', !curve.visible);
        button.setAttribute('aria-pressed', String(curve.visible));
        button.title = curve.visible ? 'Hide this curve' : 'Show this curve';
      };
      sync();
      button.addEventListener('click', () => {
        curve.visible = !curve.visible;
        sync();
        for (const row of figure.series) {
          if (row.component === component) row.visible = curve.visible;
        }
        if (figure.series.length) paint(figure, $(figure.canvas), withIslands(figure, figure.series));
        else if (state.accession) scheduleDraw(figure, state.accession);
      });
    }
  }

  function wireChart(index) {
    const figure = figures[index];
    const wrap = document.querySelector('.db-chart[data-figure="' + index + '"]');
    if (!wrap || !figure) return;
    const canvas = wrap.querySelector('canvas');
    const line = wrap.querySelector('.db-chart-line');
    const tooltip = $('database-tooltip');

    function selectionOverlay() {
      let overlay = wrap.querySelector('.db-selection');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'db-selection';
        const label = document.createElement('span');
        label.className = 'db-selection-label';
        overlay.append(label);
        wrap.append(overlay);
      }
      return overlay;
    }

    function clearSelectionOverlay() {
      const overlay = wrap.querySelector('.db-selection');
      if (overlay) overlay.remove();
    }

    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      if (!state.accession) return;
      const { fraction, inside } = positionOf(event, canvas, figure);
      if (!inside) return;
      const span = figure.view.end - figure.view.start;
      const anchor = figure.view.start + fraction * span;
      const factor = event.deltaY > 0 ? 1.25 : 0.8;
      const next = Math.max(200, Math.min(totalLength(), span * factor));
      figure.view.start = anchor - fraction * next;
      figure.view.end = figure.view.start + next;
      clampView(figure);
      scheduleDraw(figure, state.accession);
    }, { passive: false });

    canvas.addEventListener('pointerdown', (event) => {
      if (!state.accession || event.button !== 0) return;
      const rect = canvas.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const plotLeft = AXIS.left;
      const plotRight = rect.width - axisRightFor(figure);
      if (!event.shiftKey && (localX < plotLeft || localX > plotRight)) return;
      canvas.setPointerCapture(event.pointerId);
      if (event.shiftKey) {
        figure.drag = {
          mode: 'pan',
          x: event.clientX,
          start: figure.view.start,
          end: figure.view.end
        };
        canvas.classList.add('panning');
      } else {
        figure.drag = { mode: 'select', from: localX, to: localX };
        const overlay = selectionOverlay();
        overlay.style.left = Math.round(localX) + 'px';
        overlay.style.width = '1px';
        overlay.querySelector('.db-selection-label').textContent = 'Select a range';
      }
      line.hidden = true;
      tooltip.hidden = true;
    });

    canvas.addEventListener('pointermove', (event) => {
      const { x, width, plotLeft, plotRight, fraction, inside } = positionOf(
        event,
        canvas,
        figure
      );
      if (figure.drag) {
        if (figure.drag.mode === 'pan') {
          const span = figure.drag.end - figure.drag.start;
          const plotWidth = Math.max(1, width - AXIS.left - axisRightFor(figure));
          const delta = ((figure.drag.x - event.clientX) / plotWidth) * span;
          figure.view.start = figure.drag.start + delta;
          figure.view.end = figure.drag.end + delta;
          clampView(figure);
          scheduleDraw(figure, state.accession);
        } else {
          figure.drag.to = Math.max(plotLeft, Math.min(plotRight, x));
          const from = Math.min(figure.drag.from, figure.drag.to);
          const to = Math.max(figure.drag.from, figure.drag.to);
          const overlay = selectionOverlay();
          overlay.style.left = Math.round(from) + 'px';
          overlay.style.width = Math.max(1, Math.round(to - from)) + 'px';
          const plotWidth = Math.max(1, plotRight - plotLeft);
          const span = figure.view.end - figure.view.start;
          const a = figure.view.start + ((from - plotLeft) / plotWidth) * span;
          const b = figure.view.start + ((to - plotLeft) / plotWidth) * span;
          overlay.querySelector('.db-selection-label').textContent =
            formatDisplayedLocalRange(a - figure.origin, b - figure.origin);
        }
        return;
      }

      if (!inside) {
        line.hidden = true;
        tooltip.hidden = true;
        return;
      }
      line.hidden = false;
      line.style.left = Math.round(x) + 'px';
      showTooltip(figure, event, canvas, wrap, fraction);
    });

    const finish = () => {
      if (!figure.drag) return;
      if (figure.drag.mode === 'select') {
        const width = canvas.getBoundingClientRect().width;
        const plotWidth = Math.max(1, width - AXIS.left - axisRightFor(figure));
        const from = Math.min(figure.drag.from, figure.drag.to);
        const to = Math.max(figure.drag.from, figure.drag.to);
        if (to - from >= 8) {
          const span = figure.view.end - figure.view.start;
          figure.view = {
            start: figure.view.start + ((from - AXIS.left) / plotWidth) * span,
            end: figure.view.start + ((to - AXIS.left) / plotWidth) * span
          };
          clampView(figure);
          scheduleDraw(figure, state.accession);
        }
      }
      figure.drag = null;
      canvas.classList.remove('panning');
      clearSelectionOverlay();
      line.hidden = true;
      tooltip.hidden = true;
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('pointerleave', () => {
      if (figure.drag) return;
      line.hidden = true;
      tooltip.hidden = true;
    });

    canvas.addEventListener('dblclick', (event) => {
      event.preventDefault();
      const bounds = repliconBounds();
      figure.view.start = bounds.start;
      figure.view.end = bounds.end;
      scheduleDraw(figure, state.accession);
    });
  }

  // Chart canvases resize with the page, but the origin and V-turn markers are
  // absolutely positioned HTML elements. Repaint from the retained series and
  // recompute every pixel position before asking for new bins at the new width.
  let chartResizeFrame = 0;
  let chartResizeTimer = 0;

  function resizeDatabaseCharts() {
    cancelAnimationFrame(chartResizeFrame);
    chartResizeFrame = requestAnimationFrame(() => {
      for (const figure of figures) {
        const wrap = document.querySelector(
          '.db-chart[data-figure="' + figure.index + '"]'
        );
        if (!wrap) continue;
        const line = wrap.querySelector('.db-chart-line');
        const selection = wrap.querySelector('.db-selection');
        if (line) line.hidden = true;
        if (selection) selection.remove();
        if (figure.series.length) {
          paint(figure, $(figure.canvas), withIslands(figure, figure.series));
        }
      }
      updateOriginMarks();
      updateVTypeMarks();
      if (state.accession) {
        clearTimeout(chartResizeTimer);
        chartResizeTimer = window.setTimeout(() => drawAll(state.accession), 140);
      }
    });
  }

  function watchChartResize() {
    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(resizeDatabaseCharts);
      for (const chart of document.querySelectorAll('.db-chart')) {
        observer.observe(chart);
      }
    } else {
      window.addEventListener('resize', resizeDatabaseCharts);
    }
  }

  function showTooltip(figure, event, canvas, wrap, fraction) {
    const tooltip = $('database-tooltip');
    const rows = figure.series.filter((row) => row.visible !== false);
    if (!rows.length) return;
    const data = rows[0].data;
    if (!data || !data.columns) return;

    const index = Math.min(data.columns - 1, Math.max(0, Math.round(fraction * (data.columns - 1))));
    const localPosition =
      Math.round(data.start + (index / Math.max(1, data.columns - 1)) * (data.end - data.start)) -
      (figure.origin || 0);
    const position = displayedLocalPosition(localPosition);
    const names = [
      'RY',
      'MK',
      'GC Profile',
      'AT',
      'GC',
      'CDS Skew',
      'CpG Profile',
      'Segment GC content'
    ];
    const lines = [];

    for (const row of rows) {
      const value = (row.flip ? -1 : 1) * row.data.sample[index];
      const name = names[row.component] || '?';
      const display = row.unit === 'percent'
        ? value.toFixed(1) + '%'
        : Math.round(value).toLocaleString();
      lines.push(
        '<div class="row"><span class="key">' + name + '</span><b>' +
        display + '</b></div>'
      );
    }

    tooltip.innerHTML =
      '<div class="row"><span class="key">position</span><b>' +
      numberFormat.format(position) + ' bp</b></div>' +
      (figure.originName
        ? '<div class="row"><span class="key">sequence</span><b>' +
          escape(figure.originName) + '</b></div>'
        : '') +
      lines.join('');
    tooltip.hidden = false;

    const tooltipRect = tooltip.getBoundingClientRect();
    const host = tooltip.offsetParent || wrap.parentElement;
    const hostRect = host.getBoundingClientRect();
    const pointerX = event.clientX - hostRect.left;
    const pointerY = event.clientY - hostRect.top;
    const gap = 14;
    let left = pointerX + gap;
    let top = pointerY + gap;
    if (left + tooltipRect.width > hostRect.width - 4) {
      left = pointerX - tooltipRect.width - gap;
    }
    if (top + tooltipRect.height > hostRect.height - 4) {
      top = pointerY - tooltipRect.height - gap;
    }
    left = Math.max(4, Math.min(hostRect.width - tooltipRect.width - 4, left));
    top = Math.max(4, Math.min(hostRect.height - tooltipRect.height - 4, top));
    tooltip.style.left = Math.round(left) + 'px';
    tooltip.style.top = Math.round(top) + 'px';
  }

  // -------------------------------------------------------------- axes

  const AXIS = { left: 64, right: 16, top: 12, bottom: 42 };
  const SECONDARY_AXIS_TITLE_OFFSET = 45;

  // a step near `target` divisions that is a round number
  function niceStep(span, target) {
    if (!(span > 0)) return 1;
    const raw = span / target;
    const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / magnitude;
    const factor = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    return factor * magnitude;
  }

  function formatBp(value) {
    const size = Math.abs(value);
    if (size >= 1e6) {
      const scaled = value / 1e6;
      return (Number.isInteger(scaled) ? scaled.toFixed(0) : scaled.toFixed(1)) + ' Mb';
    }
    if (size >= 1e3) {
      const scaled = value / 1e3;
      return (Number.isInteger(scaled) ? scaled.toFixed(0) : scaled.toFixed(1)) + ' kb';
    }
    return String(Math.round(value)) + ' bp';
  }

  function axisTitleFor(figure) {
    if (figure.canvas === 'database-canvas') return 'disparity';
    if (figure.canvas === 'database-cpg-canvas') return 'CpG Profile';
    return 'GC Profile';
  }

  // all the curves of one figure share its axes
  // The islands belong to the figure that draws the primed curve, and only while
  // the window on screen belongs to the molecule they describe.
  function withIslands(figure, results) {
    const set =
      figure.canvas === 'database-ws-canvas'
        ? state.islandSet
        : figure.canvas === 'database-cpg-canvas'
          ? state.cpgIslandSet
          : null;
    if (!set) return results;
    const replicon = state.replicon;
    const wanted = replicon && replicon.name ? replicon.name : '';
    if (set.replicon && wanted && set.replicon !== wanted) return results;
    const origin = figure.origin || 0;
    return results.map((curve) => ({
      ...curve,
      bands: curve.segmentGc
        ? []
        : (set.islands || [])
            .filter((island) => state.islandKindVisible[island.kind] !== false)
            .flatMap((island) =>
              displayRangesForLocal(island.start, island.end).map(([start, end]) => ({
                start: start + origin,
                end: end + origin,
                kind: island.kind || ''
              }))
            )
    }));
  }

  function paint(figure, canvas, curves) {
    const ratio = window.ZCurveExports?.pixelRatio
      ? window.ZCurveExports.pixelRatio()
      : window.devicePixelRatio || 1;
    const width = Math.floor(canvas.clientWidth || 900);
    // the logical height comes from the layout, never from canvas.height: that
    // attribute is in device pixels and was doubling on every redraw
    const height = Math.floor(canvas.clientHeight || canvas.height / ratio || 260);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const visibleCurves = curves.filter((curve) => curve.visible !== false);
    if (!visibleCurves.length) {
      ctx.fillStyle = '#868e96';
      ctx.font = '13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('All curves are hidden. Click a legend item to show one.', width / 2, height / 2);
      return;
    }

    // a flipped curve is drawn negated, extremes included
    const independentCurves = visibleCurves.filter(
      (curve) => curve.component >= 5 && curve.independent !== false
    );
    const compositionCurves = visibleCurves.filter(
      (curve) => curve.component < 5 || curve.independent === false
    );
    let low = Infinity;
    let high = -Infinity;
    for (const curve of compositionCurves) {
      const sign = curve.flip ? -1 : 1;
      low = Math.min(low, sign * curve.data.stats.min, sign * curve.data.stats.max);
      high = Math.max(high, sign * curve.data.stats.min, sign * curve.data.stats.max);
    }
    if (!Number.isFinite(low) || !Number.isFinite(high)) {
      low = 0;
      high = 1;
    }
    if (high === low) {
      high = low + 1;
    }
    let independentLow = Infinity;
    let independentHigh = -Infinity;
    for (const curve of independentCurves) {
      const sign = curve.flip ? -1 : 1;
      independentLow = Math.min(
        independentLow,
        sign * curve.data.stats.min,
        sign * curve.data.stats.max
      );
      independentHigh = Math.max(
        independentHigh,
        sign * curve.data.stats.min,
        sign * curve.data.stats.max
      );
    }
    if (!Number.isFinite(independentLow) || !Number.isFinite(independentHigh)) {
      independentLow = 0;
      independentHigh = 1;
    }
    if (independentHigh === independentLow) independentHigh = independentLow + 1;
    const independentColour = independentCurves[0]?.colour || '#495057';

    const plotLeft = AXIS.left;
    const plotTop = AXIS.top;
    const axisRight = axisRightFor(figure);
    const plotWidth = width - AXIS.left - axisRight;
    const plotHeight = height - AXIS.top - AXIS.bottom;
    if (plotWidth <= 10 || plotHeight <= 10) return;

    const first = curves[0].data;
    const baseStart = first.start;
    const baseEnd = first.end;
    const xOfBase = (base) =>
      plotLeft + ((base - baseStart) / Math.max(1, baseEnd - baseStart)) * plotWidth;
    const yOf = (value) => plotTop + plotHeight - ((value - low) / (high - low)) * plotHeight;
    const yOfIndependent = (value) =>
      plotTop + plotHeight -
      ((value - independentLow) / (independentHigh - independentLow)) * plotHeight;

    // ---- the islands, as bands under the curve they were found in
    for (const curve of visibleCurves) {
      if (!curve.bands || !curve.bands.length) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(plotLeft, plotTop, plotWidth, plotHeight);
      ctx.clip();
      for (const band of curve.bands) {
        const from = Math.max(band.start, baseStart);
        const to = Math.min(band.end, baseEnd);
        if (to <= from) continue;
        // GC-rich in violet, AT-rich in green, matching the table's tags
        ctx.fillStyle =
          band.kind === 'GC-rich'
            ? 'rgba(121, 80, 242, 0.12)'
            : band.kind === 'CpG-rich'
              ? 'rgba(12, 133, 153, 0.13)'
              : 'rgba(47, 158, 68, 0.13)';
        ctx.fillRect(xOfBase(from), plotTop, Math.max(1, xOfBase(to) - xOfBase(from)), plotHeight);
      }
      ctx.restore();
    }

    // ---- grid
    const yStep = niceStep(high - low, 6);
    const yFirst = Math.ceil(low / yStep) * yStep;
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#f1f3f5';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#868e96';
    ctx.textAlign = 'right';
    for (let value = yFirst; value <= high + yStep / 2; value += yStep) {
      const y = Math.round(yOf(value)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(plotLeft, y);
      ctx.lineTo(plotLeft + plotWidth, y);
      ctx.stroke();
      ctx.fillText(numberFormat.format(Math.round(value)), plotLeft - 8, y);
    }

    if (independentCurves.length) {
      const independentStep = niceStep(independentHigh - independentLow, 6);
      const independentFirst = Math.ceil(independentLow / independentStep) * independentStep;
      const independentLabel = (value) =>
        independentStep < 1
          ? value.toFixed(1)
          : numberFormat.format(Math.round(value));
      ctx.textAlign = 'left';
      ctx.fillStyle = independentColour;
      for (
        let value = independentFirst;
        value <= independentHigh + independentStep / 2;
        value += independentStep
      ) {
        const y = Math.round(yOfIndependent(value)) + 0.5;
        ctx.strokeStyle = independentColour;
        ctx.beginPath();
        ctx.moveTo(plotLeft + plotWidth, y);
        ctx.lineTo(plotLeft + plotWidth + 5, y);
        ctx.stroke();
        ctx.fillText(independentLabel(value), plotLeft + plotWidth + 9, y);
      }
    }

    const origin = figure.origin || 0;
    // ticks are chosen in the coordinate the labels show, so a replicon view
    // starts at 0 instead of at its offset in the concatenation
    const localStart = baseStart - origin;
    const localEnd = baseEnd - origin;
    const xStep = niceStep(localEnd - localStart, Math.max(3, Math.floor(plotWidth / 110)));
    const xFirst = Math.ceil(localStart / xStep) * xStep;
    const xTicks = [];
    for (let local = xFirst; local <= localEnd; local += xStep) xTicks.push(local);
    if (state.rotation) {
      const boundary = (rotationLength() - state.rotation.offset) % rotationLength();
      if (boundary > localStart && boundary < localEnd) {
        xTicks.push(boundary);
        xTicks.sort((left, right) => left - right);
      }
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const local of xTicks) {
      const x = Math.round(xOfBase(local + origin)) + 0.5;
      ctx.strokeStyle = '#f8f9fa';
      ctx.beginPath();
      ctx.moveTo(x, plotTop);
      ctx.lineTo(x, plotTop + plotHeight);
      ctx.stroke();
      ctx.strokeStyle = '#ced4da';
      ctx.beginPath();
      ctx.moveTo(x, plotTop + plotHeight);
      ctx.lineTo(x, plotTop + plotHeight + 4);
      ctx.stroke();
      const label = formatBp(displayedLocalPosition(local));
      const half = ctx.measureText(label).width / 2;
      const textX = Math.min(plotLeft + plotWidth - half, Math.max(plotLeft + half, x));
      ctx.fillText(label, textX, plotTop + plotHeight + 7);
    }

    // ---- zero line, which is where the curves cross
    if (compositionCurves.length && low < 0 && high > 0) {
      ctx.strokeStyle = '#e9ecef';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotLeft, Math.round(yOf(0)) + 0.5);
      ctx.lineTo(plotLeft + plotWidth, Math.round(yOf(0)) + 0.5);
      ctx.stroke();
    }
    if (independentCurves.length && independentLow < 0 && independentHigh > 0) {
      ctx.strokeStyle = independentColour + '66';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(plotLeft, Math.round(yOfIndependent(0)) + 0.5);
      ctx.lineTo(plotLeft + plotWidth, Math.round(yOfIndependent(0)) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // ---- the curves, with the N runs shaded underneath: the cumulative sums
    // do not move across a gap, so a flat stretch needs to be explained
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop, plotWidth, plotHeight);
    ctx.clip();

    if (state.gaps && state.gaps.length) {
      ctx.fillStyle = 'rgba(134, 142, 150, 0.18)';
      for (const [gapStart, gapEnd] of state.gaps) {
        for (const [rawFrom, rawTo] of displayRangesForAssembly(gapStart, gapEnd + 1)) {
          if (rawTo < baseStart || rawFrom > baseEnd) continue;
          const from = Math.max(rawFrom, baseStart);
          const to = Math.min(rawTo, baseEnd);
          const left = xOfBase(from);
          const right = xOfBase(to);
          ctx.fillRect(left, plotTop, Math.max(1, right - left), plotHeight);
        }
      }
    }

    for (const curve of visibleCurves) {
      const data = curve.data;
      const sign = curve.flip ? -1 : 1;
      const valueY =
        curve.component >= 5 && curve.independent !== false
          ? yOfIndependent
          : yOf;
      const x = (index) =>
        plotLeft + (index * plotWidth) / Math.max(1, data.columns - 1);

      // the spread inside a column, drawn as one hairline per column the way the
      // plotter does it: a solid envelope instead of a washed-out fill
      ctx.strokeStyle = curve.colour + '4d';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < data.columns; i++) {
        const px = Math.round(x(i)) + 0.5;
        ctx.moveTo(px, valueY(sign * data.max[i]));
        ctx.lineTo(px, valueY(sign * data.min[i]));
      }
      ctx.stroke();

      ctx.strokeStyle = curve.colour;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < data.columns; i++) {
        const px = x(i);
        const py = valueY(sign * data.sample[i]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();

    // ---- the frame
    ctx.strokeStyle = '#dee2e6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft + 0.5, plotTop);
    ctx.lineTo(plotLeft + 0.5, plotTop + plotHeight + 0.5);
    ctx.lineTo(plotLeft + plotWidth, plotTop + plotHeight + 0.5);
    if (independentCurves.length) {
      ctx.moveTo(plotLeft + plotWidth + 0.5, plotTop);
      ctx.lineTo(plotLeft + plotWidth + 0.5, plotTop + plotHeight + 0.5);
    }
    ctx.stroke();

    // ---- titles
    ctx.fillStyle = '#868e96';
    ctx.font = '11.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(
      figure.originName
        ? (state.rotation ? 'Original position in ' : 'Position in ') +
          figure.originName + ' (bp)'
        : (state.rotation ? 'Original position (bp)' : 'Position (bp)'),
      plotLeft + plotWidth / 2,
      height - 6
    );

    ctx.save();
    ctx.translate(13, plotTop + plotHeight / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (compositionCurves.length) ctx.fillText(axisTitleFor(figure), 0, 0);
    ctx.restore();
    if (independentCurves.length) {
      ctx.save();
      ctx.translate(
        plotLeft + plotWidth + SECONDARY_AXIS_TITLE_OFFSET,
        plotTop + plotHeight / 2
      );
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = independentColour;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(independentAxisTitle(figure), 0, 0);
      ctx.restore();
    }

    // the visible window, top right
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = '#adb5bd';
    ctx.fillText(
      formatDisplayedLocalRange(baseStart - origin, baseEnd - origin) +
        (figure.originName ? '' : ' of ' + formatBp(totalLength())),
      plotLeft + plotWidth,
      plotTop + 2
    );
  }

  // ------------------------------------------------------------ to plotter

  function decodePacked(buffer, length, gaps) {
    const bytes = new Uint8Array(buffer);
    const codes = 'ACGT';
    const out = new Array(length);
    let gapIndex = 0;
    let packed = 0;
    for (let position = 0; position < length; position++) {
      if (gapIndex < gaps.length && position > gaps[gapIndex][1]) gapIndex++;
      if (gapIndex < gaps.length && position >= gaps[gapIndex][0]) {
        out[position] = 'N';
        continue;
      }
      const byte = bytes[packed >> 2];
      out[position] = codes[(byte >> (6 - 2 * (packed & 3))) & 3];
      packed++;
    }
    return out.join('');
  }

  function plotterOrigin(origin, length, source, details = {}) {
    const rawStart = Number(origin.start);
    const rawEnd = Number(origin.end);
    if (!Number.isInteger(rawStart) || !Number.isInteger(rawEnd)) return null;
    const start = Math.max(0, rawStart - 1);
    let end = rawEnd;
    if (end < start) end += length;
    end = Math.min(Math.max(start + 1, end), length + start + 1);
    const segments = end > length
      ? [[start, length], [0, end - length].filter((value) => value > 0)]
      : [[start, end]];
    return {
      ...details,
      source,
      start,
      end,
      position: length ? ((start + (end - start) / 2) % length + length) % length : 0,
      segments: segments.filter(([from, to]) => to > from),
      wraps: end > length
    };
  }

  function plotterOriginsFor(record, replicon) {
    const origins = [];
    const curated = record.doric?.replicons?.find((entry) => entry.name === replicon.name);
    if (curated) {
      const values = curated.origins?.length
        ? curated.origins
        : curated.oriC?.length
          ? [{
              id: curated.bestId || 'DoriC',
              start: curated.oriC[0] + 1,
              end: curated.oriC[1]
            }]
          : [];
      for (const origin of values) {
        const normalized = plotterOrigin(origin, replicon.length, 'doric', {
          id: origin.id || 'DoriC',
          label: origin.id || 'DoriC',
          best: origin.id === curated.bestId,
          evidenceLevel: origin.evidenceLevel || '',
          comparativeSupport: origin.comparativeSupport || ''
        });
        if (normalized) origins.push(normalized);
      }
    }

    const predicted = record.orifinderarch?.replicons?.find(
      (entry) => entry.name === replicon.name
    );
    for (const candidate of predicted?.candidates || []) {
      const normalized = plotterOrigin(candidate, replicon.length, 'orifinderarch', {
        id: candidate.id || 'OriFinderArch',
        label: candidate.type || 'OriFinderArch',
        type: candidate.type || '',
        rip: candidate.rip || ''
      });
      if (normalized) origins.push(normalized);
    }

    const annotated = record.genbankOrigins?.replicons?.find(
      (entry) => entry.name === replicon.name
    );
    for (const origin of annotated?.origins || []) {
      const normalized = plotterOrigin(origin, replicon.length, 'genbank', {
        id: origin.id || 'rep_origin',
        label: 'rep_origin',
        host: annotated.host || ''
      });
      if (normalized) origins.push(normalized);
    }
    return origins;
  }

  async function openInPlotter() {
    const accession = state.accession;
    const record = state.records.get(accession);
    if (!record) return;
    if (!isComplete(record)) {
      $('database-hint').textContent = 'This genome is still loading';
      return;
    }

    if (record.length > PLOTTER_LIMIT) {
      $('database-hint').textContent =
        'This genome is ' + formatSize(record.length) +
        ', too large to hold in the page; the curve above is drawn on the server';
      return;
    }

    for (const button of document.querySelectorAll('[data-db-action="open"]')) {
      button.disabled = true;
    }
    $('database-hint').textContent = 'Loading ' + formatSize(record.length) + '…';
    try {
      const [sequenceResponse, featuresResponse] = await Promise.all([
        fetch('api/database/sequence/' + encodeURIComponent(accession)),
        fetch('api/database/features/' + encodeURIComponent(accession))
      ]);
      if (!sequenceResponse.ok) throw new Error('Sequence request failed');

      const buffer = await sequenceResponse.arrayBuffer();
      const view = new DataView(buffer);
      const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
      if (magic !== 'ZCS1') throw new Error('unexpected sequence payload');
      const length = view.getUint32(4, true);
      const gapCount = view.getUint32(8, true);
      const gaps = [];
      for (let i = 0; i < gapCount; i++) {
        gaps.push([view.getUint32(12 + i * 8, true), view.getUint32(16 + i * 8, true)]);
      }
      const whole = decodePacked(buffer.slice(12 + gapCount * 8), length, gaps);
      const chosen = state.replicon || { name: accession, offset: 0, length: record.length };
      const from = chosen.offset;
      const to = Math.min(whole.length, chosen.offset + chosen.length);
      const sequence = whole.slice(from, to);

      // features are in concatenated coordinates; keep the ones inside this
      // molecule and shift them to start at zero
      const raw = featuresResponse.ok ? (await featuresResponse.json()).features : [];
      const features = raw
        .filter((feature) => feature.start >= from && feature.end <= to)
        .map((feature) => ({
          ...feature,
          start: feature.start - from,
          end: feature.end - from,
          segments: Array.isArray(feature.segments)
            ? feature.segments.map(([a, b]) => [a - from, b - from])
            : undefined
        }));
      const origins = plotterOriginsFor(record, chosen);
      for (const origin of origins.filter((entry) => entry.source === 'genbank')) {
        features.push({
          type: 'rep_origin',
          start: origin.start,
          end: origin.end,
          strand: 1,
          label: 'rep_origin',
          coding: false,
          wraps: origin.wraps,
          segments: origin.segments
        });
      }

      const opened = {
        accession,
        name: record.organism + (chosen.name && chosen.name !== accession ? ' · ' + chosen.name : ''),
        organism: record.organism,
        topology: chosen.topology || '',
        molecule: chosen.molecule || 'DNA',
        sequence,
        features,
        origins
      };
      $('database-hint').textContent = 'Opening in the plotter…';
      window.openDatabaseGenome(
        state.rotation
          ? window.ZCurveRotation.rotateRecord(opened, state.rotation.offset)
          : opened
      );
    } catch (error) {
      $('database-hint').textContent = 'Could not load: ' + error.message;
    } finally {
      for (const button of document.querySelectorAll('[data-db-action="open"]')) {
        button.disabled = false;
      }
    }
  }

  // ---------------------------------------------------------------- wiring

  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#database')) return;
    if (!state.booted) boot();
    else if (state.ready) route();
  });

  function start() {
    if (location.hash.startsWith('#database')) boot();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
