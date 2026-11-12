# Regalline Solutions — Website

Professional website for **Regalline Solutions**, a licensed independent contractor for home, kitchen and bathroom renovations.

## Pages
| Route | Purpose |
|---|---|
| `/` | Home: services, why us, process, testimonials |
| `/services` | Kitchen, bathroom & whole-home renovation services |
| `/book` | Book a **consultation**, **inspection** or **permit review**, with a live date/time-slot picker (no double-booking) |
| `/permits` | Permit services by the licensed contractor of record + permit request form |
| `/quote` | **Instant quote generator** (project type, size, scope, finish, add-ons) + request a written quote; printable |
| `/contact` | Contact form and business details |
| `/about` | Company story & credentials |
| `/admin` | Password-protected inbox of every form submission (HTTP Basic auth, any username + `ADMIN_PASSWORD`) |

## Run locally
```bash
npm install
npm start          # http://localhost:3000
```

## Configuration (environment variables)
| Variable | Description |
|---|---|
| `BUSINESS_PHONE`, `BUSINESS_EMAIL`, `LICENSE_NUMBER`, `SERVICE_AREA`, `BUSINESS_HOURS` | Business details shown site-wide |
| `ADMIN_PASSWORD` | Enables `/admin` inbox (disabled if unset) |
| `RESEND_API_KEY` | Recommended: email a notification for every submission via Resend (works on Render free plan) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Alternative to Resend — note Render's free plan blocks outbound SMTP, so this needs a paid instance |
| `NOTIFY_EMAIL` | Where notifications go (defaults to `BUSINESS_EMAIL`) |
| `DATA_DIR` | Where submissions are stored (default `./data`) |

> **Note:** On Render's free plan the filesystem is ephemeral — stored submissions are lost on redeploy/restart. Configure SMTP so every request is emailed to you, and/or attach a Render persistent disk (paid plans) and set `DATA_DIR` to its mount path.

## Deploy to Render
The included `render.yaml` blueprint creates a Node web service (`npm install` → `npm start`, health check `/healthz`).
