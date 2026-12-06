import { Router } from 'express';
import { v2 as cloudinary } from 'cloudinary';
import { prisma } from '../lib/db.js';
import { wrap, HttpError } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';

const r = Router();

// Lists used by forms and filters (only active ones).
r.get('/meta', wrap(async (_req, res) => {
  const [categories, locations, desks] = await Promise.all([
    prisma.category.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
    prisma.location.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
    prisma.desk.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, openingHours: true } }),
  ]);
  res.json({ categories, locations, desks });
}));

// FR-20: the browser uploads straight to Cloudinary using a signature made here (the API secret never leaves the server).
r.post('/uploads/sign', requireAuth, (_req, res) => {
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: secret } = process.env;
  if (!cloudName || !apiKey || !secret) throw new HttpError(503, 'Image upload is not configured on the server');
  const params = { timestamp: Math.round(Date.now() / 1000), folder: 'sclfs', allowed_formats: 'jpg,jpeg,png,webp' };
  const signature = cloudinary.utils.api_sign_request(params, secret);
  res.json({ cloudName, apiKey, signature, ...params });
});

export default r;
