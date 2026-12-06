import { Router } from 'express';
import crypto from 'crypto';
import { prisma } from '../lib/db.js';
import { wrap, HttpError, DAY } from '../lib/util.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { cancelOpenClaims } from '../lib/claimsCore.js';

const r = Router();

// UC27 / FR-51 / BR-05: called once a day by the Scheduler (GitHub Actions cron) with the secret key.
r.post('/dispose', wrap(async (req, res) => {
  const given = Buffer.from(String(req.headers['x-job-secret'] || ''));
  const real = Buffer.from(process.env.JOB_SECRET || '');
  if (!real.length || given.length !== real.length || !crypto.timingSafeEqual(given, real)) throw new HttpError(401, 'Bad job secret');

  const old = await prisma.item.findMany({ where: { type: 'FOUND', status: 'OPEN', custody: 'AT_DESK', deskReceivedAt: { lt: new Date(Date.now() - 90 * DAY) } } });
  let disposed = 0;
  for (const item of old) {
    const claimants = await prisma.$transaction(async (tx) => {
      const done = await tx.item.updateMany({ where: { id: item.id, status: 'OPEN' }, data: { status: 'DISPOSED' } });
      if (done.count !== 1) return [];
      await audit(tx, null, 'ITEM_DISPOSED', 'Item', item.id, { reason: 'held at desk over 90 days' });
      return cancelOpenClaims(tx, item.id, null, 'item disposed');
    });
    disposed++;
    await notify(item.reporterId, 'ITEM_DISPOSED', `Your found item "${item.title}" was disposed after 90 days at the desk.`, `/items/${item.id}`);
    for (const id of claimants) await notify(id, 'CLAIM_CANCELLED', `Your claim on "${item.title}" was cancelled because the item was disposed.`);
  }
  res.json({ disposed });
}));

export default r;
