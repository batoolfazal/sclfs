import { Router } from 'express';
import { v2 as cloudinary } from 'cloudinary';
import { prisma } from '../lib/db.js';
import { wrap, bad, forbidden, notFound, conflict, HttpError, str, redact, extractKeywords, toDateOnly } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { runMatching } from '../lib/matching.js';
import { cancelOpenClaims, isHolder } from '../lib/claimsCore.js';
import { deriveCode } from '../lib/codes.js';

const r = Router();
r.use(requireAuth);

// FR-13: verify Cloudinary's stored format and byte size; browser checks alone can be bypassed.
async function validUploadedImage(image) {
  if (typeof image?.publicId !== 'string' || !image.publicId.startsWith('sclfs/') ||
      typeof image?.url !== 'string' || !image.url.startsWith('https://res.cloudinary.com/')) return false;
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: secret } = process.env;
  if (!cloudName || !apiKey || !secret) throw new HttpError(503, 'Image upload is not configured on the server');
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: secret });
  let resource;
  try {
    resource = await cloudinary.api.resource(image.publicId);
  } catch (error) {
    if (error?.http_code === 404) return false;
    throw error;
  }
  return resource.secure_url === image.url &&
    ['jpg', 'jpeg', 'png', 'webp'].includes(resource.format) &&
    resource.bytes <= 5 * 1024 * 1024;
}

// What a listing card needs. No reporter, no contact details (FR-23).
const card = {
  id: true, type: true, title: true, status: true, custody: true, eventDate: true, createdAt: true, reporterId: true,
  category: { select: { name: true } }, location: { select: { name: true } },
  images: { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 },
};
const asCard = (i, uid) => ({
  ...i,
  title: redact(i.title),
  ...(i.description === undefined ? {} : { description: redact(i.description) }),
  reporterId: undefined,
  isMine: i.reporterId === uid,
});

// FR-11..FR-14 validation. Returns { field: message }.
async function validateItem(b, { creating }) {
  const f = {};
  const title = redact(str(b.title)), description = redact(str(b.description));
  if (creating && !['LOST', 'FOUND'].includes(b.type)) f.type = 'Choose lost or found';
  if (title.length < 5 || title.length > 100) f.title = 'Title must be 5 to 100 characters';
  if (!description) f.description = 'Add a description';
  else if (description.length > 1000) f.description = 'Description can be at most 1000 characters';
  if (!(await prisma.category.findFirst({ where: { id: String(b.categoryId), isActive: true } }))) f.categoryId = 'Choose a category';
  if (!(await prisma.location.findFirst({ where: { id: String(b.locationId), isActive: true } }))) f.locationId = 'Choose a location';
  const d = toDateOnly(b.eventDate);
  if (!d) f.eventDate = 'Enter a valid date';
  else if (d > new Date()) f.eventDate = 'The date cannot be in the future';
  return f;
}

// UC05 / UC06: FR-11..FR-16, FR-20
r.post('/', wrap(async (req, res) => {
  const b = req.body;
  const f = await validateItem(b, { creating: true });
  const images = Array.isArray(b.images) ? b.images : [];
  if (images.length > 3) f.images = 'You can add at most 3 images';
  else if ((await Promise.all(images.map(validUploadedImage))).some((valid) => !valid)) f.images = 'Each image must be a valid JPG, PNG or WebP of 5 MB or less';
  let questions = [];
  if (b.type === 'FOUND') {
    questions = (Array.isArray(b.questions) ? b.questions : []).map((q) => ({ questionText: str(q?.questionText), expectedAnswer: str(q?.expectedAnswer) }));
    if (questions.length < 1 || questions.length > 3 || questions.some((q) => !q.questionText || !q.expectedAnswer || q.questionText.length > 200 || q.expectedAnswer.length > 200)) {
      f.questions = 'Add 1 to 3 verification questions, each with an expected answer';
    }
  }
  if (Object.keys(f).length) throw bad('Please fix the highlighted fields', f);

  const title = redact(str(b.title)), description = redact(str(b.description));
  const item = await prisma.$transaction(async (tx) => {
    const created = await tx.item.create({
      data: {
        type: b.type, title, description, locationDetail: str(b.locationDetail).slice(0, 200), eventDate: toDateOnly(b.eventDate),
        status: 'OPEN', custody: b.type === 'FOUND' ? 'WITH_FINDER' : null, keywords: extractKeywords(title, description),
        reporterId: req.user.id, categoryId: b.categoryId, locationId: b.locationId,
        images: { create: images.map((i, n) => ({ url: i.url, publicId: i.publicId, sortOrder: n })) },
        questions: { create: questions.map((q, n) => ({ ...q, sortOrder: n })) },
      },
    });
    await audit(tx, req.user.id, 'ITEM_REPORTED', 'Item', created.id, { type: created.type });
    return created;
  });
  res.status(201).json({ id: item.id });
  setImmediate(() => runMatching(item.id)); // FR-26: after the response
}));

// FR-21, FR-22: search + filters
r.get('/', wrap(async (req, res) => {
  const { q, type, categoryId, locationId, from, to } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const statuses = ['OPEN', 'CLAIM_ACCEPTED', 'RETURNED'];
  const where = { status: { in: statuses.includes(req.query.status) ? [req.query.status] : ['OPEN', 'CLAIM_ACCEPTED'] } };
  if (['LOST', 'FOUND'].includes(type)) where.type = type;
  if (categoryId) where.categoryId = String(categoryId);
  if (locationId) where.locationId = String(locationId);
  if (from || to) {
    where.eventDate = {};
    if (toDateOnly(from)) where.eventDate.gte = toDateOnly(from);
    if (toDateOnly(to)) where.eventDate.lte = toDateOnly(to);
  }
  const words = str(q).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (words.length) {
    where.AND = words.map((w) => ({ OR: [{ title: { contains: w, mode: 'insensitive' } }, { description: { contains: w, mode: 'insensitive' } }, { keywords: { has: w } }] }));
  }
  const [items, total] = await Promise.all([
    prisma.item.findMany({ where, select: card, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 20, take: 20 }),
    prisma.item.count({ where }),
  ]);
  res.json({ items: items.map((i) => asCard(i, req.user.id)), total, page });
}));

// FR-24: dashboard
r.get('/dashboard/me', wrap(async (req, res) => {
  const uid = req.user.id;
  const [items, claims, matches, toReview] = await Promise.all([
    prisma.item.findMany({ where: { reporterId: uid }, select: card, orderBy: { createdAt: 'desc' } }),
    prisma.claim.findMany({
      where: { claimantId: uid }, orderBy: { createdAt: 'desc' },
      include: { foundItem: { select: { id: true, title: true, status: true, custody: true, desk: { select: { name: true, openingHours: true } }, shelfLabel: true } }, thread: { select: { id: true } }, dispute: { select: { status: true } } },
    }),
    prisma.suggestedMatch.findMany({
      where: { OR: [{ lostItem: { reporterId: uid, status: 'OPEN' } }, { foundItem: { reporterId: uid, status: 'OPEN' } }] },
      include: { lostItem: { select: card }, foundItem: { select: card } }, orderBy: { score: 'desc' }, take: 30,
    }),
    // claims waiting for me as the finder (desk personnel use the Desk Portal)
    prisma.claim.findMany({
      where: { status: { in: ['SUBMITTED', 'ACCEPTED'] }, foundItem: { reporterId: uid, custody: 'WITH_FINDER' } },
      include: { foundItem: { select: { id: true, title: true } } }, orderBy: { createdAt: 'desc' },
    }),
  ]);
  res.json({
    items: items.map((i) => asCard(i, uid)),
    claims: claims.map((c) => ({
      id: c.id, status: c.status, rejectionReason: c.rejectionReason, decidedAt: c.decidedAt,
      foundItem: { ...c.foundItem, title: redact(c.foundItem.title) }, threadId: c.thread?.id || null, disputeStatus: c.dispute?.status || null,
      handoverCode: c.status === 'ACCEPTED' ? deriveCode(c) : null, // FR-25: shown here only, never e-mailed
    })),
    matches: matches.map((m) => {
      const mine = m.lostItem.reporterId === uid ? m.lostItem : m.foundItem;
      const other = mine === m.lostItem ? m.foundItem : m.lostItem;
      return { id: m.id, score: m.score, mine: asCard(mine, uid), other: asCard(other, uid) };
    }),
    toReview: toReview.map((c) => ({ id: c.id, status: c.status, foundItem: { ...c.foundItem, title: redact(c.foundItem.title) }, createdAt: c.createdAt })),
  });
}));

// FR-23, FR-38: details without contact details and without expected answers
r.get('/:id', wrap(async (req, res) => {
  const item = await prisma.item.findUnique({
    where: { id: req.params.id },
    include: {
      category: { select: { name: true } }, location: { select: { name: true } }, desk: { select: { name: true, openingHours: true } },
      images: { orderBy: { sortOrder: 'asc' }, select: { url: true } },
      questions: { orderBy: { sortOrder: 'asc' }, select: { id: true, questionText: true } },
    },
  });
  if (!item) throw notFound('Item not found');
  const mine = item.reporterId === req.user.id;
  if (['REMOVED', 'CANCELLED', 'DISPOSED'].includes(item.status) && !mine && req.user.role !== 'ADMIN') throw notFound('This listing is no longer available');
  const myClaim = await prisma.claim.findFirst({ where: { foundItemId: item.id, claimantId: req.user.id, status: { not: 'CANCELLED' } }, select: { id: true, status: true } });
  const myLostItems = item.type === 'FOUND' && !mine
    ? await prisma.item.findMany({ where: { reporterId: req.user.id, type: 'LOST', status: 'OPEN' }, select: { id: true, title: true } }) : [];
  res.json({
    item: { ...item, title: redact(item.title), description: redact(item.description), reporterId: undefined, deskId: undefined, questions: item.type === 'FOUND' ? item.questions : [] },
    isMine: mine, myClaim, myLostItems: myLostItems.map((lost) => ({ ...lost, title: redact(lost.title) })), canReview: isHolder(req.user, item),
  });
}));

// UC07: edit own OPEN listing (FR-17)
r.patch('/:id', wrap(async (req, res) => {
  const item = await prisma.item.findUnique({ where: { id: req.params.id } });
  if (!item) throw notFound();
  if (item.reporterId !== req.user.id) throw forbidden();
  if (item.status !== 'OPEN') throw conflict('Only OPEN listings can be edited');
  const merged = { ...item, ...req.body };
  const f = await validateItem({ ...merged, eventDate: merged.eventDate }, { creating: false });
  if (Object.keys(f).length) throw bad('Please fix the highlighted fields', f);
  const title = redact(str(merged.title)), description = redact(str(merged.description));
  await prisma.$transaction(async (tx) => {
    await tx.item.update({
      where: { id: item.id },
      data: { title, description, categoryId: merged.categoryId, locationId: merged.locationId, locationDetail: str(merged.locationDetail).slice(0, 200), eventDate: toDateOnly(merged.eventDate), keywords: extractKeywords(title, description) },
    });
    await audit(tx, req.user.id, 'ITEM_EDITED', 'Item', item.id);
  });
  res.json({ id: item.id });
  setImmediate(() => runMatching(item.id));
}));

// FR-18: cancel (a found item only while it is WITH_FINDER)
r.post('/:id/cancel', wrap(async (req, res) => {
  const item = await prisma.item.findUnique({ where: { id: req.params.id } });
  if (!item) throw notFound();
  if (item.reporterId !== req.user.id) throw forbidden();
  if (item.status !== 'OPEN') throw conflict('Only OPEN listings can be cancelled');
  if (item.type === 'FOUND' && item.custody !== 'WITH_FINDER') throw conflict('A found item that is at a desk cannot be cancelled');
  const claimants = await prisma.$transaction(async (tx) => {
    await tx.item.update({ where: { id: item.id }, data: { status: 'CANCELLED' } });
    await audit(tx, req.user.id, 'ITEM_CANCELLED', 'Item', item.id);
    return item.type === 'FOUND' ? cancelOpenClaims(tx, item.id, req.user.id, 'item cancelled') : [];
  });
  for (const id of claimants) await notify(id, 'CLAIM_CANCELLED', `Your claim on "${item.title}" was cancelled because the listing was cancelled.`, `/items/${item.id}`);
  res.json({ ok: true });
}));

// FR-19
r.post('/:id/recover', wrap(async (req, res) => {
  const item = await prisma.item.findUnique({ where: { id: req.params.id } });
  if (!item) throw notFound();
  if (item.reporterId !== req.user.id) throw forbidden();
  if (item.type !== 'LOST' || item.status !== 'OPEN') throw conflict('Only your OPEN lost items can be marked as recovered');
  await prisma.$transaction(async (tx) => {
    await tx.item.update({ where: { id: item.id }, data: { status: 'RETURNED' } });
    await audit(tx, req.user.id, 'ITEM_RECOVERED', 'Item', item.id);
  });
  res.json({ ok: true });
}));

export default r;
