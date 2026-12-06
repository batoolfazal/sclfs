import { prisma } from './db.js';
import { notify } from './notify.js';
import { DAY } from './util.js';
import { scorePair } from './score.js';

// FR-26..FR-30. Called AFTER the HTTP response has been sent. Never throws.
export async function runMatching(itemId) {
  try {
    const item = await prisma.item.findUnique({ where: { id: itemId } });
    if (!item || item.status !== 'OPEN') return;
    const opposite = item.type === 'LOST' ? 'FOUND' : 'LOST';
    const from = new Date(item.eventDate.getTime() - 14 * DAY);
    const to = new Date(item.eventDate.getTime() + 14 * DAY);
    const candidates = await prisma.item.findMany({
      where: { type: opposite, status: 'OPEN', eventDate: { gte: from, lte: to }, NOT: { reporterId: item.reporterId } },
    });
    for (const c of candidates) {
      const score = scorePair(item, c);
      if (score < 60) continue;
      const lost = item.type === 'LOST' ? item : c;
      const found = item.type === 'FOUND' ? item : c;
      const where = { lostItemId_foundItemId: { lostItemId: lost.id, foundItemId: found.id } };
      const existing = await prisma.suggestedMatch.findUnique({ where });
      if (existing) {
        await prisma.suggestedMatch.update({ where, data: { score } });
      } else {
        await prisma.suggestedMatch.create({ data: { lostItemId: lost.id, foundItemId: found.id, score } });
        await notify(lost.reporterId, 'MATCH_FOUND', `Possible match for your lost item "${lost.title}"`, `/items/${found.id}`);
        await notify(found.reporterId, 'MATCH_FOUND', `Possible owner for the item you found: "${found.title}"`, `/items/${lost.id}`);
      }
    }
  } catch (e) {
    console.error('Matching failed:', e.message);
  }
}
