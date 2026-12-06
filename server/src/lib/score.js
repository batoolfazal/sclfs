import { DAY } from './util.js';

// Table 4.1: category 40, location 30, date 20, keywords 10.
export function scorePair(a, b) {
  let score = 0;
  if (a.categoryId === b.categoryId) score += 40;
  if (a.locationId === b.locationId) score += 30;
  const gapDays = Math.abs(new Date(a.eventDate) - new Date(b.eventDate)) / DAY;
  score += Math.max(0, 20 * (1 - gapDays / 14)); // same day = 20, falls in a line to 0 at 14 days
  const ka = new Set(a.keywords), kb = new Set(b.keywords);
  const common = [...ka].filter((k) => kb.has(k)).length;
  const union = new Set([...ka, ...kb]).size;
  if (union) score += 10 * (common / union);
  return Math.round(score);
}

