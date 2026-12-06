import { Router } from 'express';
import { prisma } from '../lib/db.js';
import { wrap, bad, forbidden, notFound, conflict, str, redact } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';
import { notify } from '../lib/notify.js';

const r = Router();
r.use(requireAuth);

async function loadThread(req) {
  const claim = await prisma.claim.findUnique({ where: { id: req.params.claimId }, include: { foundItem: true, thread: true } });
  if (!claim || !claim.thread) throw notFound('There is no chat for this claim');
  const isFinder = claim.foundItem.reporterId === req.user.id, isClaimant = claim.claimantId === req.user.id;
  if (!isFinder && !isClaimant) throw forbidden();
  return { claim, thread: claim.thread, isFinder };
}

// FR-41: the client polls this every 5 seconds. Senders are shown as "Finder" / "Claimant" only (information hiding).
r.get('/:claimId', wrap(async (req, res) => {
  const { thread, isFinder } = await loadThread(req);
  const msgs = await prisma.chatMessage.findMany({ where: { threadId: thread.id }, orderBy: { sentAt: 'asc' }, take: 200 });
  res.json({
    isReadOnly: thread.isReadOnly, youAre: isFinder ? 'Finder' : 'Claimant',
    messages: msgs.map((m) => ({ id: m.id, body: m.body, sentAt: m.sentAt, mine: m.senderId === req.user.id })),
  });
}));

r.post('/:claimId', wrap(async (req, res) => {
  const { claim, thread, isFinder } = await loadThread(req);
  if (thread.isReadOnly) throw conflict('This chat is read-only (BR-10)');
  const raw = str(req.body.body);
  if (!raw || raw.length > 500) throw bad('Write a message of 1 to 500 characters');
  const m = await prisma.chatMessage.create({ data: { threadId: thread.id, senderId: req.user.id, body: redact(raw) } }); // FR-40
  await notify(isFinder ? claim.claimantId : claim.foundItem.reporterId, 'CHAT_MESSAGE', `New message about "${claim.foundItem.title}"`, `/chat/${claim.id}`);
  res.status(201).json({ id: m.id, body: m.body });
}));

export default r;
