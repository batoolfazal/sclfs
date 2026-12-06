import 'dotenv/config';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const serverDir = fileURLToPath(new URL('../', import.meta.url));
let server;
let output = '';
let baseUrl;
let categoryId;
let locationId;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function unusedPort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function request(path, { token, method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  return { status: response.status, data };
}

async function ok(path, options) {
  const result = await request(path, options);
  assert(result.status >= 200 && result.status < 300, `${path} failed (${result.status}): ${result.data.error || 'request failed'}`);
  return result.data;
}

async function waitFor(predicate, message, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await predicate();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out: ${message}`);
}

async function startApi() {
  const port = await unusedPort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['src/index.js'], {
    cwd: serverDir,
    env: { ...process.env, PORT: String(port), SMTP_HOST: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { output += chunk.toString(); });
  server.stderr.on('data', (chunk) => { output += chunk.toString(); });

  await waitFor(async () => {
    if (server.exitCode !== null) throw new Error(`API exited during startup:\n${output}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      return response.ok;
    } catch {
      return false;
    }
  }, 'API startup', 20000);
}

async function stopApi() {
  if (!server || server.exitCode !== null) return;
  server.kill();
  await Promise.race([
    new Promise((resolve) => server.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  if (server.exitCode === null) server.kill('SIGKILL');
}

async function registerAndVerify(email, fullName, universityId) {
  const start = output.length;
  await ok('/auth/register', {
    method: 'POST',
    body: { fullName, email, universityId, affiliation: 'STUDENT', password: testPassword },
  });
  // With SMTP disabled the existing development mailer prints the verification URL.
  const token = await waitFor(() => {
    const mail = output.slice(start).match(new RegExp(`\\[MAIL to ${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\][\\s\\S]*?\\/verify\\?token=([^\\s]+)`));
    return mail?.[1];
  }, `verification email for ${email}`);
  await ok('/auth/verify', { method: 'POST', body: { token } });
  const login = await ok('/auth/login', { method: 'POST', body: { email, password: testPassword } });
  return login;
}

async function report(token, type, title, questions = []) {
  const item = await ok('/items', {
    token,
    method: 'POST',
    body: {
      type,
      title,
      description: `E2E test item ${title}`,
      categoryId,
      locationId,
      eventDate,
      images: [],
      questions,
    },
  });
  return item.id;
}

async function claim(token, itemId, answers = [], lostItemId) {
  return ok(`/items/${itemId}/claims`, {
    token,
    method: 'POST',
    body: { answers, ...(lostItemId ? { lostItemId } : {}) },
  });
}

async function claimCode(token, claimId) {
  const dashboard = await ok('/items/dashboard/me', { token });
  const entry = dashboard.claims.find((row) => row.id === claimId);
  assert(entry?.status === 'ACCEPTED' && /^\d{6}$/.test(entry.handoverCode), `Accepted claim ${claimId} did not show a 6-digit dashboard code`);
  return entry.handoverCode;
}

async function matchingExists(token, lostItemId, foundItemId) {
  const dashboard = await ok('/items/dashboard/me', { token });
  return dashboard.matches.find((match) => (
    match.mine.id === lostItemId && match.other.id === foundItemId && match.score >= 60
  ));
}

const runId = randomBytes(4).toString('hex');
const testPassword = `SclfsE2E-${randomBytes(8).toString('hex')}`;
const eventDate = new Date().toISOString().slice(0, 10);

try {
  assert(process.env.DATABASE_URL && process.env.DIRECT_URL, 'Set both DATABASE_URL and DIRECT_URL in server/.env.');
  const localHosts = ['localhost', '127.0.0.1', '::1', '[::1]'];
  for (const value of [process.env.DATABASE_URL, process.env.DIRECT_URL]) {
    const database = new URL(value);
    assert(localHosts.includes(database.hostname), 'E2E tests require local PostgreSQL URLs; refusing to run against a remote database.');
  }
  assert(process.env.JOB_SECRET, 'JOB_SECRET must be set in server/.env.');
  assert(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD, 'Set ADMIN_EMAIL and ADMIN_PASSWORD to the seeded local admin credentials.');
  await prisma.$connect();

  await startApi();
  const lists = await ok('/meta');
  assert(lists.categories.length && lists.locations.length && lists.desks.length, 'Run npm run seed before the E2E tests.');
  categoryId = lists.categories[0].id;
  locationId = lists.locations[0].id;
  const desk = lists.desks[0];
  const domain = process.env.ALLOWED_EMAIL_DOMAIN || 'example.test';
  const finder = await registerAndVerify(`e2e-finder-${runId}@${domain}`, 'E2E Finder', `E2E-F-${runId}`);
  const claimant = await registerAndVerify(`e2e-claimant-${runId}@${domain}`, 'E2E Claimant', `E2E-C-${runId}`);
  const admin = await ok('/auth/login', {
    method: 'POST',
    body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  });

  // Peer handover: matching, PoO claim, dashboard code, and both item status transitions (FR-26..FR-35, FR-48..FR-50).
  const peerFound = await report(finder.token, 'FOUND', `E2E peer wallet ${runId}`, [
    { questionText: 'What is inside?', expectedAnswer: 'blue card' },
    { questionText: 'What is the mark?', expectedAnswer: 'small scratch' },
  ]);
  const peerLost = await report(claimant.token, 'LOST', `E2E lost peer wallet ${runId}`);
  await waitFor(() => matchingExists(claimant.token, peerLost, peerFound), 'SuggestedMatch score >= 60');
  const peerDetail = await ok(`/items/${peerFound}`, { token: claimant.token });
  const peerClaim = await claim(claimant.token, peerFound, [
    { questionId: peerDetail.item.questions[0].id, answerText: 'blue card' },
    { questionId: peerDetail.item.questions[1].id, answerText: 'small scratch' },
  ], peerLost);
  await ok(`/claims/${peerClaim.id}/accept`, { token: finder.token, method: 'POST' });
  const peerCode = await claimCode(claimant.token, peerClaim.id);
  await ok(`/claims/${peerClaim.id}/complete`, { token: finder.token, method: 'POST', body: { code: peerCode } });
  assert((await ok(`/items/${peerFound}`, { token: finder.token })).item.status === 'RETURNED', 'Peer found item did not become RETURNED');
  assert((await ok(`/items/${peerLost}`, { token: claimant.token })).item.status === 'RETURNED', 'Linked lost item did not become RETURNED');
  console.log('PASS peer handover and linked item return');

  // Desk handover: only the assigned desk staff can receive/review/complete it (FR-43..FR-50, BR-08).
  const staff = await registerAndVerify(`e2e-desk-${runId}@${domain}`, 'E2E Desk Staff', `E2E-D-${runId}`);
  await ok(`/admin/users/${staff.user.id}`, {
    token: admin.token,
    method: 'PATCH',
    body: { role: 'DESK_STAFF', deskId: desk.id },
  });
  const deskFound = await report(finder.token, 'FOUND', `E2E desk keys ${runId}`, [
    { questionText: 'What is the tag?', expectedAnswer: 'silver' },
    { questionText: 'How many keys?', expectedAnswer: 'two' },
  ]);
  await ok(`/desk/items/${deskFound}/receive`, { token: staff.token, method: 'POST', body: { shelfLabel: `E2E-${runId}` } });
  const deskDetail = await ok(`/items/${deskFound}`, { token: claimant.token });
  const deskClaim = await claim(claimant.token, deskFound, deskDetail.item.questions.map((q, i) => ({
    questionId: q.id,
    answerText: i === 0 ? 'silver' : 'two',
  })));
  const inventory = await ok('/desk/inventory', { token: staff.token });
  assert(inventory.items.some((item) => item.id === deskFound), 'Received item is missing from assigned desk inventory');
  await ok(`/claims/${deskClaim.id}/accept`, { token: staff.token, method: 'POST' });
  const deskCode = await claimCode(claimant.token, deskClaim.id);
  await ok(`/desk/claims/${deskClaim.id}/complete`, { token: staff.token, method: 'POST', body: { code: deskCode, idChecked: true } });
  assert((await ok(`/items/${deskFound}`, { token: finder.token })).item.status === 'RETURNED', 'Desk item did not become RETURNED');
  console.log('PASS desk handover and assigned-desk inventory');

  // Failed codes lock after the fifth error in the 30-minute window (FR-47, BR-09).
  const lockFound = await report(finder.token, 'FOUND', `E2E lockout phone ${runId}`, [
    { questionText: 'What colour?', expectedAnswer: 'green' },
    { questionText: 'What brand?', expectedAnswer: 'test' },
  ]);
  const lockDetail = await ok(`/items/${lockFound}`, { token: claimant.token });
  const lockClaim = await claim(claimant.token, lockFound, lockDetail.item.questions.map((q) => ({ questionId: q.id, answerText: 'test answer' })));
  await ok(`/claims/${lockClaim.id}/accept`, { token: finder.token, method: 'POST' });
  const lockCode = await claimCode(claimant.token, lockClaim.id);
  const wrongCode = lockCode === '000000' ? '000001' : '000000';
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await request(`/claims/${lockClaim.id}/complete`, { token: finder.token, method: 'POST', body: { code: wrongCode } });
    assert(result.status === 400, `Wrong-code attempt ${attempt + 1} returned ${result.status}, expected 400`);
  }
  const locked = await request(`/claims/${lockClaim.id}/complete`, { token: finder.token, method: 'POST', body: { code: lockCode } });
  assert(locked.status === 423, `Code was not locked after five wrong attempts (got ${locked.status})`);
  console.log('PASS handover code lockout');

  // Rejection dispute upheld by an admin re-accepts the claim with a new code (FR-36, FR-55, FR-56, BR-06).
  const disputeFound = await report(finder.token, 'FOUND', `E2E dispute bag ${runId}`, [
    { questionText: 'What colour?', expectedAnswer: 'red' },
    { questionText: 'What mark?', expectedAnswer: 'dot' },
  ]);
  const disputeDetail = await ok(`/items/${disputeFound}`, { token: claimant.token });
  const disputedClaim = await claim(claimant.token, disputeFound, disputeDetail.item.questions.map((q) => ({ questionId: q.id, answerText: 'answer' })));
  await ok(`/claims/${disputedClaim.id}/accept`, { token: finder.token, method: 'POST' });
  const oldCode = await claimCode(claimant.token, disputedClaim.id);
  await ok(`/claims/${disputedClaim.id}/reject`, { token: finder.token, method: 'POST', body: { reason: 'The proof needs another review.' } });
  const dispute = await ok(`/claims/${disputedClaim.id}/dispute`, { token: claimant.token, method: 'POST', body: { reason: 'I can provide additional proof of ownership.' } });
  await ok(`/admin/disputes/${dispute.id}/resolve`, { token: admin.token, method: 'POST', body: { action: 'UPHOLD', note: 'Additional proof accepted.' } });
  const newCode = await claimCode(claimant.token, disputedClaim.id);
  assert(newCode !== oldCode, 'Upheld dispute did not issue a new handover code');
  console.log('PASS rejection, timely dispute, and upheld re-acceptance');

  // Disposal cancels submitted claims for desk items over 90 days old (FR-51, BR-05).
  const disposeFound = await report(finder.token, 'FOUND', `E2E disposal umbrella ${runId}`, [
    { questionText: 'What colour?', expectedAnswer: 'black' },
    { questionText: 'What handle?', expectedAnswer: 'wood' },
  ]);
  const disposeDetail = await ok(`/items/${disposeFound}`, { token: claimant.token });
  const disposeClaim = await claim(claimant.token, disposeFound, disposeDetail.item.questions.map((q) => ({ questionId: q.id, answerText: 'answer' })));
  await ok(`/desk/items/${disposeFound}/receive`, { token: staff.token, method: 'POST', body: { shelfLabel: `OLD-${runId}` } });
  await prisma.item.update({ where: { id: disposeFound }, data: { deskReceivedAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) } });
  const disposal = await ok('/jobs/dispose', {
    method: 'POST',
    method: 'POST',
    headers: { 'x-job-secret': process.env.JOB_SECRET },
  });
  assert(disposal.disposed >= 1, 'Disposal job did not dispose the aged desk item');
  assert((await ok(`/items/${disposeFound}`, { token: finder.token })).item.status === 'DISPOSED', 'Aged desk item did not become DISPOSED');
  assert((await prisma.claim.findUnique({ where: { id: disposeClaim.id } })).status === 'CANCELLED', 'Disposal did not cancel its submitted claim');
  console.log('PASS 90-day desk disposal and claim cancellation');
} catch (error) {
  console.error(error.message);
  if (output) console.error('Local API output:\n' + output);
  process.exitCode = 1;
} finally {
  await stopApi();
  await prisma.$disconnect();
}
