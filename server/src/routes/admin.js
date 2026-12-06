import { Router } from 'express';
import { prisma } from '../lib/db.js';
import { wrap, bad, notFound, conflict, str } from '../lib/util.js';
import { requireAuth, requireAdmin } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { cancelOpenClaims, acceptClaimTx, holderUserIds } from '../lib/claimsCore.js';

const r = Router();
r.use(requireAuth, requireAdmin);

// ---------- UC23 desks (FR-58) ----------
r.get('/desks', wrap(async (_req, res) => {
  res.json({ desks: await prisma.desk.findMany({ orderBy: { name: 'asc' }, include: { staff: { select: { id: true, fullName: true, email: true } } } }) });
}));
r.post('/desks', wrap(async (req, res) => {
  const name = str(req.body.name);
  if (name.length < 2) throw bad('Please fix the highlighted fields', { name: 'Enter a desk name' });
  const d = await prisma.desk.create({ data: { name, openingHours: str(req.body.openingHours) } });
  await audit(null, req.user.id, 'DESK_CREATED', 'Desk', d.id);
  res.status(201).json({ desk: d });
}));
r.patch('/desks/:id', wrap(async (req, res) => {
  const data = {};
  if (req.body.name !== undefined) data.name = str(req.body.name);
  if (req.body.openingHours !== undefined) data.openingHours = str(req.body.openingHours);
  if (req.body.isActive !== undefined) data.isActive = !!req.body.isActive;
  const d = await prisma.desk.update({ where: { id: req.params.id }, data });
  await audit(null, req.user.id, 'DESK_UPDATED', 'Desk', d.id, data);
  res.json({ desk: d });
}));

// ---------- UC24 categories and locations (FR-59): same two handlers for both ----------
for (const [path, model, label] of [['categories', 'category', 'Category'], ['locations', 'location', 'Location']]) {
  r.get(`/${path}`, wrap(async (_req, res) => res.json({ list: await prisma[model].findMany({ orderBy: { name: 'asc' } }) })));
  r.post(`/${path}`, wrap(async (req, res) => {
    const name = str(req.body.name);
    if (name.length < 2) throw bad('Please fix the highlighted fields', { name: 'Enter a name' });
    const row = await prisma[model].create({ data: { name, ...(model === 'location' ? { zone: str(req.body.zone) } : {}) } });
    await audit(null, req.user.id, `${label.toUpperCase()}_CREATED`, label, row.id);
    res.status(201).json({ row });
  }));
  r.patch(`/${path}/:id`, wrap(async (req, res) => {
    const data = {};
    if (req.body.name !== undefined) data.name = str(req.body.name);
    if (req.body.isActive !== undefined) data.isActive = !!req.body.isActive;
    if (model === 'location' && req.body.zone !== undefined) data.zone = str(req.body.zone);
    const row = await prisma[model].update({ where: { id: req.params.id }, data });
    await audit(null, req.user.id, `${label.toUpperCase()}_UPDATED`, label, row.id, data);
    res.json({ row });
  }));
}

// ---------- UC25 users (FR-60) ----------
r.get('/users', wrap(async (req, res) => {
  const q = str(req.query.q);
  const users = await prisma.user.findMany({
    where: q ? { OR: [{ fullName: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, { universityId: { contains: q } }] } : {},
    orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, fullName: true, email: true, universityId: true, role: true, accountStatus: true, deskId: true },
  });
  res.json({ users });
}));
r.patch('/users/:id', wrap(async (req, res) => {
  if (req.params.id === req.user.id) throw conflict('You cannot change your own role or status');
  const data = {};
  if (req.body.role !== undefined) {
    if (!['USER', 'DESK_STAFF', 'ADMIN'].includes(req.body.role)) throw bad('Invalid role');
    data.role = req.body.role;
  }
  if (req.body.accountStatus !== undefined) {
    if (!['ACTIVE', 'SUSPENDED'].includes(req.body.accountStatus)) throw bad('Invalid status');
    data.accountStatus = req.body.accountStatus;
  }
  if (req.body.deskId !== undefined) data.deskId = req.body.deskId || null;
  if ((data.role === 'DESK_STAFF') && data.deskId === undefined) {
    const u = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!u?.deskId) throw bad('Assign a desk when making someone Desk Personnel');
  }
  const u = await prisma.user.update({ where: { id: req.params.id }, data });
  await audit(null, req.user.id, 'USER_UPDATED', 'User', u.id, data);
  res.json({ ok: true });
}));

// ---------- UC22 flags (FR-57) ----------
r.get('/flags', wrap(async (req, res) => {
  const flags = await prisma.listingFlag.findMany({
    where: { status: req.query.status === 'ALL' ? undefined : 'OPEN' }, orderBy: { createdAt: 'desc' }, take: 50,
    include: { item: { select: { id: true, title: true, status: true } }, flaggedBy: { select: { fullName: true } } },
  });
  res.json({ flags });
}));
r.post('/flags/:id/resolve', wrap(async (req, res) => {
  const flag = await prisma.listingFlag.findUnique({ where: { id: req.params.id }, include: { item: true } });
  if (!flag) throw notFound();
  if (flag.status !== 'OPEN') throw conflict('This flag is already resolved');
  if (!['ACT', 'DISMISS'].includes(req.body.action)) throw bad('Choose ACT or DISMISS');
  let claimants = [];
  await prisma.$transaction(async (tx) => {
    await tx.listingFlag.update({ where: { id: flag.id }, data: { status: req.body.action === 'ACT' ? 'ACTIONED' : 'DISMISSED', resolvedAt: new Date(), resolvedById: req.user.id } });
    if (req.body.action === 'ACT' && ['OPEN', 'CLAIM_ACCEPTED'].includes(flag.item.status)) { // IT8
      await tx.item.update({ where: { id: flag.itemId }, data: { status: 'REMOVED' } });
      claimants = flag.item.type === 'FOUND' ? await cancelOpenClaims(tx, flag.itemId, req.user.id, 'item removed') : [];
    }
    await audit(tx, req.user.id, req.body.action === 'ACT' ? 'FLAG_ACTIONED' : 'FLAG_DISMISSED', 'ListingFlag', flag.id);
  });
  for (const id of claimants) await notify(id, 'CLAIM_CANCELLED', `Your claim on "${flag.item.title}" was cancelled because the listing was removed.`);
  res.json({ ok: true });
}));

// ---------- UC21 disputes (FR-56) ----------
r.get('/disputes', wrap(async (req, res) => {
  const disputes = await prisma.disputeTicket.findMany({
    where: { status: req.query.status === 'ALL' ? undefined : 'OPEN' }, orderBy: { createdAt: 'desc' }, take: 50,
    include: { claim: { select: { id: true, rejectionReason: true, foundItem: { select: { id: true, title: true, status: true } } } } },
  });
  res.json({ disputes });
}));
r.post('/disputes/:id/resolve', wrap(async (req, res) => {
  const d = await prisma.disputeTicket.findUnique({ where: { id: req.params.id }, include: { claim: { include: { foundItem: true } } } });
  if (!d) throw notFound();
  if (d.status !== 'OPEN') throw conflict('This dispute is already resolved');
  if (!['UPHOLD', 'DISMISS'].includes(req.body.action)) throw bad('Choose UPHOLD or DISMISS');
  const note = str(req.body.note);
  if (note.length < 5) throw bad('Please fix the highlighted fields', { note: 'Write a short resolution note' });
  const { claim } = d;
  await prisma.$transaction(async (tx) => {
    if (req.body.action === 'UPHOLD') {
      // CT7: only if the claim is still REJECTED and the item is OPEN. acceptClaimTx re-checks the item and issues a NEW code.
      if (claim.status !== 'REJECTED' || claim.foundItem.status !== 'OPEN') throw conflict('The item is no longer OPEN, so the dispute cannot be upheld. Dismiss it instead.');
      await acceptClaimTx(tx, claim, claim.foundItem, req.user.id);
    }
    await tx.disputeTicket.update({ where: { id: d.id }, data: { status: req.body.action === 'UPHOLD' ? 'UPHELD' : 'DISMISSED', resolutionNote: note, resolvedAt: new Date(), resolvedById: req.user.id } });
    await audit(tx, req.user.id, req.body.action === 'UPHOLD' ? 'DISPUTE_UPHELD' : 'DISPUTE_DISMISSED', 'DisputeTicket', d.id, { note });
  });
  await notify(claim.claimantId, 'DISPUTE_RESOLVED', `Your dispute on "${claim.foundItem.title}" was ${req.body.action === 'UPHOLD' ? 'upheld. Open your dashboard for the new handover code.' : 'dismissed.'}`, '/dashboard');
  if (req.body.action === 'UPHOLD') for (const uid of await holderUserIds(claim.foundItem)) await notify(uid, 'CLAIM_ACCEPTED', `A claim on "${claim.foundItem.title}" was re-accepted after a dispute.`, '/dashboard');
  res.json({ ok: true });
}));

// ---------- UC26 audit log and statistics (FR-61) ----------
r.get('/audit', wrap(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const logs = await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50, include: { actor: { select: { fullName: true, role: true } } } });
  res.json({ logs, page });
}));
r.get('/stats', wrap(async (_req, res) => {
  const [users, itemsByStatus, itemsByType, claimsByStatus] = await Promise.all([
    prisma.user.count(),
    prisma.item.groupBy({ by: ['status'], _count: true }),
    prisma.item.groupBy({ by: ['type'], _count: true }),
    prisma.claim.groupBy({ by: ['status'], _count: true }),
  ]);
  const toObj = (rows, key) => Object.fromEntries(rows.map((x) => [x[key], x._count]));
  res.json({ users, itemsByStatus: toObj(itemsByStatus, 'status'), itemsByType: toObj(itemsByType, 'type'), claimsByStatus: toObj(claimsByStatus, 'status') });
}));

export default r;
