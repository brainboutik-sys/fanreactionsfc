const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const root = path.join(__dirname, '..');

function withCwd(fn) {
  const prev = process.cwd();
  process.chdir(root);
  return Promise.resolve().then(fn).finally(() => process.chdir(prev));
}

test('creator pages use one self-hosted 1200x630 card for og and twitter images', async () => {
  const { handler } = require('../netlify/functions/creator-og.js');
  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetch = global.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('team=eq')) return { ok: true, json: async () => [] };
    if (u.includes('frfc_streamers')) {
      return {
        ok: true,
        json: async () => [{
          name: 'UnitedStand',
          slug: 'unitedstand',
          team: 'Man United',
          description: null,
          subscriber_count: 2350000,
          channel_url: 'https://www.youtube.com/@UnitedStand',
          avatar_url: 'https://yt3.ggpht.com/example=s800',
        }],
      };
    }
    return { ok: true, json: async () => [] };
  };
  try {
    await withCwd(async () => {
      const res = await handler({ path: '/creators/unitedstand' });
      assert.equal(res.statusCode, 200);
      const og = res.body.match(/<meta property="og:image" content="([^"]+)">/);
      const secure = res.body.match(/<meta property="og:image:secure_url" content="([^"]+)">/);
      const twitter = res.body.match(/<meta name="twitter:image" content="([^"]+)">/);
      assert.ok(og && secure && twitter);
      assert.equal(og[1], secure[1]);
      assert.equal(og[1], twitter[1]);
      assert.match(og[1], /^https:\/\/fanreactionsfc\.com\/img\/og-social-card\.[a-f0-9]{12}\.jpg$/);
      assert.doesNotMatch(og[1], /yt3\.ggpht\.com/);
      assert.match(res.body, /<meta name="twitter:card" content="summary_large_image">/);
      assert.match(res.body, /<meta property="og:image:width" content="1200">/);
      assert.match(res.body, /<meta property="og:image:height" content="630">/);
      assert.match(res.body, /<meta property="og:image:type" content="image\/jpeg">/);
    });
  } finally {
    global.fetch = origFetch;
    if (prev === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});
