import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { HttpError } from './lib/util.js';
import { runMatchingForOpenItems } from './lib/matching.js';
import auth from './routes/auth.js';
import meta from './routes/meta.js';
import items from './routes/items.js';
import claims from './routes/claims.js';
import chat from './routes/chat.js';
import desk from './routes/desk.js';
import notifications from './routes/notifications.js';
import admin from './routes/admin.js';
import jobs from './routes/jobs.js';

for (const k of ['DATABASE_URL', 'JWT_SECRET', 'CODE_SECRET', 'JOB_SECRET', 'CLIENT_URL']) {
  if (!process.env[k]) { console.error(`Missing environment variable ${k}`); process.exit(1); }
}

const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy
app.use(helmet());
const origins = process.env.CLIENT_URL.split(',').map((s) => s.trim());
app.use(cors({ origin: origins }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', auth);
app.use('/api/jobs', jobs);
app.use('/api/admin', admin);
app.use('/api/desk', desk);
app.use('/api/notifications', notifications);
app.use('/api/chat', chat);
app.use('/api/items', items);
app.use('/api', meta);
app.use('/api', claims); // keep last: it applies requireAuth to everything it sees

app.use((req, _res, next) => next(new HttpError(404, 'Not found')));
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, fields: err.fields });
  if (err.code === 'P2002') return res.status(409).json({ error: 'That value already exists' });
  if (err.code === 'P2025') return res.status(404).json({ error: 'Not found' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`SCLFS API listening on ${port}`));

// FR-26: let the API start serving while existing OPEN listings are re-matched.
setImmediate(() => {
  runMatchingForOpenItems().catch((e) => console.error('Startup matching failed:', e.message));
});
