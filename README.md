# SCLFS - Smart Campus Lost & Found System

Implementation of the SRS (v1.0). Stack: React (Vercel) + Node/Express + Prisma (Render) + PostgreSQL (Supabase) + Cloudinary. Everything runs on free tiers.

```
server/   Express API, Prisma schema (16 tables = the 16 classes of Diagram 3), seed, unit tests
client/   React web app (User pages, Desk Portal, Admin Console)
.github/workflows/dispose.yml   Scheduler for the daily disposal job (FR-51)
```

## 1. Accounts to create (all free)
Supabase, Cloudinary, Render, Vercel, GitHub, Brevo (email). Push this folder to a GitHub repo.

## 2. Database (Supabase)
New project > Project Settings > Database > Connection string. Copy two strings:
- **Transaction pooler (port 6543)** -> `DATABASE_URL` (add `?pgbouncer=true` at the end)
- **Session/direct (port 5432)** -> `DIRECT_URL`

## 3. Run locally
```bash
cd server
cp .env.example .env        # fill in DATABASE_URL, DIRECT_URL, all secrets, Cloudinary keys and ADMIN_PASSWORD
npm install
npx prisma db push          # creates the 16 tables
npm run seed                # categories, locations, "Security Office" desk, admin user
npm run dev                 # API on :4000
npm test                    # unit tests (matching score, handover code, redaction)
# With the local database seeded, run separately; the script starts its own API:
npm run test:e2e            # refuses remote databases; creates test records in the local database

cd ../client
cp .env.example .env        # VITE_API_URL=http://localhost:4000
npm install
npm run dev                 # app on :5173
```
With `SMTP_HOST` empty, emails (verification, reset...) are **printed in the server console**, so you can test without email setup. Leave `ALLOWED_EMAIL_DOMAIN` empty while testing with any address.

Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` in `server/.env` before seeding; there is no default admin password. To create desk staff: register a user, log in as admin > Admin > Users > set role "Desk Personnel" and a desk.

## 4. Deploy the API (Render, free web service)
New > Web Service > your repo. Root directory `server`. Build: `npm install && npx prisma generate && npx prisma db push --skip-generate`. Start: `npm start`. Health check path `/api/health`. Add all variables from `server/.env.example` (`CLIENT_URL` = your Vercel URL, `NODE_VERSION` = 22). (`render.yaml` does the same as a Blueprint.)
Free Render sleeps after 15 minutes idle; the first request takes about 30-60 seconds.

## 5. Deploy the web app (Vercel, free)
Import the repo, root directory `client`, framework Vite. Environment variable `VITE_API_URL` = your Render URL. `vercel.json` handles page refreshes.

## 6. Email (Brevo, free 300/day)
Brevo > SMTP & API > SMTP. Set `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASS` (SMTP key) and `MAIL_FROM` (a sender you verified in Brevo).

## 7. Scheduler (GitHub Actions)
Repo > Settings > Secrets > Actions: add `API_URL` (Render URL, no trailing slash) and `JOB_SECRET` (same as on Render). The workflow runs daily at 02:00 UTC; run it once manually from the Actions tab to test.

## 8. Cloudinary
Copy cloud name, API key and API secret from the dashboard into the server variables. Uploads are signed by the API (FR-20); no upload preset is needed.

## SRS coverage
| SRS | Where |
|---|---|
| FR-01..10 accounts | `server/src/routes/auth.js`, `lib/auth.js` |
| FR-11..20 reporting | `routes/items.js`, `routes/meta.js` (upload signature) |
| FR-21..25 search, dashboard, code | `routes/items.js`, `lib/codes.js` |
| FR-26..30 matching, Table 4.1 | `lib/score.js`, `lib/matching.js` |
| FR-31..38 claims, BR-02/03/04/07 | `routes/claims.js`, `lib/claimsCore.js` |
| FR-39..42 chat, BR-10 | `routes/chat.js`, `lib/util.js` (redact) |
| FR-43..51 desk, handover, BR-08/09, disposal | `routes/desk.js`, `lib/claimsCore.js`, `routes/jobs.js` |
| FR-52..53 notifications | `lib/notify.js`, `routes/notifications.js` |
| FR-54..57 flags, disputes, BR-06 | `routes/claims.js`, `routes/admin.js` |
| FR-58..61 admin | `routes/admin.js` |
| Tables 4.2 / 4.3 (IT1-IT8, CT1-CT7) | status changes in `items.js`, `claims.js`, `claimsCore.js`, `admin.js`, `jobs.js` |

## Design notes
- **Handover code (FR-25 vs FR-35):** the code must be shown on the dashboard but stored only as a hash, so it is derived with HMAC(`CODE_SECRET`, claimId + decision time). Only its SHA-256 hash is saved. A new decision time (upheld dispute) gives a new code. Keep `CODE_SECRET` fixed after launch.
- Sessions are JWTs (FR-03); logging out removes the token in the browser.
- BR-04 is applied to claims that were not withdrawn: after withdrawing you may claim again; after a rejection you may not (use a dispute).
