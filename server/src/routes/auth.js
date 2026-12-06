import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/db.js';
import { wrap, bad, HttpError, str } from '../lib/util.js';
import { signSession, signToken, readToken, requireAuth, publicUser } from '../lib/auth.js';
import { sendMail } from '../lib/mail.js';
import { audit } from '../lib/audit.js';

const r = Router();
const CLIENT = () => process.env.CLIENT_URL.split(',')[0];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AFFIL = ['STUDENT', 'FACULTY', 'STAFF'];

// UC01 / FR-01
r.post('/register', wrap(async (req, res) => {
  const fullName = str(req.body.fullName), email = str(req.body.email).toLowerCase(), universityId = str(req.body.universityId);
  const affiliation = str(req.body.affiliation).toUpperCase(), password = String(req.body.password || '');
  const f = {};
  if (fullName.length < 2) f.fullName = 'Enter your full name';
  if (!EMAIL_RE.test(email)) f.email = 'Enter a valid email';
  else if (process.env.ALLOWED_EMAIL_DOMAIN && !email.endsWith('@' + process.env.ALLOWED_EMAIL_DOMAIN)) f.email = `Use your @${process.env.ALLOWED_EMAIL_DOMAIN} email`;
  if (!universityId) f.universityId = 'Enter your university ID';
  if (!AFFIL.includes(affiliation)) f.affiliation = 'Choose student, faculty or staff';
  if (password.length < 8) f.password = 'Use at least 8 characters';
  if (Object.keys(f).length) throw bad('Please fix the highlighted fields', f);

  if (await prisma.user.findUnique({ where: { email } })) throw bad('Please fix the highlighted fields', { email: 'This email is already registered' });
  if (await prisma.user.findUnique({ where: { universityId } })) throw bad('Please fix the highlighted fields', { universityId: 'This university ID is already registered' });

  const user = await prisma.user.create({ data: { fullName, email, universityId, affiliation, passwordHash: await bcrypt.hash(password, 10) } });
  await audit(null, user.id, 'USER_REGISTERED', 'User', user.id);
  const token = signToken({ sub: user.id, kind: 'verify' }, '2d');
  await sendMail(email, 'Verify your SCLFS account', `Hello ${fullName},\n\nOpen this link to verify your account:\n${CLIENT()}/verify?token=${token}\n\nThe link works for 2 days.`);
  res.status(201).json({ message: 'Account created. Check your email for the verification link.' });
}));

// FR-02
r.post('/verify', wrap(async (req, res) => {
  const p = readToken(String(req.body.token || ''), 'verify');
  if (!p) throw bad('This verification link is invalid or has expired');
  const user = await prisma.user.findUnique({ where: { id: p.sub } });
  if (!user) throw bad('This verification link is invalid');
  if (user.accountStatus === 'PENDING_VERIFICATION') await prisma.user.update({ where: { id: user.id }, data: { accountStatus: 'ACTIVE' } });
  res.json({ message: 'Email verified. You can log in now.' });
}));

// FR-03, FR-04, FR-09
r.post('/login', wrap(async (req, res) => {
  const email = str(req.body.email).toLowerCase(), password = String(req.body.password || '');
  const user = await prisma.user.findUnique({ where: { email } });
  const generic = new HttpError(401, 'Wrong email or password');
  if (!user) throw generic;
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new HttpError(423, `Too many failed attempts. Try again after ${user.lockedUntil.toLocaleTimeString()}.`);
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    const count = user.failedLoginCount + 1;
    await prisma.user.update({ where: { id: user.id }, data: count >= 5 ? { failedLoginCount: 0, lockedUntil: new Date(Date.now() + 15 * 60 * 1000) } : { failedLoginCount: count } });
    throw count >= 5 ? new HttpError(423, 'Too many failed attempts. The account is locked for 15 minutes.') : generic;
  }
  if (user.accountStatus === 'SUSPENDED') throw new HttpError(403, 'This account is suspended');
  if (user.accountStatus !== 'ACTIVE') throw new HttpError(403, 'Please verify your email first (check your inbox)');
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
  res.json({ token: signSession(user), user: publicUser(user) });
}));

// FR-05: sessions are stateless JWTs, so logging out = the client forgets the token.
r.post('/logout', (_req, res) => res.json({ message: 'Logged out' }));

// FR-06
r.post('/forgot', wrap(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { email: str(req.body.email).toLowerCase() } });
  if (user && user.accountStatus !== 'SUSPENDED') {
    // the token carries part of the old password hash, so it stops working once the password is changed
    const token = signToken({ sub: user.id, kind: 'reset', pw: user.passwordHash.slice(-10) }, '1h');
    await sendMail(user.email, 'Reset your SCLFS password', `Open this link to choose a new password (valid for 1 hour):\n${CLIENT()}/reset?token=${token}`);
  }
  res.json({ message: 'If that email is registered, a reset link has been sent.' });
}));

r.post('/reset', wrap(async (req, res) => {
  const p = readToken(String(req.body.token || ''), 'reset');
  const password = String(req.body.password || '');
  if (password.length < 8) throw bad('Please fix the highlighted fields', { password: 'Use at least 8 characters' });
  const user = p && (await prisma.user.findUnique({ where: { id: p.sub } }));
  if (!user || user.passwordHash.slice(-10) !== p.pw) throw bad('This reset link is invalid or has already been used');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(password, 10), failedLoginCount: 0, lockedUntil: null } });
  await audit(null, user.id, 'PASSWORD_RESET', 'User', user.id);
  res.json({ message: 'Password changed. You can log in now.' });
}));

// UC04 / FR-07: the email cannot be changed.
r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));
r.patch('/me', requireAuth, wrap(async (req, res) => {
  const data = {};
  if (req.body.fullName !== undefined) {
    if (str(req.body.fullName).length < 2) throw bad('Please fix the highlighted fields', { fullName: 'Enter your full name' });
    data.fullName = str(req.body.fullName);
  }
  if (req.body.affiliation !== undefined) {
    if (!AFFIL.includes(req.body.affiliation)) throw bad('Please fix the highlighted fields', { affiliation: 'Choose student, faculty or staff' });
    data.affiliation = req.body.affiliation;
  }
  if (req.body.password) {
    if (String(req.body.password).length < 8) throw bad('Please fix the highlighted fields', { password: 'Use at least 8 characters' });
    data.passwordHash = await bcrypt.hash(String(req.body.password), 10);
  }
  const user = await prisma.user.update({ where: { id: req.user.id }, data });
  res.json({ user: publicUser(user) });
}));

export default r;
