// Serves homepage promo banner images from this origin with CDN cache
// headers. Banner rows store the public Supabase Storage URL; browsers
// should load the first-party path so Storage egress stays off the
// Free-plan budget. Same clean-header rule as article-cover.js.

const DEFAULT_SUPABASE_URL = 'https://dsxijgrpxsfywxuffbmt.supabase.co';

const CONTENT_TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
};

exports.handler = async (event) => {
  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const rawPath = event.rawUrl
    ? (() => { try { return new URL(event.rawUrl).pathname; } catch { return event.path || ''; } })()
    : (event.path || '');
  const match = rawPath.match(/^\/promo-images\/([a-zA-Z0-9._-]+)$/);
  if (!match) return { statusCode: 404, headers: { 'Content-Type': 'text/plain' }, body: 'Not found' };
  const filename = match[1];

  const upstreamUrl = `${supabaseUrl}/storage/v1/object/public/promos/${filename}`;
  let upstream;
  try {
    upstream = await fetch(upstreamUrl);
  } catch {
    return { statusCode: 502, headers: { 'Content-Type': 'text/plain' }, body: 'Failed to fetch promo image' };
  }
  if (!upstream.ok) return { statusCode: 404, headers: { 'Content-Type': 'text/plain' }, body: 'Not found' };

  const ext = (filename.split('.').pop() || '').toLowerCase();
  const contentType = CONTENT_TYPES[ext] || upstream.headers.get('content-type') || 'application/octet-stream';
  const buffer = Buffer.from(await upstream.arrayBuffer());

  return {
    statusCode: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=86400',
      'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=86400, stale-while-revalidate=86400',
    },
    body: buffer.toString('base64'),
    isBase64Encoded: true,
  };
};
