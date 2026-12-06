import { Router } from 'express';
import { prisma } from '../lib/db.js';
import { wrap } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';

const r = Router();
r.use(requireAuth);

// UC18 / FR-53
r.get('/', wrap(async (req, res) => {
  const [list, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.notification.count({ where: { userId: req.user.id, isRead: false } }),
  ]);
  res.json({ notifications: list, unread });
}));
r.post('/read-all', wrap(async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: req.user.id, isRead: false }, data: { isRead: true } });
  res.json({ ok: true });
}));
r.post('/:id/read', wrap(async (req, res) => {
  await prisma.notification.updateMany({ where: { id: req.params.id, userId: req.user.id }, data: { isRead: true } });
  res.json({ ok: true });
}));

export default r;
