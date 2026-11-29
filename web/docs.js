'use strict';

// The Documentation view: the Markdown the repository keeps, rendered by
// build/make-docs.js into docs.json and shown beside its own contents.

(() => {
  let pages = null;
  let current = '';
  let headings = [];
  let scrollFrame = 0;

  function escape(text) {
    return String(text).replace(/[&<>"]/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;'
    })[character]);
  }

  async function load() {
    if (!pages) {
      const response = await fetch('docs.json');
      if (!response.ok) throw new Error('The documentation could not be loaded');
      pages = await response.json();
    }
    return pages;
  }

  function sectionLinks(page) {
    return page.headings
      .filter((heading) => heading.level === 2)
      .map(
        (heading) =>
          '<a class="docs-nav-sub" href="#docs/' + page.slug + '/' + heading.id +
          '" data-anchor="' + escape(heading.id) + '">' + escape(heading.text) + '</a>'
      )
      .join('');
  }

  function navMarkup(list, active) {
    const groups = list
      .map((page) => {
        const open = page.slug === active;
        return (
          '<div class="docs-nav-group' + (open ? ' open' : '') + '">' +
            '<a class="docs-nav-page" href="#docs/' + page.slug + '"' +
              (open ? ' aria-current="page"' : '') + '>' + escape(page.title) + '</a>' +
            (open
              ? '<div class="docs-nav-subtitle">On this page</div>' + sectionLinks(page)
              : '') +
          '</div>'
        );
      })
      .join('');
    return (
      '<div class="docs-nav-title"><span>Documentation</span><em>' +
        list.length + ' guides</em></div>' + groups
    );
  }

  function pagerMarkup(list, index) {
    const previous = list[index - 1];
    const next = list[index + 1];
    return (
      '<nav class="docs-pager" aria-label="Previous and next guide">' +
        (previous
          ? '<a class="docs-pager-link previous" href="#docs/' + previous.slug + '">' +
            '<small>Previous</small><span>‹ ' + escape(previous.title) + '</span></a>'
          : '<span></span>') +
        (next
          ? '<a class="docs-pager-link next" href="#docs/' + next.slug + '">' +
            '<small>Next</small><span>' + escape(next.title) + ' ›</span></a>'
          : '<span></span>') +
      '</nav>'
    );
  }

  function articleMarkup(list, page, index) {
    return (
      '<header class="docs-page-header">' +
        '<span class="docs-page-index">Guide ' + (index + 1) + ' of ' + list.length + '</span>' +
        '<h1>' + escape(page.title) + '</h1>' +
        '<p>' + escape(page.description || '') + '</p>' +
      '</header>' +
      '<div class="docs-content">' + page.html + '</div>' +
      pagerMarkup(list, index)
    );
  }

  function setActive(id) {
    const nav = document.getElementById('docs-nav');
    if (!nav) return;
    for (const link of nav.querySelectorAll('[data-anchor]')) {
      const active = link.dataset.anchor === id;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }

  function updateActive() {
    scrollFrame = 0;
    const view = document.getElementById('view-docs');
    if (!view || view.hidden || !headings.length) return;
    let active = headings[0].id;
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= 120) active = heading.id;
      else break;
    }
    setActive(active);
  }

  function scheduleActive() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateActive);
  }

  async function show(slug, anchor) {
    const list = await load().catch((error) => {
      const article = document.getElementById('docs-page');
      if (article) article.innerHTML = '<p class="docs-error">' + escape(error.message) + '</p>';
      return null;
    });
    if (!list || !list.length) return;

    const wanted = slug && list.some((page) => page.slug === slug) ? slug : list[0].slug;
    const index = list.findIndex((candidate) => candidate.slug === wanted);
    const page = list[index];
    const nav = document.getElementById('docs-nav');
    const article = document.getElementById('docs-page');
    if (!nav || !article) return;

    const changed = wanted !== current;
    if (changed) {
      current = wanted;
      nav.innerHTML = navMarkup(list, wanted);
      article.innerHTML = articleMarkup(list, page, index);
      headings = [
        ...article.querySelectorAll(
          '.docs-content h2[id], .docs-content h3[id], .docs-content h4[id]'
        )
      ];
      if (!anchor) {
        article.scrollTop = 0;
        window.scrollTo(0, 0);
      }
    }

    if (anchor) {
      let id = anchor;
      try {
        id = decodeURIComponent(anchor);
      } catch {
        // keep an already decoded anchor
      }
      const target = document.getElementById(id);
      if (target) {
        requestAnimationFrame(() => {
          target.scrollIntoView({ behavior: changed ? 'auto' : 'smooth', block: 'start' });
          setActive(target.id);
        });
      }
    } else {
      updateActive();
    }
  }

  function bind() {
    const nav = document.getElementById('docs-nav');
    if (!nav) return;
    nav.addEventListener('click', (event) => {
      const link = event.target.closest('[data-anchor]');
      if (!link) return;
      const target = document.getElementById(link.dataset.anchor);
      if (!target) return;
      event.preventDefault();
      setActive(target.id);
      history.replaceState(null, '', '#docs/' + current + '/' + target.id);
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    window.addEventListener('scroll', scheduleActive, { passive: true });
  }

  window.Docs = { show };
  bind();
})();
