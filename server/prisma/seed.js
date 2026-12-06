import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

if (!process.env.ADMIN_PASSWORD) {
  throw new Error('Set ADMIN_PASSWORD in server/.env before seeding.');
}

const prisma = new PrismaClient();

// Safe to run more than once.
const categories = ['Electronics', 'Wallet / Cards', 'ID / University card', 'Keys', 'Bag / Backpack', 'Clothing', 'Books / Stationery', 'Bottle / Lunch box', 'Glasses', 'Other'];
const locations = ['Library', 'Academic Block', 'Cafeteria', 'Mosque', 'Sports Complex', 'Hostel Area', 'Auditorium', 'Parking / Gate', 'Lab Block', 'Other'];
for (const name of categories) await prisma.category.upsert({ where: { name }, update: {}, create: { name } });
for (const name of locations) await prisma.location.upsert({ where: { name }, update: {}, create: { name } });
const desk = await prisma.desk.upsert({ where: { name: 'Security Office' }, update: {}, create: { name: 'Security Office', openingHours: 'Mon-Sat 8:00-17:00' } });

const email = process.env.ADMIN_EMAIL || 'admin@giki.edu.pk';
await prisma.user.upsert({
  where: { email }, update: {},
  create: { fullName: 'SCLFS Admin', email, universityId: 'ADMIN-001', affiliation: 'STAFF', role: 'ADMIN', accountStatus: 'ACTIVE', passwordHash: await bcrypt.hash(process.env.ADMIN_PASSWORD, 10) },
});
console.log('Seeded. Admin:', email, '| Desk:', desk.name);
await prisma.$disconnect();
