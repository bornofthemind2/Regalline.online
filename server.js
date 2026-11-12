'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'submissions.jsonl');

// ---------------------------------------------------------------------------
// Business details — override any of these with environment variables on Render
// ---------------------------------------------------------------------------
const BUSINESS = {
  NAME: 'Regalline Solutions',
  PHONE: process.env.BUSINESS_PHONE || '(555) 555-0123',
  EMAIL: process.env.BUSINESS_EMAIL || 'info@regallinesolutions.com',
  LICENSE: process.env.LICENSE_NUMBER || 'Lic. #0000000',
  SERVICE_AREA: process.env.SERVICE_AREA || 'Serving the Greater Metro Area',
  ADDRESS: process.env.BUSINESS_ADDRESS || 'Mon–Sat · By appointment',
  HOURS: process.env.BUSINESS_HOURS || 'Mon–Fri 7:00 AM – 6:00 PM · Sat 8:00 AM – 2:00 PM',
  YEAR: String(new Date().getFullYear()),
};
BUSINESS.PHONE_LINK = BUSINESS.PHONE.replace(/[^\d+]/g, '');

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
fs.mkdirSync(DATA_DIR, { recursive: true });

function readSubmissions() {
  if (!fs.existsSync(DATA_FILE)) return [];
  return fs
    .readFileSync(DATA_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
}

function saveSubmission(record) {
  fs.appendFileSync(DATA_FILE, JSON.stringify(record) + '\n');
}

// ---------------------------------------------------------------------------
// Optional email notifications (set SMTP_* env vars to enable)
// ---------------------------------------------------------------------------
let mailer = null;
if (process.env.SMTP_HOST) {
  const nodemailer = require('nodemailer');
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || 'false') === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}

// Resend (https://resend.com) sends over HTTPS, which works on Render's free
// plan (it blocks outbound SMTP ports). Preferred when RESEND_API_KEY is set.
async function sendViaResend({ to, replyTo, subject, text }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.RESEND_FROM || 'Regalline Website <onboarding@resend.dev>',
      to: [to],
      reply_to: replyTo,
      subject,
      text,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

async function notify(record) {
  const to = process.env.NOTIFY_EMAIL || BUSINESS.EMAIL;
  const lines = Object.entries(record.fields).map(([k, v]) => `${k}: ${v}`).join('\n');
  const message = {
    to,
    replyTo: record.fields.email || undefined,
    subject: `[Website] New ${record.label} — ${record.reference}`,
    text: `${record.label} received ${record.createdAt}\nReference: ${record.reference}\n\n${lines}`,
  };
  if (process.env.RESEND_API_KEY) {
    try {
      await sendViaResend(message);
      return console.log(`Notification email for ${record.reference} sent to ${to} via Resend`);
    } catch (err) {
      return console.error('Email notification failed:', err.message);
    }
  }
  if (!mailer) return console.log(`Email notifications disabled (no RESEND_API_KEY or SMTP_HOST) — ${record.reference} not emailed`);
  try {
    await mailer.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER || to,
      to,
      replyTo: record.fields.email || undefined,
      subject: `[Website] New ${record.label} — ${record.reference}`,
      text: `${record.label} received ${record.createdAt}\nReference: ${record.reference}\n\n${lines}`,
    });
    console.log(`Notification email for ${record.reference} sent to ${to}`);
  } catch (err) {
    console.error('Email notification failed:', err.message);
  }
}

// ---------------------------------------------------------------------------
// Form definitions & validation
// ---------------------------------------------------------------------------
const FORMS = {
  contact: { label: 'Contact message', prefix: 'MSG', required: ['name', 'email', 'message'] },
  booking: { label: 'Appointment request', prefix: 'APT', required: ['name', 'email', 'phone', 'appointmentType', 'date', 'time', 'address'] },
  permit: { label: 'Permit service request', prefix: 'PMT', required: ['name', 'email', 'phone', 'address', 'projectType', 'scope'] },
  quote: { label: 'Quote request', prefix: 'QTE', required: ['name', 'email', 'phone', 'projectType'] },
};

const TIME_SLOTS = ['08:00', '09:30', '11:00', '12:30', '14:00', '15:30'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FIELD = 4000;

function clean(body) {
  const out = {};
  for (const [k, v] of Object.entries(body || {})) {
    if (k === 'website') continue; // honeypot
    if (!/^[a-zA-Z0-9_]{1,40}$/.test(k)) continue;
    const val = Array.isArray(v) ? v.join(', ') : v;
    if (val === undefined || val === null) continue;
    out[k] = String(val).trim().slice(0, MAX_FIELD);
  }
  return out;
}

function takenSlots(date) {
  return readSubmissions()
    .filter((s) => s.type === 'booking' && s.fields.date === date && s.status !== 'cancelled')
    .map((s) => s.fields.time);
}

function isBookableDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const d = new Date(dateStr + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const max = new Date(today);
  max.setDate(max.getDate() + 90);
  return d > today && d <= max && d.getDay() !== 0; // no Sundays, not today
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Simple in-memory rate limiter for form posts
const hits = new Map();
function rateLimit(req, res, next) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (recent.length >= 15) return res.status(429).json({ ok: false, error: 'Too many requests. Please call us instead.' });
  recent.push(now);
  hits.set(ip, recent);
  next();
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.get('/api/availability', (req, res) => {
  const date = String(req.query.date || '');
  if (!isBookableDate(date)) return res.json({ date, slots: [] });
  const taken = new Set(takenSlots(date));
  const isSaturday = new Date(date + 'T12:00:00').getDay() === 6;
  const slots = TIME_SLOTS.filter((t) => !isSaturday || t < '13:00').map((t) => ({ time: t, available: !taken.has(t) }));
  res.json({ date, slots });
});

app.post('/api/:form', rateLimit, async (req, res) => {
  const def = FORMS[req.params.form];
  if (!def) return res.status(404).json({ ok: false, error: 'Unknown form.' });

  // Honeypot: silently accept bots without storing
  if (req.body && req.body.website) return res.json({ ok: true, reference: 'OK' });

  const fields = clean(req.body);
  const missing = def.required.filter((f) => !fields[f]);
  if (missing.length) return res.status(400).json({ ok: false, error: 'Please fill in all required fields.', missing });
  if (!EMAIL_RE.test(fields.email)) return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });

  if (req.params.form === 'booking') {
    if (!isBookableDate(fields.date)) return res.status(400).json({ ok: false, error: 'Please choose a valid date (Mon–Sat, within the next 90 days).' });
    if (!TIME_SLOTS.includes(fields.time)) return res.status(400).json({ ok: false, error: 'Please choose an available time slot.' });
    if (takenSlots(fields.date).includes(fields.time)) {
      return res.status(409).json({ ok: false, error: 'Sorry — that time slot was just booked. Please pick another.' });
    }
  }

  const record = {
    id: crypto.randomUUID(),
    reference: `${def.prefix}-${Date.now().toString(36).toUpperCase().slice(-6)}`,
    type: req.params.form,
    label: def.label,
    status: 'new',
    createdAt: new Date().toISOString(),
    fields,
  };
  saveSubmission(record);
  console.log(`Received ${record.type} submission ${record.reference}`);
  notify(record);
  res.json({ ok: true, reference: record.reference });
});

// ---------------------------------------------------------------------------
// Admin inbox (enabled only when ADMIN_PASSWORD is set)
// ---------------------------------------------------------------------------
function requireAdmin(req, res, next) {
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) return res.status(404).send('Not found');
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const [, given] = Buffer.from(encoded, 'base64').toString().split(/:(.*)/s);
    const a = Buffer.from(String(given || ''));
    const b = Buffer.from(pass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.setHeader('WWW-Authenticate', 'Basic realm="Regalline Admin"');
  res.status(401).send('Authentication required');
}

app.get('/admin/submissions.json', requireAdmin, (req, res) => res.json(readSubmissions().reverse()));

app.get('/admin', requireAdmin, (req, res) => {
  const rows = readSubmissions().reverse();
  const cards = rows.length
    ? rows
        .map((r) => {
          const fields = Object.entries(r.fields)
            .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`)
            .join('');
          return `<article class="card"><header><span class="tag tag-${r.type}">${escapeHtml(r.label)}</span>
            <strong>${escapeHtml(r.reference)}</strong><time>${new Date(r.createdAt).toLocaleString()}</time></header>
            <dl>${fields}</dl></article>`;
        })
        .join('')
    : '<p class="empty">No submissions yet.</p>';
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Admin Inbox · Regalline Solutions</title><meta name="robots" content="noindex">
  <style>
    body{font-family:system-ui,sans-serif;background:#f4f2ee;color:#1c2333;margin:0;padding:24px}
    h1{margin:0 0 4px}p.sub{margin:0 0 24px;color:#5b6475}
    .card{background:#fff;border-radius:10px;padding:16px 20px;margin-bottom:14px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
    .card header{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
    time{color:#5b6475;font-size:.9em;margin-left:auto}
    .tag{font-size:.75em;padding:3px 8px;border-radius:99px;background:#e6e9f0;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
    .tag-booking{background:#fdf0d5}.tag-permit{background:#dcefe3}.tag-quote{background:#e3e7fb}
    dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}
    dt{font-weight:600;color:#5b6475}dd{margin:0;white-space:pre-wrap;word-break:break-word}
    .empty{color:#5b6475}
  </style></head><body><h1>Website Inbox</h1><p class="sub">${rows.length} submission(s) · <a href="/admin/submissions.json">Download JSON</a></p>${cards}</body></html>`);
});

// ---------------------------------------------------------------------------
// Pages — HTML templated with business details
// ---------------------------------------------------------------------------
const PAGES = { '/': 'index', '/services': 'services', '/book': 'book', '/permits': 'permits', '/quote': 'quote', '/contact': 'contact', '/about': 'about' };
const pageCache = new Map();

function renderPage(name) {
  if (pageCache.has(name)) return pageCache.get(name);
  let html = fs.readFileSync(path.join(PUBLIC_DIR, `${name}.html`), 'utf8');
  const partials = ['head', 'header', 'footer'];
  for (const p of partials) {
    html = html.replace(`<!--#${p}-->`, fs.readFileSync(path.join(PUBLIC_DIR, 'partials', `${p}.html`), 'utf8'));
  }
  html = html.replace(/\{\{(\w+)\}\}/g, (m, key) => (key in BUSINESS ? escapeHtml(BUSINESS[key]) : m));
  html = html.replace(`data-page="${name}"`, `data-page="${name}" aria-current="page"`);
  if (process.env.NODE_ENV === 'production') pageCache.set(name, html);
  return html;
}

for (const [route, name] of Object.entries(PAGES)) {
  app.get(route, (req, res) => res.type('html').send(renderPage(name)));
  if (route !== '/') app.get(`/${name}.html`, (req, res) => res.redirect(301, route));
}
app.get('/index.html', (req, res) => res.redirect(301, '/'));

app.use(express.static(PUBLIC_DIR, { index: false, extensions: [], maxAge: '1h' }));

app.use((req, res) => {
  res.status(404).type('html').send(renderPage('404'));
});

app.listen(PORT, () => {
  console.log(`Regalline Solutions site running on http://localhost:${PORT}`);
  if (process.env.RESEND_API_KEY) {
    console.log(`Email notifications via Resend → ${process.env.NOTIFY_EMAIL || BUSINESS.EMAIL}`);
  } else if (mailer) {
    mailer.verify()
      .then(() => console.log(`Email OK: logged in to ${process.env.SMTP_HOST} as ${process.env.SMTP_USER}`))
      .catch((err) => console.error(`Email login FAILED for ${process.env.SMTP_USER}: ${err.message}`));
  } else {
    console.log('Email notifications disabled (set RESEND_API_KEY to enable)');
  }
});
