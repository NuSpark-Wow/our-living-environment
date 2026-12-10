// Shared helpers for Our Living Environment (domain lock, saving, visitor limits)
// Saving: connect the learnwow-usage Upstash database to this Vercel project (Storage tab).
// That adds KV_REST_API_URL and KV_REST_API_TOKEN automatically. Without it the tool still works,
// it just writes every topic fresh each visit.

const ALLOWED_DOMAINS = ['nusparklearnwow.com', 'nusparkpublishing.com', 'nusparkmarketing.com', 'localhost'];

function originOk(req) {
  if (String(process.env.LOCK_OFF || '') === '1') return true;
  const src = req.headers.origin || req.headers.referer || '';
  if (!src) return false;
  let host = '';
  try { host = new URL(src).hostname; } catch (e) { return false; }
  const ownHost = (req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0];
  if (host === ownHost || host === '127.0.0.1') return true;
  return ALLOWED_DOMAINS.some(d => host === d || host.endsWith('.' + d));
}

function kvReady() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

async function kvCmd(cmd) {
  if (!kvReady()) return null;
  try {
    const r = await fetch(process.env.KV_REST_API_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.KV_REST_API_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(cmd)
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d.result;
  } catch (e) { return null; }
}

async function kvGet(key) {
  const v = await kvCmd(['GET', key]);
  if (!v) return null;
  try { return JSON.parse(v); } catch (e) { return null; }
}

async function kvSet(key, value, seconds) {
  return kvCmd(['SET', key, JSON.stringify(value), 'EX', String(seconds)]);
}

// Simple per-visitor daily limit (only active when the Upstash database is connected)
async function overLimit(req, bucket) {
  if (!kvReady()) return false;
  const max = parseInt(process.env.YLE_DAILY_LIMIT || '150', 10);
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'x').split(',')[0].trim();
  const day = new Date().toISOString().slice(0, 10);
  const key = 'yle:lim:' + bucket + ':' + day + ':' + ip;
  const n = await kvCmd(['INCR', key]);
  if (n === 1) await kvCmd(['EXPIRE', key, '90000']);
  return typeof n === 'number' && n > max;
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (e) { return {}; }
}

module.exports = { originOk, kvGet, kvSet, overLimit, readBody, kvReady };
