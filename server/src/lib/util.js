// Small helpers shared by all routes.
export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields; // optional { fieldName: "message" } so the client can show errors next to fields (FR-12)
  }
}
export const bad = (msg, fields) => new HttpError(400, msg, fields);
export const forbidden = (msg = 'You are not allowed to do this') => new HttpError(403, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg) => new HttpError(409, msg);

// Wrap async route handlers so errors reach the error middleware.
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const str = (v) => (typeof v === 'string' ? v.trim() : '');

// FR-40: hide phone numbers and e-mail addresses in chat messages.
export function redact(text) {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED]')
    .replace(/(\+?\d[\d\s\-().]{7,}\d)/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[REDACTED]' : m));
}

const STOP = new Set('the a an and or of to in on at is it my i was with for from this that have has near by are be were as'.split(' '));
// FR-16: simple keyword extraction.
export function extractKeywords(...texts) {
  const words = texts.join(' ').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
  return [...new Set(words.filter((w) => w.length > 2 && !STOP.has(w)))].slice(0, 30);
}

export const normalize = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

export const DAY = 24 * 60 * 60 * 1000;
export const toDateOnly = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
