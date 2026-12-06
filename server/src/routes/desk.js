import { Router } from 'express';
import { prisma } from '../lib/db.js';
import { wrap, bad, notFound, conflict, str } from '../lib/util.js';
import { requireAuth, requireDesk } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { completeHandover } from '../lib/claimsCore.js';

const r = Router();
r.use(requireAuth, requireDesk);

const needDesk = (req) => {
  if (!req.user.deskId) throw conflict('No desk is assigned to your account. Ask an administrator.');
  return req.user.deskId;
};

// FR-43 / BR-08: own desk only
r.get('/inventory', wrap(async (req, res) => {
  const deskId = needDesk(req);
  const items = await prisma.item.findMany({
    where: { deskId, custody: 'AT_DESK', status: { in: ['OPEN', 'CLAIM_ACCEPTED'] } }, orderBy: { deskReceivedAt: 'asc' },
    select: { id: true, title: true, status: true, shelfLabel: true, deskReceivedAt: true, category: { select: { name: true } }, images: { select: { url: true }, take: 1 }, _count: { select: { claimsOnFound: true } } },
  });
  res.json({ items });
}));

// Found items still with the finder, so the desk can find the one that was handed in (FR-44)
r.get('/incoming', wrap(async (req, res) => {
  needDesk(req);
  const q = str(req.query.q);
  const items = await prisma.item.findMany({
    where: { type: 'FOUND', status: 'OPEN', custody: 'WITH_FINDER', ...(q ? { OR: [{ title: { contains: q, mode: 'insensitive' } }, { id: { startsWith: q.toLowerCase() } }] } : {}) },
    orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, title: true, createdAt: true, category: { select: { name: true } } },
  });
  res.json({ items });
}));

// UC16 / FR-44, FR-45: custody WITH_FINDER -> AT_DESK, status stays OPEN
r.post('/items/:id/receive', wrap(async (req, res) => {
  const deskId = needDesk(req);
  const shelfLabel = str(req.body.shelfLabel);
  if (!shelfLabel || shelfLabel.length > 50) throw bad('Please fix the highlighted fields', { shelfLabel: 'Enter a shelf label (max 50 characters)' });
  const item = await prisma.item.findUnique({ where: { id: req.params.id } });
  if (!item || item.type !== 'FOUND') throw notFound('Found item not found');
  if (item.status !== 'OPEN' || item.custody !== 'WITH_FINDER') throw conflict('This item cannot be received (it must be OPEN and with the finder)');
  await prisma.$transaction(async (tx) => {
    const received = await tx.item.updateMany({
      where: { id: item.id, status: 'OPEN', custody: 'WITH_FINDER' },
      data: { custody: 'AT_DESK', deskId, shelfLabel, deskReceivedAt: new Date() },
    });
    if (received.count !== 1) throw conflict('This item has already been received by a desk');
    await audit(tx, req.user.id, 'ITEM_RECEIVED_AT_DESK', 'Item', item.id, { deskId, shelfLabel });
  });
  await notify(item.reporterId, 'ITEM_AT_DESK', `Your found item "${item.title}" is now at the desk. Thank you!`, `/items/${item.id}`);
  res.json({ ok: true });
}));

// Claims waiting at my desk, with the name + ID the desk compares with the ID card (FR-46)
r.get('/claims', wrap(async (req, res) => {
  const deskId = needDesk(req);
  const claims = await prisma.claim.findMany({
    where: { status: { in: ['SUBMITTED', 'ACCEPTED'] }, foundItem: { deskId, custody: 'AT_DESK' } }, orderBy: { createdAt: 'asc' },
    select: { id: true, status: true, createdAt: true, foundItem: { select: { id: true, title: true, shelfLabel: true } }, claimant: { select: { fullName: true, universityId: true } } },
  });
  res.json({ claims });
}));

// UC17 / FR-46, FR-47, FR-49, FR-50
r.post('/claims/:id/complete', wrap(async (req, res) => {
  if (req.body.idChecked !== true) throw bad('Confirm that you checked the claimant\'s ID card');
  needDesk(req);
  await completeHandover(req.params.id, req.user, str(req.body.code), { requireId: true });
  res.json({ ok: true });
}));

export default r;
