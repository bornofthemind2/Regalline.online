'use strict';

const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { SECTIONS, INFO_PAGES } = require('../content/pages');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
const MENU = [
  ...SECTIONS.map((s) => ({
    key: s.key,
    label: s.label,
    href: `/${s.key}`,
    children: [
      ...s.children.map((c) => ({ href: `/${s.key}/${c.slug}`, label: c.label })),
      ...(s.extraLinks || []),
    ],
    all: { href: `/${s.key}`, label: `All ${s.label}` },
  })),
  {
    key: 'about',
    label: 'About',
    href: '/about',
    children: [
      { href: '/about', label: 'About Us' },
      { href: '/process', label: 'Our Process' },
      { href: '/warranty', label: 'Our Warranty' },
      { href: '/faq', label: 'FAQ' },
    ],
  },
  {
    key: 'contact',
    label: 'Contact',
    href: '/contact',
    children: [
      { href: '/contact', label: 'Contact Us' },
      { href: '/book', label: 'Book a Consultation' },
      { href: '/book?appointmentType=inspection', label: 'Schedule an Inspection' },
      { href: '/quote', label: 'Get a Quote' },
      { href: '/permits#request', label: 'Request Permit Help' },
    ],
  },
];

const CARET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';

function renderNav(currentSection, currentPath) {
  return MENU.map((item, i) => {
    const links = item.children
      .map((c) => `<li><a href="${c.href}"${c.href === currentPath ? ' aria-current="page"' : ''}>${escapeHtml(c.label)}</a></li>`)
      .join('');
    const all = item.all ? `<li class="submenu-all"><a href="${item.all.href}">${escapeHtml(item.all.label)} →</a></li>` : '';
    return `<div class="nav-item${item.key === currentSection ? ' current' : ''}">
        <a class="nav-link" href="${item.href}">${escapeHtml(item.label)}</a>
        <button class="sub-toggle" type="button" aria-expanded="false" aria-controls="submenu-${i}" aria-label="Show ${escapeHtml(item.label)} pages">${CARET}</button>
        <ul class="submenu" id="submenu-${i}">${links}${all}</ul>
      </div>`;
  }).join('\n      ');
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
const partialCache = new Map();
function partial(name) {
  if (process.env.NODE_ENV === 'production' && partialCache.has(name)) return partialCache.get(name);
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'partials', `${name}.html`), 'utf8');
  partialCache.set(name, html);
  return html;
}

// Cache-busting: add a content hash to CSS/JS URLs so browsers and Cloudflare
// always fetch the current files after a deploy instead of a stale cached copy.
const assetVersion = (file) => crypto.createHash('sha1').update(fs.readFileSync(path.join(PUBLIC_DIR, file))).digest('hex').slice(0, 10);
const ASSET_VERSIONS = { '/css/styles.css': assetVersion('css/styles.css'), '/js/main.js': assetVersion('js/main.js') };
const versionAssets = (html) =>
  html.replace(/(["'])(\/css\/styles\.css|\/js\/main\.js)\1/g, (m, q, url) => `${q}${url}?v=${ASSET_VERSIONS[url]}${q}`);

function fillTemplate(html, business, { section, currentPath }) {
  for (const p of ['head', 'header', 'footer']) html = html.replace(`<!--#${p}-->`, partial(p));
  html = versionAssets(html);
  html = html.replace('{{{NAV}}}', renderNav(section, currentPath));
  return html.replace(/\{\{(\w+)\}\}/g, (m, key) => (key in business ? escapeHtml(business[key]) : m));
}

function layout(business, { title, description, section, currentPath, body, noindex }) {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | Regalline Solutions</title>
  <meta name="description" content="${escapeHtml(description || '')}">
  ${noindex ? '<meta name="robots" content="noindex">' : ''}
  <!--#head-->
</head>
<body>
<!--#header-->
<main id="main">
${body}
</main>
<!--#footer-->
</body>
</html>`;
  return fillTemplate(html, business, { section, currentPath });
}

const pageHero = (crumbs, title, lead) => `
  <section class="page-hero">
    <div class="container">
      <div class="breadcrumbs">${crumbs.map(([href, label]) => (href ? `<a href="${href}">${escapeHtml(label)}</a>` : escapeHtml(label))).join(' / ')}</div>
      <h1>${escapeHtml(title)}</h1>
      ${lead ? `<p class="lead">${escapeHtml(lead)}</p>` : ''}
    </div>
  </section>`;

const ctaBand = (heading, text, quoteType) => `
  <section class="section">
    <div class="container">
      <div class="cta-band reveal">
        <div><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(text)}</p></div>
        <div class="actions">
          <a class="btn btn-navy" href="/book">Book Free Consultation</a>
          <a class="btn btn-outline" href="/quote${quoteType ? `?projectType=${quoteType}` : ''}">Get an Estimate</a>
        </div>
      </div>
    </div>
  </section>`;

const faqBlock = (faq) =>
  faq && faq.length
    ? `<div class="faq">${faq.map((f) => `<details><summary>${escapeHtml(f.q)}</summary><p>${escapeHtml(f.a)}</p></details>`).join('')}</div>`
    : '';

// ---------------------------------------------------------------------------
// Page renderers
// ---------------------------------------------------------------------------
function renderSectionHub(business, section) {
  const cards = section.children
    .map(
      (c) => `<article class="card reveal">
          <h3>${escapeHtml(c.label)}</h3>
          <p>${escapeHtml(c.lead)}</p>
          <a class="card-link" href="/${section.key}/${c.slug}">Learn more →</a>
        </article>`
    )
    .join('');
  const extra = (section.extraLinks || [])
    .map((l) => `<article class="card reveal"><h3>${escapeHtml(l.label)}</h3><p>We prepare, file and close out permits as your licensed contractor of record.</p><a class="card-link" href="${l.href}">Learn more →</a></article>`)
    .join('');
  const body = `${pageHero([['/', 'Home'], [null, section.label]], section.title, section.lead)}
  <section class="section">
    <div class="container">
      <div class="grid grid-3">${cards}${extra}</div>
    </div>
  </section>
  ${ctaBand('Ready to talk about your project?', 'Book a free consultation and receive a detailed, written quote.', '')}`;
  return layout(business, { title: section.title, description: section.description, section: section.key, currentPath: `/${section.key}`, body });
}

function renderServicePage(business, section, page) {
  const pagePath = `/${section.key}/${page.slug}`;
  const siblings = section.children
    .map((c) => `<li><a href="/${section.key}/${c.slug}"${c.slug === page.slug ? ' aria-current="page"' : ''}>${escapeHtml(c.label)}</a></li>`)
    .concat((section.extraLinks || []).map((l) => `<li><a href="${l.href}">${escapeHtml(l.label)}</a></li>`))
    .join('');
  const body = `${pageHero([['/', 'Home'], [`/${section.key}`, section.label], [null, page.label]], page.title, page.lead)}
  <section class="section">
    <div class="container form-layout">
      <div>
        ${page.intro.map((p, i) => `<p${i === 0 ? ' class="lead" style="color:var(--ink)"' : ''}>${escapeHtml(p)}</p>`).join('\n        ')}
        <h2 class="mt-4">What’s included</h2>
        <ul class="check-list">${page.includes.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
        <div class="grid highlights mt-4">
          ${page.highlights.map((h) => `<div class="card reveal"><h3>${escapeHtml(h.h)}</h3><p class="mb-0">${escapeHtml(h.p)}</p></div>`).join('')}
        </div>
        ${page.faq ? `<h2 class="mt-4">Common questions</h2>${faqBlock(page.faq)}` : ''}
      </div>
      <aside>
        <div class="side-card dark">
          <h3>Start your ${escapeHtml(page.label.toLowerCase())} project</h3>
          <p>Free in-home consultation and a written, itemized quote.</p>
          <p><a class="btn btn-gold btn-block" href="/book">Book Consultation</a></p>
          <p class="mb-0"><a class="btn btn-outline-light btn-block" href="/quote?projectType=${page.quote}">Instant Estimate</a></p>
        </div>
        <div class="side-card side-nav">
          <h3>${escapeHtml(section.label)}</h3>
          <ul>${siblings}</ul>
        </div>
        <div class="side-card">
          <h3>Questions?</h3>
          <div class="contact-line"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg><a href="tel:{{PHONE_LINK}}">{{PHONE}}</a></div>
          <div class="contact-line"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg><a href="mailto:{{EMAIL}}">{{EMAIL}}</a></div>
        </div>
      </aside>
    </div>
  </section>
  ${ctaBand(`Let’s plan your ${page.label.toLowerCase()}`, 'Licensed contractor, permits handled — book your free consultation today.', page.quote)}`;
  return layout(business, { title: page.title, description: page.description, section: section.key, currentPath: pagePath, body });
}

function renderInfoPage(business, key) {
  const p = INFO_PAGES[key];
  let content = '';
  if (p.sections) {
    const paras = (arr) => (arr || []).map((t) => `<p>${escapeHtml(t)}</p>`).join('');
    content = `<div class="legal">${p.sections
      .map((sec) => `<h2>${escapeHtml(sec.h)}</h2>${paras(sec.p)}${sec.list ? `<ul>${sec.list.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : ''}${paras(sec.after)}`)
      .join('')}</div>`;
  } else if (p.steps) {
    content = `<div class="grid grid-3">${p.steps
      .map((s, i) => `<div class="card reveal"><span class="eyebrow">Step ${i + 1}</span><h3>${escapeHtml(s.h)}</h3><p class="mb-0">${escapeHtml(s.p)}</p></div>`)
      .join('')}</div>`;
  } else if (p.faq) {
    content = `<div style="max-width:820px">${faqBlock(p.faq)}</div>`;
  } else {
    content = `<div class="split"><div>${p.body.map((b) => `<p>${escapeHtml(b)}</p>`).join('')}</div>
      <div class="panel"><h3>What you can count on</h3><ul class="check-list">${p.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul></div></div>`;
  }
  const crumbs = p.crumb === false ? [['/', 'Home'], [null, p.title]] : [['/', 'Home'], ['/about', 'About'], [null, p.title]];
  const body = `${pageHero(crumbs, p.title, p.lead)}
  <section class="section"><div class="container">${content}</div></section>
  ${p.sections ? '' : ctaBand('Have a project in mind?', 'Book a free consultation or send us a message.', '')}`;
  return layout(business, { title: p.title, description: p.description, section: p.crumb === false ? null : 'about', currentPath: `/${key}`, body });
}

// Which menu section each hand-written page belongs to
const STATIC_PAGE_SECTION = { services: 'remodeling', permits: 'design-build', about: 'about', contact: 'contact', book: 'contact', quote: 'contact' };

function renderStaticPage(business, name, currentPath) {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, `${name}.html`), 'utf8');
  return fillTemplate(html, business, { section: STATIC_PAGE_SECTION[name], currentPath });
}

module.exports = { SECTIONS, INFO_PAGES, layout, pageHero, renderSectionHub, renderServicePage, renderInfoPage, renderStaticPage, escapeHtml };
