'use strict';

// ---------------------------------------------------------------------------
// Client & contractor portals
//
// Contractor login: accounts from CONTRACTOR_ACCOUNTS ("user:password,user2:password2").
//   If unset, the username "admin" with ADMIN_PASSWORD is accepted.
// Client login: no account needed — clients sign in with the email address and
//   any reference number from a request they submitted, and see all of their
//   requests and their status.
// Sessions are HMAC-signed cookies (SESSION_SECRET, or derived from ADMIN_PASSWORD).
// ---------------------------------------------------------------------------

const crypto = require('crypto');
const { layout, pageHero, escapeHtml } = require('./render');

const STATUSES = ['new', 'contacted', 'scheduled', 'confirmed', 'in-progress', 'completed', 'cancelled'];
const STATUS_LABEL = { new: 'Received', contacted: 'Contacted', scheduled: 'Scheduled', confirmed: 'Confirmed', 'in-progress': 'In progress', completed: 'Completed', cancelled: 'Cancelled' };
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

const SECRET =
  process.env.SESSION_SECRET ||
  (process.env.ADMIN_PASSWORD
    ? crypto.createHash('sha256').update('regalline-session:' + process.env.ADMIN_PASSWORD).digest('hex')
    : crypto.randomBytes(32).toString('hex'));

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function sign(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  return `${data}.${mac}`;
}

function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [data, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  if (!safeEqual(mac, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString());
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

function readCookie(req, name) {
  const match = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function setSession(req, res, payload) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const token = sign({ ...payload, exp: Date.now() + SESSION_TTL_MS });
  res.setHeader('Set-Cookie', `rs_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure ? '; Secure' : ''}`);
}

function clearSession(res) {
  res.setHeader('Set-Cookie', 'rs_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

const session = (req) => verify(readCookie(req, 'rs_session'));

function contractorAccounts() {
  const raw = process.env.CONTRACTOR_ACCOUNTS;
  if (raw) {
    return raw
      .split(',')
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const i = pair.indexOf(':');
        return { user: pair.slice(0, i).trim().toLowerCase(), pass: pair.slice(i + 1) };
      })
      .filter((a) => a.user && a.pass);
  }
  return process.env.ADMIN_PASSWORD ? [{ user: 'admin', pass: process.env.ADMIN_PASSWORD }] : [];
}

// Login attempt limiter: 8 failures per 15 minutes per IP
const failures = new Map();
const clientIp = (req) => req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
function tooManyFailures(req) {
  const now = Date.now();
  const list = (failures.get(clientIp(req)) || []).filter((t) => now - t < 15 * 60 * 1000);
  failures.set(clientIp(req), list);
  return list.length >= 8;
}
const recordFailure = (req) => failures.set(clientIp(req), [...(failures.get(clientIp(req)) || []), Date.now()]);

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------
const statusPill = (s) => `<span class="status status-${escapeHtml(s || 'new')}">${escapeHtml(STATUS_LABEL[s] || 'Received')}</span>`;

const fmtDate = (iso) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

function loginPage(business, { role, error, values = {} }) {
  const isClient = role === 'client';
  const form = isClient
    ? `<div class="field"><label for="email">Email address<span class="req">*</span></label>
         <input type="email" id="email" name="email" autocomplete="email" required value="${escapeHtml(values.email || '')}"></div>
       <div class="field"><label for="reference">Reference number<span class="req">*</span></label>
         <input type="text" id="reference" name="reference" required placeholder="e.g. APT-1A2B3C" value="${escapeHtml(values.reference || '')}" autocapitalize="characters">
         <span class="hint">Use the reference number shown when you booked an appointment or requested a quote, permit help or a callback.</span></div>`
    : `<div class="field"><label for="username">Username<span class="req">*</span></label>
         <input type="text" id="username" name="username" autocomplete="username" required value="${escapeHtml(values.username || '')}"></div>
       <div class="field"><label for="password">Password<span class="req">*</span></label>
         <input type="password" id="password" name="password" autocomplete="current-password" required></div>`;
  const body = `${pageHero([['/', 'Home'], [null, isClient ? 'Client Login' : 'Contractor Login']], isClient ? 'Client Login' : 'Contractor Login',
    isClient ? 'Check the status of your appointments, quotes and permit requests.' : 'Staff access to appointments, quote requests, permit requests and messages.')}
  <section class="section">
    <div class="container form-layout">
      <div class="form-card" style="max-width:560px">
        <h2>${isClient ? 'Sign in to your client portal' : 'Contractor sign in'}</h2>
        ${error ? `<div class="form-status show error" role="alert">${escapeHtml(error)}</div>` : ''}
        <form method="post" action="/${role}-login" class="mt-2">
          ${form}
          <button type="submit" class="btn btn-gold btn-block">Sign In</button>
        </form>
        <p class="small-print">${isClient ? 'Don’t have a reference number yet? <a href="/book">Book a consultation</a> or <a href="/quote">request a quote</a> to get started.' : 'Are you a client? <a href="/client-login">Use the client login</a>.'}</p>
      </div>
      <aside>
        <div class="side-card dark">
          <h3>${isClient ? 'In your portal' : 'Contractor portal'}</h3>
          <ul class="check-list">${(isClient
            ? ['Appointment dates and confirmation status', 'Quote requests and estimates', 'Permit request progress', 'Messages you’ve sent us']
            : ['All website requests in one place', 'Filter by type and status', 'Confirm appointments and update status', 'Download submissions as JSON']
          ).map((x) => `<li>${x}</li>`).join('')}</ul>
        </div>
        <div class="side-card"><h3>Need help?</h3><p class="mb-0">Call <a href="tel:{{PHONE_LINK}}">{{PHONE}}</a> or <a href="/contact">send us a message</a>.</p></div>
      </aside>
    </div>
  </section>`;
  return layout(business, { title: isClient ? 'Client Login' : 'Contractor Login', description: 'Sign in to the Regalline Solutions portal.', currentPath: `/${role}-login`, body, noindex: true });
}

const FIELD_LABELS = {
  appointmentType: 'Visit type', date: 'Date', time: 'Time', projectType: 'Project type', address: 'Address', notes: 'Notes',
  scope: 'Scope', permitsNeeded: 'Permits', hasPlans: 'Plans', startDate: 'Desired start', estimateRange: 'Estimate', estimatedTimeline: 'Timeline',
  finish: 'Finish', size: 'Size (sq ft)', addons: 'Add-ons', budget: 'Budget', details: 'Details', subject: 'Topic', message: 'Message',
  name: 'Name', email: 'Email', phone: 'Phone', preferredContact: 'Preferred contact', propertyType: 'Property type', alsoHireContractor: 'Also hire contractor',
};

function fieldList(fields, keys) {
  return `<dl class="kv">${(keys || Object.keys(fields))
    .filter((k) => fields[k])
    .map((k) => `<dt>${escapeHtml(FIELD_LABELS[k] || k)}</dt><dd>${escapeHtml(fields[k])}</dd>`)
    .join('')}</dl>`;
}

function clientPortal(business, email, rows) {
  const cards = rows.length
    ? rows.map((r) => `<article class="portal-card">
          <header><span class="tag tag-${r.type}">${escapeHtml(r.label)}</span><strong>${escapeHtml(r.reference)}</strong>${statusPill(r.status)}<time>${fmtDate(r.createdAt)}</time></header>
          ${fieldList(r.fields, ['appointmentType', 'date', 'time', 'projectType', 'address', 'estimateRange', 'estimatedTimeline', 'scope', 'subject', 'message', 'details', 'notes'])}
        </article>`).join('')
    : '<p class="muted">We couldn’t find any requests for this email.</p>';
  const body = `${pageHero([['/', 'Home'], [null, 'Client Portal']], 'Your Client Portal', `Signed in as ${email}`)}
  <section class="section">
    <div class="container">
      <div class="portal-toolbar">
        <h2 class="mb-0">Your requests</h2>
        <div class="actions"><a class="btn btn-gold" href="/book">Book Another Visit</a>
        <form method="post" action="/logout"><button class="btn btn-outline" type="submit">Sign Out</button></form></div>
      </div>
      ${cards}
      <p class="small-print">Questions about your project? Call <a href="tel:{{PHONE_LINK}}">{{PHONE}}</a> and mention your reference number.</p>
    </div>
  </section>`;
  return layout(business, { title: 'Client Portal', description: 'Your Regalline Solutions requests.', currentPath: '/client', body, noindex: true });
}

function contractorPortal(business, user, all, query) {
  const type = query.type || '';
  const status = query.status || '';
  const rows = all.filter((r) => (!type || r.type === type) && (!status || (r.status || 'new') === status));
  const count = (pred) => all.filter(pred).length;
  const stats = [
    ['New requests', count((r) => (r.status || 'new') === 'new'), '?status=new'],
    ['Appointments', count((r) => r.type === 'booking'), '?type=booking'],
    ['Quote requests', count((r) => r.type === 'quote'), '?type=quote'],
    ['Permit requests', count((r) => r.type === 'permit'), '?type=permit'],
    ['Messages', count((r) => r.type === 'contact'), '?type=contact'],
  ];
  const opt = (v, label, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`;
  const cards = rows.length
    ? rows.map((r) => `<article class="portal-card">
          <header><span class="tag tag-${r.type}">${escapeHtml(r.label)}</span><strong>${escapeHtml(r.reference)}</strong>${statusPill(r.status)}<time>${fmtDate(r.createdAt)}</time></header>
          ${fieldList(r.fields)}
          <form method="post" action="/contractor/status" class="status-form">
            <input type="hidden" name="id" value="${escapeHtml(r.id)}">
            <label for="s-${escapeHtml(r.id)}">Update status</label>
            <select id="s-${escapeHtml(r.id)}" name="status">${STATUSES.map((s) => opt(s, STATUS_LABEL[s], r.status || 'new')).join('')}</select>
            <button class="btn btn-navy" type="submit">Save</button>
            ${r.fields.email ? `<a class="btn btn-outline" href="mailto:${escapeHtml(r.fields.email)}?subject=${encodeURIComponent('Regalline Solutions — ' + r.reference)}">Email client</a>` : ''}
            ${r.fields.phone ? `<a class="btn btn-outline" href="tel:${escapeHtml(r.fields.phone.replace(/[^\d+]/g, ''))}">Call</a>` : ''}
          </form>
        </article>`).join('')
    : '<p class="muted">No requests match this filter.</p>';
  const body = `${pageHero([['/', 'Home'], [null, 'Contractor Portal']], 'Contractor Portal', `Signed in as ${user}`)}
  <section class="section">
    <div class="container">
      <div class="portal-stats">${stats.map(([l, n, q]) => `<a class="stat-tile" href="/contractor${q}"><strong>${n}</strong><span>${l}</span></a>`).join('')}</div>
      <div class="portal-toolbar">
        <form method="get" action="/contractor" class="filter-form">
          <select name="type" aria-label="Filter by type">${opt('', 'All types', type)}${opt('booking', 'Appointments', type)}${opt('quote', 'Quotes', type)}${opt('permit', 'Permits', type)}${opt('contact', 'Messages', type)}</select>
          <select name="status" aria-label="Filter by status">${opt('', 'All statuses', status)}${STATUSES.map((s) => opt(s, STATUS_LABEL[s], status)).join('')}</select>
          <button class="btn btn-navy" type="submit">Filter</button>
        </form>
        <div class="actions"><a class="btn btn-outline" href="/contractor/submissions.json">Download JSON</a>
        <form method="post" action="/logout"><button class="btn btn-outline" type="submit">Sign Out</button></form></div>
      </div>
      <p class="muted">${rows.length} of ${all.length} request(s)</p>
      ${cards}
    </div>
  </section>`;
  return layout(business, { title: 'Contractor Portal', description: 'Regalline Solutions contractor portal.', currentPath: '/contractor', body, noindex: true });
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
function mountPortal(app, { business, readSubmissions, writeSubmissions }) {
  const send = (res, html, code = 200) => res.status(code).type('html').setHeader('Cache-Control', 'no-store').send(html);

  // Client
  app.get('/client-login', (req, res) => {
    const s = session(req);
    if (s && s.role === 'client') return res.redirect('/client');
    send(res, loginPage(business, { role: 'client' }));
  });

  app.post('/client-login', (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const reference = String(req.body.reference || '').trim().toUpperCase();
    if (tooManyFailures(req)) return send(res, loginPage(business, { role: 'client', error: 'Too many attempts. Please wait 15 minutes or call us.', values: { email, reference } }), 429);
    const match = readSubmissions().find((r) => r.reference.toUpperCase() === reference && String(r.fields.email || '').toLowerCase() === email);
    if (!email || !reference || !match) {
      recordFailure(req);
      return send(res, loginPage(business, { role: 'client', error: 'We couldn’t find a request with that email and reference number.', values: { email, reference } }), 401);
    }
    setSession(req, res, { role: 'client', sub: email });
    res.redirect(303, '/client');
  });

  app.get('/client', (req, res) => {
    const s = session(req);
    if (!s || s.role !== 'client') return res.redirect('/client-login');
    const rows = readSubmissions().filter((r) => String(r.fields.email || '').toLowerCase() === s.sub).reverse();
    send(res, clientPortal(business, s.sub, rows));
  });

  // Contractor
  app.get('/contractor-login', (req, res) => {
    const s = session(req);
    if (s && s.role === 'contractor') return res.redirect('/contractor');
    const error = contractorAccounts().length ? null : 'Contractor login is not configured yet. Set ADMIN_PASSWORD or CONTRACTOR_ACCOUNTS on the server.';
    send(res, loginPage(business, { role: 'contractor', error }));
  });

  app.post('/contractor-login', (req, res) => {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (tooManyFailures(req)) return send(res, loginPage(business, { role: 'contractor', error: 'Too many attempts. Please wait 15 minutes.', values: { username } }), 429);
    const account = contractorAccounts().find((a) => a.user === username && safeEqual(a.pass, password));
    if (!account) {
      recordFailure(req);
      return send(res, loginPage(business, { role: 'contractor', error: 'Incorrect username or password.', values: { username } }), 401);
    }
    setSession(req, res, { role: 'contractor', sub: account.user });
    res.redirect(303, '/contractor');
  });

  const requireContractor = (req, res, next) => {
    const s = session(req);
    if (!s || s.role !== 'contractor') return res.redirect('/contractor-login');
    req.user = s.sub;
    next();
  };

  app.get('/contractor', requireContractor, (req, res) => send(res, contractorPortal(business, req.user, readSubmissions().reverse(), req.query)));
  app.get('/contractor/submissions.json', requireContractor, (req, res) => res.setHeader('Cache-Control', 'no-store').json(readSubmissions().reverse()));

  app.post('/contractor/status', requireContractor, (req, res) => {
    const { id, status } = req.body;
    if (!STATUSES.includes(status)) return res.status(400).send('Invalid status');
    const all = readSubmissions();
    const rec = all.find((r) => r.id === id);
    if (rec) {
      rec.status = status;
      rec.updatedAt = new Date().toISOString();
      rec.updatedBy = req.user;
      writeSubmissions(all);
      console.log(`${req.user} set ${rec.reference} to ${status}`);
    }
    res.redirect(303, req.get('referer')?.includes('/contractor') ? req.get('referer') : '/contractor');
  });

  app.post('/logout', (req, res) => {
    clearSession(res);
    res.redirect(303, '/');
  });

  // Old admin URLs now live in the contractor portal
  app.get(['/admin', '/admin/submissions.json'], (req, res) => res.redirect(301, '/contractor'));
}

module.exports = { mountPortal };
