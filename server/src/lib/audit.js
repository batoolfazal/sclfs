import { prisma } from './db.js';

// NFR-SEC-04. Pass `tx` to write inside a transaction.
export function audit(tx, actorId, action, entityType, entityId, details) {
  return (tx || prisma).auditLog.create({
    data: { actorId: actorId || null, action, entityType, entityId, details: details ?? undefined },
  });
}
