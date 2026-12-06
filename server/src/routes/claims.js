import { Router } from 'express';
import { prisma } from '../lib/db.js';
import { wrap, bad, forbidden, notFound, conflict, str, normalize } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { notify, notifyAdmins } from '../lib/notify.js';
import { deriveCode } from '../lib/codes.js';
import { isHolder, holderUserIds, acceptClaimTx, completeHandover } from '../lib/claimsCore.js';

const r = Router();
r.use(requireAuth);

// UC10 / FR-31..FR-33: submit a claim on a found item
r.post('/items/:id/claims', wrap(async (req, res) => {
  const item = await prisma.item.findUnique({ where: { id: req.params.id }, include: { questions: true } });
  if (!item || item.type !== 'FOUND') throw notFound('Found item not found');
  if (item.reporterId === req.user.id) throw conflict('You cannot claim an item you reported (BR-02)');
  if (item.status !== 'OPEN') throw conflict('This item is not open for claims (BR-07)');
  const existing = await prisma.claim.findFirst({ where: { foundItemId: item.id, claimantId: req.user.id, status: { not: 'CANCELLED' } } });
  if (existing) throw conflict('You already have a claim on this item (BR-04)');

  const given = new Map((Array.isArray(req.body.answers) ? req.body.answers : []).map((a) => [a?.questionId, str(a?.answerText)]));
  const missing = {};
  for (const q of item.questions) if (!given.get(q.id) || given.get(q.id).length > 200) missing[q.id] = 'Answer this question (max 200 characters)';
  if (Object.keys(missing).length) throw bad('Please answer all questions', missing);

  let lostItemId = null;
  if (req.body.lostItemId) {
    const lost = await prisma.item.findFirst({ where: { id: String(req.body.lostItemId), reporterId: req.user.id, type: 'LOST', status: 'OPEN' } });
    if (!lost) throw bad('Choose one of your own open lost listings');
    lostItemId = lost.id;
  }
  const claim = await prisma.$transaction(async (tx) => {
    const c = await tx.claim.create({
      data: { foundItemId: item.id, claimantId: req.user.id, lostItemId, answers: { create: item.questions.map((q) => ({ questionId: q.id, answerText: given.get(q.id) })) } },
    });
    await audit(tx, req.user.id, 'CLAIM_SUBMITTED', 'Claim', c.id, { itemId: item.id });
    return c;
  });
  for (const uid of await holderUserIds(item)) await notify(uid, 'CLAIM_SUBMITTED', `New claim on "${item.title}"`, item.custody === 'AT_DESK' ? '/desk' : `/claims/${claim.id}`);
  res.status(201).json({ id: claim.id });
}));

// FR-34: holder sees answers next to expected answers. The claimant sees only their own answers.
r.get('/claims/:id', wrap(async (req, res) => {
  const c = await prisma.claim.findUnique({
    where: { id: req.params.id },
    include: {
      foundItem: { include: { questions: { orderBy: { sortOrder: 'asc' } }, desk: { select: { name: true } } } },
      claimant: { select: { fullName: true, universityId: true } },
      answers: true, thread: { select: { id: true, isReadOnly: true } }, dispute: true,
    },
  });
  if (!c) throw notFound('Claim not found');
  const holder = isHolder(req.user, c.foundItem);
  const claimantView = c.claimantId === req.user.id;
  if (!holder && !claimantView && req.user.role !== 'ADMIN') throw forbidden();
  const showExpected = holder || req.user.role === 'ADMIN';
  const answerOf = (qid) => c.answers.find((a) => a.questionId === qid)?.answerText || '';
  res.json({
    claim: {
      id: c.id, status: c.status, rejectionReason: c.rejectionReason, decidedAt: c.decidedAt, createdAt: c.createdAt, idVerified: c.idVerified,
      threadId: c.thread?.id || null, chatReadOnly: c.thread?.isReadOnly ?? null, dispute: c.dispute ? { status: c.dispute.status, resolutionNote: c.dispute.resolutionNote } : null,
      handoverCode: claimantView && c.status === 'ACCEPTED' ? deriveCode(c) : null,
      // a desk needs the name + ID to compare with the ID card (FR-46); a finder never sees them
      claimant: holder && c.foundItem.custody === 'AT_DESK' ? c.claimant : undefined,
    },
    item: { id: c.foundItem.id, title: c.foundItem.title, status: c.foundItem.status, custody: c.foundItem.custody, deskName: c.foundItem.desk?.name, shelfLabel: c.foundItem.shelfLabel },
    qa: c.foundItem.questions.map((q) => ({ question: q.questionText, answer: answerOf(q.id), expected: showExpected ? q.expectedAnswer : undefined })),
    isHolder: holder, isClaimant: claimantView,
  });
}));

async function loadForHolder(req) {
  const claim = await prisma.claim.findUnique({ where: { id: req.params.id }, include: { foundItem: true } });
  if (!claim) throw notFound('Claim not found');
  if (!isHolder(req.user, claim.foundItem)) throw forbidden('Only the current holder can review this claim');
  return claim;
}

// UC12 / FR-35
r.post('/claims/:id/accept', wrap(async (req, res) => {
  const claim = await loadForHolder(req);
  if (claim.status !== 'SUBMITTED') throw conflict('Only SUBMITTED claims can be accepted');
  const hasAccepted = await prisma.claim.findFirst({ where: { foundItemId: claim.foundItemId, status: 'ACCEPTED' } });
  if (hasAccepted) throw conflict('This item already has an accepted claim (BR-03)');
  await prisma.$transaction((tx) => acceptClaimTx(tx, claim, claim.foundItem, req.user.id));
  await notify(claim.claimantId, 'CLAIM_ACCEPTED', `Your claim on "${claim.foundItem.title}" was accepted. Open your dashboard to see your handover code.`, '/dashboard');
  res.json({ ok: true });
}));

// FR-36 (CT3, CT4)
r.post('/claims/:id/reject', wrap(async (req, res) => {
  const claim = await loadForHolder(req);
  const reason = str(req.body.reason);
  if (reason.length < 10 || reason.length > 300) throw bad('Please fix the highlighted fields', { reason: 'Give a reason of 10 to 300 characters' });
  if (!['SUBMITTED', 'ACCEPTED'].includes(claim.status)) throw conflict('This claim cannot be rejected');
  await prisma.$transaction(async (tx) => {
    await tx.claim.update({ where: { id: claim.id }, data: { status: 'REJECTED', rejectionReason: reason, decidedAt: new Date(), decidedById: req.user.id, handoverCodeHash: null } });
    if (claim.status === 'ACCEPTED') {
      await tx.item.update({ where: { id: claim.foundItemId }, data: { status: 'OPEN' } }); // IT3
      await tx.chatThread.updateMany({ where: { claimId: claim.id }, data: { isReadOnly: true, readOnlySince: new Date() } });
    }
    await audit(tx, req.user.id, 'CLAIM_REJECTED', 'Claim', claim.id, { reason });
  });
  await notify(claim.claimantId, 'CLAIM_REJECTED', `Your claim on "${claim.foundItem.title}" was rejected: ${reason}`, '/dashboard');
  res.json({ ok: true });
}));

// UC11 / FR-37
r.post('/claims/:id/withdraw', wrap(async (req, res) => {
  const claim = await prisma.claim.findUnique({ where: { id: req.params.id }, include: { foundItem: true } });
  if (!claim) throw notFound();
  if (claim.claimantId !== req.user.id) throw forbidden();
  if (!['SUBMITTED', 'ACCEPTED'].includes(claim.status)) throw conflict('This claim cannot be withdrawn');
  await prisma.$transaction(async (tx) => {
    await tx.claim.update({ where: { id: claim.id }, data: { status: 'CANCELLED', handoverCodeHash: null } });
    if (claim.status === 'ACCEPTED') await tx.item.update({ where: { id: claim.foundItemId }, data: { status: 'OPEN' } });
    await tx.chatThread.updateMany({ where: { claimId: claim.id }, data: { isReadOnly: true, readOnlySince: new Date() } });
    await audit(tx, req.user.id, 'CLAIM_WITHDRAWN', 'Claim', claim.id);
  });
  for (const uid of await holderUserIds(claim.foundItem)) await notify(uid, 'CLAIM_CANCELLED', `A claim on "${claim.foundItem.title}" was withdrawn.`, '/dashboard');
  res.json({ ok: true });
}));

// UC14 / FR-48: the finder completes a peer handover with the code
r.post('/claims/:id/complete', wrap(async (req, res) => {
  const claim = await prisma.claim.findUnique({ where: { id: req.params.id }, include: { foundItem: true } });
  if (!claim) throw notFound();
  if (claim.foundItem.custody !== 'WITH_FINDER') throw conflict('This item is at a desk. The desk completes the handover.');
  await completeHandover(claim.id, req.user, str(req.body.code), { requireId: false });
  res.json({ ok: true });
}));

// UC20 / FR-55 / BR-06
r.post('/claims/:id/dispute', wrap(async (req, res) => {
  const claim = await prisma.claim.findUnique({ where: { id: req.params.id }, include: { dispute: true, foundItem: true } });
  if (!claim) throw notFound();
  if (claim.claimantId !== req.user.id) throw forbidden();
  if (claim.status !== 'REJECTED') throw conflict('Only rejected claims can be disputed');
  if (claim.dispute) throw conflict('A dispute was already opened for this claim');
  if (!claim.decidedAt || Date.now() - claim.decidedAt.getTime() > 72 * 60 * 60 * 1000) throw conflict('The 72-hour dispute period is over (BR-06)');
  const reason = str(req.body.reason);
  if (reason.length < 10 || reason.length > 500) throw bad('Please fix the highlighted fields', { reason: 'Explain your dispute in 10 to 500 characters' });
  const d = await prisma.$transaction(async (tx) => {
    const created = await tx.disputeTicket.create({ data: { claimId: claim.id, reason } });
    await audit(tx, req.user.id, 'DISPUTE_OPENED', 'DisputeTicket', created.id);
    return created;
  });
  await notifyAdmins('DISPUTE_OPENED', `Dispute opened on "${claim.foundItem.title}"`, '/admin');
  res.status(201).json({ id: d.id });
}));

// UC19 / FR-54
r.post('/items/:id/flags', wrap(async (req, res) => {
  const item = await prisma.item.findUnique({ where: { id: req.params.id } });
  if (!item) throw notFound();
  if (!['PROHIBITED_ITEM', 'SPAM_OR_FAKE', 'PERSONAL_INFO_EXPOSED', 'OTHER'].includes(req.body.reason)) throw bad('Please fix the highlighted fields', { reason: 'Choose a reason' });
  const dup = await prisma.listingFlag.findFirst({ where: { itemId: item.id, flaggedById: req.user.id, status: 'OPEN' } });
  if (dup) throw conflict('You already flagged this listing');
  const f = await prisma.listingFlag.create({ data: { itemId: item.id, flaggedById: req.user.id, reason: req.body.reason, details: str(req.body.details).slice(0, 300) } });
  await audit(null, req.user.id, 'FLAG_RAISED', 'ListingFlag', f.id);
  await notifyAdmins('FLAG_RAISED', `Listing "${item.title}" was flagged`, '/admin');
  res.status(201).json({ id: f.id });
}));

export default r;
