import { prisma } from './db.js';
import { sendMail } from './mail.js';
import { redact } from './util.js';

// FR-52: these types also send an e-mail. Everything else is in-app only.
const EMAIL_TYPES = new Set(['MATCH_FOUND', 'CLAIM_ACCEPTED', 'CLAIM_REJECTED', 'ITEM_AT_DESK', 'DISPUTE_RESOLVED']);

// Creates the in-app notification; e-mails (without codes or phone numbers) for the types above.
export async function notify(userId, type, message, linkPath = '', tx) {
  const db = tx || prisma;
  const safeMessage = redact(message);
  const n = await db.notification.create({ data: { userId, type, message: safeMessage, linkPath } });
  if (EMAIL_TYPES.has(type)) {
    // fire and forget, outside any transaction
    prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).then((u) => {
      if (u) sendMail(u.email, `SCLFS: ${safeMessage}`, `${safeMessage}\n\nOpen SCLFS to see the details: ${process.env.CLIENT_URL?.split(',')[0] || ''}${linkPath}`);
    });
  }
  return n;
}

export async function notifyAdmins(type, message, linkPath = '') {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', accountStatus: 'ACTIVE' }, select: { id: true } });
  await Promise.all(admins.map((a) => notify(a.id, type, message, linkPath)));
}
