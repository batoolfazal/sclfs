import jwt from 'jsonwebtoken';
import { prisma } from './db.js';
import { HttpError, wrap } from './util.js';

export const signSession = (user) => jwt.sign({ sub: user.id, kind: 'session' }, process.env.JWT_SECRET, { expiresIn: '7d' });
export const signToken = (payload, expiresIn) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn });
export function readToken(t, kind) {
  try {
    const p = jwt.verify(t, process.env.JWT_SECRET);
    return p.kind === kind ? p : null;
  } catch {
    return null;
  }
}

// FR-08 / NFR-SEC-05: every protected request is checked on the server.
export const requireAuth = wrap(async (req, _res, next) => {
  const h = req.headers.authorization || '';
  const p = h.startsWith('Bearer ') ? readToken(h.slice(7), 'session') : null;
  if (!p) throw new HttpError(401, 'Please log in');
  const user = await prisma.user.findUnique({ where: { id: p.sub } });
  if (!user) throw new HttpError(401, 'Please log in');
  if (user.accountStatus === 'SUSPENDED') throw new HttpError(403, 'This account is suspended'); // FR-09
  if (user.accountStatus !== 'ACTIVE') throw new HttpError(403, 'Please verify your email first'); // BR-01
  req.user = user;
  next();
});

export const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(new HttpError(403, 'You are not allowed to do this'));

// Desk Personnel and Administrators can do everything a Registered User can, so ADMIN passes desk checks too.
export const requireDesk = requireRole('DESK_STAFF', 'ADMIN');
export const requireAdmin = requireRole('ADMIN');

export const publicUser = (u) => ({
  id: u.id, fullName: u.fullName, email: u.email, universityId: u.universityId,
  affiliation: u.affiliation, role: u.role, deskId: u.deskId,
});
