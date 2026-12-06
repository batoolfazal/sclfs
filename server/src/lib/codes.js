import crypto from 'crypto';

// FR-25 + FR-35: the code must be shown on the claimant's dashboard but stored only as a hash.
// So it is derived (HMAC) from the claim id + the decision time; changing decidedAt issues a NEW code (FR-56).
export function deriveCode(claim) {
  const h = crypto.createHmac('sha256', process.env.CODE_SECRET).update(`${claim.id}:${new Date(claim.decidedAt).getTime()}`).digest();
  return String(h.readUInt32BE(0) % 1000000).padStart(6, '0');
}
export const hashCode = (code) => crypto.createHash('sha256').update(code).digest('hex');
export const codeMatches = (claim, entered) => {
  if (!claim.handoverCodeHash || !/^\d{6}$/.test(String(entered))) return false;
  const a = Buffer.from(hashCode(String(entered)));
  const b = Buffer.from(claim.handoverCodeHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
