'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SECTIONS, INFO_PAGES, renderSectionHub, renderServicePage, renderInfoPage, renderStaticPage } = require('./lib/render');
const { mountPortal } = require('./lib/portal');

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
  PHONE: process.env.BUSINESS_PHONE || '(619) 997-4631',
  EMAIL: process.env.BUSINESS_EMAIL || 'info@regallinesolutions.com',
  LICENSE: process.env.LICENSE_NUMBER || 'Lic. #2796655981',
  SERVICE_AREA: process.env.SERVICE_AREA || 'Serving the DMV — DC, Maryland & Virginia',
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

function writeSubmissions(records) {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : ''));
  fs.renameSync(tmp, DATA_FILE);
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
    reference: `${def.prefix}-${Array.from(crypto.randomBytes(8), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('')}`,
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
// Client & contractor portals (see lib/portal.js)
// ---------------------------------------------------------------------------
mountPortal(app, { business: BUSINESS, readSubmissions, writeSubmissions });

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
const pageCache = new Map();
function cached(key, render) {
  if (pageCache.has(key)) return pageCache.get(key);
  const html = render();
  if (process.env.NODE_ENV === 'production') pageCache.set(key, html);
  return html;
}
const sendPage = (res, key, render) => res.type('html').setHeader('Cache-Control', 'no-cache').send(cached(key, render));

// Hand-written pages in /public
const STATIC_PAGES = { '/': 'index', '/services': 'services', '/book': 'book', '/permits': 'permits', '/quote': 'quote', '/contact': 'contact', '/about': 'about' };
for (const [route, name] of Object.entries(STATIC_PAGES)) {
  app.get(route, (req, res) => sendPage(res, route, () => renderStaticPage(BUSINESS, name, route)));
  if (route !== '/') app.get(`/${name}.html`, (req, res) => res.redirect(301, route));
}
app.get('/index.html', (req, res) => res.redirect(301, '/'));

// Generated service pages (content/pages.js)
for (const section of SECTIONS) {
  app.get(`/${section.key}`, (req, res) => sendPage(res, `/${section.key}`, () => renderSectionHub(BUSINESS, section)));
  for (const page of section.children) {
    const route = `/${section.key}/${page.slug}`;
    app.get(route, (req, res) => sendPage(res, route, () => renderServicePage(BUSINESS, section, page)));
  }
}
for (const key of Object.keys(INFO_PAGES)) {
  app.get(`/${key}`, (req, res) => sendPage(res, `/${key}`, () => renderInfoPage(BUSINESS, key)));
}

app.use('/partials', (req, res, next) => res.status(404).end());
app.use(express.static(PUBLIC_DIR, {
  index: false,
  extensions: [],
  setHeaders: (res, filePath) => {
    // CSS/JS are referenced with ?v=<hash>, so a long cache is safe; other files cache briefly.
    res.setHeader('Cache-Control', /\.(css|js)$/.test(filePath) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  },
}));

app.use((req, res) => {
  res.status(404).type('html').send(cached('404', () => renderStaticPage(BUSINESS, '404', req.path)));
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
