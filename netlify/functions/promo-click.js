// POST /.netlify/functions/promo-click
// One row in frfc_promo_clicks. The body may contain only:
//   placement — "home_banner" or "become_creator_studio"
//   path      — site path, no query string
//   banner    — optional homepage banner uuid
// Anything else in the JSON is ignored and not stored. The function does
// not read Cookie, User-Agent, or client IP, and it sets no cookie.
// Banner clicks are never written to frfc_link_clicks.
//
// The migration supabase/migrations/20261223073500_frfc_promo_clicks.sql
// is applied by hand. It is not run by deploy. Until that table exists,
// the insert returns 503.

const DEFAULT_SUPABASE_URL = 'https://dsxijgrpxsfywxuffbmt.supabase.co';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PLACEMENTS = new Set(['home_banner', 'become_creator_studio']);
const WINDOW_MS = 60 * 1000;
const PER_KEY_LIMIT = 30;
const GLOBAL_LIMIT = 200;
const buckets = new Map();

function res(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
}

function rawBody(event) {
  const body = event && event.body;
  if (typeof body !== 'string' || !body) return '';
  if (body.length > 2000) return '';
  if (event.isBase64Encoded) {
    try { return Buffer.from(body, 'base64').toString('utf8'); } catch { return ''; }
  }
  return body;
}

function cleanPath(value) {
  if (typeof value !== 'string') return '';
  if (value.length < 1 || value.length > 200) return '';
  if (value[0] !== '/' || value.indexOf('//') !== -1) return '';
  if (/[?#\\@]/.test(value)) return '';
  if (!/^\/[A-Za-z0-9/._~%-]*$/.test(value)) return '';
  return value;
}

function cleanBanner(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return false;
  const banner = value.trim();
  if (!banner) return null;
  return UUID_RE.test(banner) ? banner : false;
}

function parseClick(raw) {
  if (!raw || raw.length > 1000) return null;
  let data;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const placement = typeof data.placement === 'string' ? data.placement.trim() : '';
  const path = cleanPath(data.path);
  if (!PLACEMENTS.has(placement) || !path) return null;
  const banner = cleanBanner(data.banner);
  if (banner === false) return null;
  return {
    placement,
    path,
    banner: placement === 'home_banner' ? banner : null,
  };
}

function hitBucket(name, limit, now) {
  let bucket = buckets.get(name);
  if (!bucket || now - bucket.start >= WINDOW_MS) {
    bucket = { start: now, n: 0 };
    buckets.set(name, bucket);
  }
  bucket.n += 1;
  return bucket.n <= limit;
}

function allowClick(key, nowMs) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  if (buckets.size > 500) {
    for (const [name, bucket] of buckets) {
      if (now - bucket.start >= WINDOW_MS) buckets.delete(name);
    }
  }
  if (!hitBucket('global', GLOBAL_LIMIT, now)) return false;
  if (key && !hitBucket('k:' + key, PER_KEY_LIMIT, now)) return false;
  return true;
}

function resetLimits() {
  buckets.clear();
}

exports.handler = async (event) => {
  if (!event || event.httpMethod !== 'POST') return res(405, { error: 'Method not allowed' });

  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!sbKey) return res(500, { error: 'Server misconfigured: SUPABASE_SERVICE_ROLE_KEY missing' });

  const parsed = parseClick(rawBody(event));
  if (!parsed) {
    if (!allowClick('')) return res(429, { error: 'Too many clicks' });
    return res(400, { error: 'Invalid click' });
  }
  if (!allowClick(parsed.placement)) return res(429, { error: 'Too many clicks' });

  const headers = {
    apikey: sbKey,
    Authorization: `Bearer ${sbKey}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Prefer: 'return=minimal',
  };
  const row = {
    placement: parsed.placement,
    page_path: parsed.path,
  };
  if (parsed.banner) row.banner_id = parsed.banner;

  const inserted = await fetch(`${supabaseUrl}/rest/v1/frfc_promo_clicks`, {
    method: 'POST',
    headers,
    body: JSON.stringify(row),
  });
  if (!inserted.ok) return res(503, { error: 'Click log is not ready' });
  return res(200, { ok: true });
};

exports.parseClick = parseClick;
exports.allowClick = allowClick;
exports.resetLimits = resetLimits;
exports.PER_KEY_LIMIT = PER_KEY_LIMIT;
