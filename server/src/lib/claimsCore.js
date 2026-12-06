import { prisma } from './db.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { deriveCode, hashCode, codeMatches } from './codes.js';
import { HttpError, bad, conflict } from './util.js';

// "Current Holder" (Glossary): the finder while WITH_FINDER, Desk Personnel of the item's desk while AT_DESK (BR-08).
export function isHolder(user, item) {
  if (item.custody === 'AT_DESK') return user.role === 'DESK_STAFF' && !!user.deskId && user.deskId === item.deskId;
  return item.reporterId === user.id;
}

// Who should be told that a claim needs review.
export async function holderUserIds(item) {
  if (item.custody === 'AT_DESK') {
    const staff = await prisma.user.findMany({ where: { role: 'DESK_STAFF', deskId: item.deskId, accountStatus: 'ACTIVE' }, select: { id: true } });
    return staff.map((s) => s.id);
  }
  return [item.reporterId];
}

// Cancels every SUBMITTED/ACCEPTED claim on an item (CT5) and makes chats read-only. Used when an item is cancelled, disposed or removed.
// Returns the claimant ids so the caller can notify them after the transaction.
export async function cancelOpenClaims(tx, itemId, actorId, why) {
  const claims = await tx.claim.findMany({ where: { foundItemId: itemId, status: { in: ['SUBMITTED', 'ACCEPTED'] } } });
  for (const c of claims) {
    await tx.claim.update({ where: { id: c.id }, data: { status: 'CANCELLED', handoverCodeHash: null } });
    await tx.chatThread.updateMany({ where: { claimId: c.id }, data: { isReadOnly: true, readOnlySince: new Date() } });
    await audit(tx, actorId, 'CLAIM_CANCELLED', 'Claim', c.id, { why });
  }
  return claims.map((c) => c.claimantId);
}

// Issues (or re-issues) the handover code and opens the chat for WITH_FINDER items. Used by accept (FR-35) and upheld dispute (FR-56).
export async function acceptClaimTx(tx, claim, item, actorId) {
  const decidedAt = new Date();
  const code = deriveCode({ id: claim.id, decidedAt });
  const lock = await tx.item.updateMany({ where: { id: item.id, status: 'OPEN' }, data: { status: 'CLAIM_ACCEPTED' } });
  if (lock.count !== 1) throw conflict('This item already has an accepted claim (BR-03)');
  await tx.claim.update({
    where: { id: claim.id },
    data: { status: 'ACCEPTED', decidedAt, decidedById: actorId, rejectionReason: null, handoverCodeHash: hashCode(code), failedCodeAttempts: 0, codeWindowStart: null, codeLockedUntil: null },
  });
  if (item.custody === 'WITH_FINDER') {
    await tx.chatThread.upsert({ where: { claimId: claim.id }, create: { claimId: claim.id }, update: { isReadOnly: false, readOnlySince: null } });
  }
  await audit(tx, actorId, 'CLAIM_ACCEPTED', 'Claim', claim.id, { itemId: item.id });
}

// FR-47 / BR-09: 5 wrong codes within 30 minutes lock the code for 30 minutes.
async function checkCode(claim, entered) {
  const now = new Date();
  if (claim.codeLockedUntil && claim.codeLockedUntil > now) {
    throw new HttpError(423, `Too many wrong codes. Try again after ${claim.codeLockedUntil.toLocaleTimeString()}.`);
  }
  if (codeMatches(claim, entered)) return;
  const inWindow = claim.codeWindowStart && now - claim.codeWindowStart < 30 * 60 * 1000;
  const attempts = inWindow ? claim.failedCodeAttempts + 1 : 1;
  const locked = attempts >= 5;
  await prisma.claim.update({
    where: { id: claim.id },
    data: { failedCodeAttempts: attempts, codeWindowStart: inWindow ? claim.codeWindowStart : now, codeLockedUntil: locked ? new Date(now.getTime() + 30 * 60 * 1000) : null },
  });
  throw bad(locked ? 'Wrong code. The code is now locked for 30 minutes.' : `Wrong code. ${5 - attempts} attempt(s) left.`);
}

// FR-46..FR-50: complete a handover. Everything below happens in ONE transaction.
export async function completeHandover(claimId, actor, entered, { requireId }) {
  const claim = await prisma.claim.findUnique({ where: { id: claimId }, include: { foundItem: true } });
  if (!claim) throw new HttpError(404, 'Claim not found');
  const item = claim.foundItem;
  if (!isHolder(actor, item)) throw new HttpError(403, 'Only the current holder can complete the handover');
  if (claim.status !== 'ACCEPTED' || item.status !== 'CLAIM_ACCEPTED') throw conflict('This claim is not waiting for a handover');
  if (requireId && actor.role !== 'DESK_STAFF') throw new HttpError(403, 'Only desk personnel can do the desk handover');
  await checkCode(claim, entered);

  const rejected = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const completed = await tx.claim.updateMany({
      where: { id: claim.id, status: 'ACCEPTED' },
      data: { status: 'COMPLETED', completedAt: now, completedById: actor.id, idVerified: !!requireId, failedCodeAttempts: 0 },
    });
    if (completed.count !== 1) throw conflict('This claim is no longer waiting for a handover');
    const returned = await tx.item.updateMany({
      where: { id: item.id, status: 'CLAIM_ACCEPTED' },
      data: { status: 'RETURNED' },
    });
    if (returned.count !== 1) throw conflict('This item is no longer waiting for a handover');
    if (claim.lostItemId) await tx.item.updateMany({ where: { id: claim.lostItemId, status: 'OPEN' }, data: { status: 'RETURNED' } });
    await tx.chatThread.updateMany({ where: { claimId: claim.id }, data: { isReadOnly: true, readOnlySince: now } }); // BR-10
    const others = await tx.claim.findMany({ where: { foundItemId: item.id, status: 'SUBMITTED' } });
    for (const o of others) {
      await tx.claim.update({ where: { id: o.id }, data: { status: 'REJECTED', rejectionReason: 'Item returned to another claimant', decidedAt: now } });
      await audit(tx, actor.id, 'CLAIM_REJECTED', 'Claim', o.id, { why: 'returned to another claimant' });
    }
    await audit(tx, actor.id, 'HANDOVER_COMPLETED', 'Claim', claim.id, { itemId: item.id, idChecked: !!requireId });
    await audit(tx, actor.id, 'ITEM_RETURNED', 'Item', item.id);
    return others;
  });

  await notify(claim.claimantId, 'CLAIM_COMPLETED', `Handover of "${item.title}" is complete.`, `/items/${item.id}`);
  if (item.reporterId !== actor.id) await notify(item.reporterId, 'CLAIM_COMPLETED', `Your found item "${item.title}" has been returned.`, `/items/${item.id}`);
  for (const o of rejected) await notify(o.claimantId, 'CLAIM_REJECTED', `Your claim on "${item.title}" was rejected: item returned to another claimant.`, `/items/${item.id}`);
}
