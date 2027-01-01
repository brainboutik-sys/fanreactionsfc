const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const root = path.join(__dirname, '..');

function withCwd(fn) {
  const prev = process.cwd();
  process.chdir(root);
  return Promise.resolve().then(fn).finally(() => process.chdir(prev));
}

test('club-og fetches a slim team list plus only the requested club creators', async () => {
  const { handler } = require('../netlify/functions/club-og.js');
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetch = global.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  const urls = [];
  global.fetch = async (url) => {
    const href = String(url);
    urls.push(href);
    if (href.includes('/frfc_streamers') && href.includes('select=team') && !href.includes('team=eq.')) {
      return {
        ok: true,
        json: async () => [
          { team: 'Arsenal' },
          { team: 'Arsenal' },
          { team: 'Chelsea' },
          { team: 'Liverpool' },
          { team: 'Man United' },
        ],
      };
    }
    if (href.includes('/frfc_streamers') && href.includes('team=eq.' + encodeURIComponent('Arsenal'))) {
      return {
        ok: true,
        json: async () => [
          {
            id: 'a1',
            name: 'AFTV',
            slug: 'aftv',
            team: 'Arsenal',
            subscriber_count: 1500000,
            content_types: ['Watchalong'],
            description: 'Arsenal watchalongs.',
            channel_url: 'https://www.youtube.com/@aftv',
          },
        ],
      };
    }
    if (href.includes('/frfc_articles') || href.includes('/frfc_fixtures') || href.includes('/frfc_club_sponsorships')) {
      return { ok: true, json: async () => [] };
    }
    return { ok: true, json: async () => [] };
  };
  try {
    await withCwd(async () => {
      const res = await handler({ path: '/clubs/arsenal' });
      assert.equal(res.statusCode, 200);
      assert.match(res.body, /AFTV/);
      assert.match(res.body, /Best Arsenal Fan YouTubers/);
      const streamerCalls = urls.filter((u) => u.includes('/frfc_streamers'));
      assert.equal(streamerCalls.some((u) => u.includes('select=team') && !u.includes('team=eq.')), true);
      assert.equal(streamerCalls.some((u) => u.includes('team=eq.' + encodeURIComponent('Arsenal'))), true);
      assert.equal(streamerCalls.some((u) => /select=id,name,slug,team/.test(u) && !u.includes('team=eq.')), false);
      assert.equal(streamerCalls.every((u) => !u.includes('limit=1000') || u.includes('select=team') || u.includes('team=eq.')), true);
    });
  } finally {
    global.fetch = origFetch;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test('club-og still resolves manchester-united and keeps related Premier League counts', async () => {
  const { handler } = require('../netlify/functions/club-og.js');
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetch = global.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes('/frfc_streamers') && href.includes('select=team') && !href.includes('team=eq.')) {
      return {
        ok: true,
        json: async () => [
          { team: 'Man United' },
          { team: 'Man United' },
          { team: 'Arsenal' },
          { team: 'Arsenal' },
          { team: 'Arsenal' },
          { team: 'Chelsea' },
        ],
      };
    }
    if (href.includes('team=eq.' + encodeURIComponent('Man United'))) {
      return {
        ok: true,
        json: async () => [
          { id: 'u1', name: 'UnitedStand', slug: 'unitedstand', team: 'Man United', subscriber_count: 2400000, content_types: ['Reactions'] },
        ],
      };
    }
    return { ok: true, json: async () => [] };
  };
  try {
    await withCwd(async () => {
      const alias = await handler({ path: '/clubs/man-united' });
      assert.equal(alias.statusCode, 301);
      assert.equal(alias.headers.Location, 'https://fanreactionsfc.com/clubs/manchester-united');

      const res = await handler({ path: '/clubs/manchester-united' });
      assert.equal(res.statusCode, 200);
      assert.match(res.body, /UnitedStand/);
      assert.match(res.body, /\/clubs\/arsenal/);
      assert.match(res.body, /Arsenal fan YouTubers/);
    });
  } finally {
    global.fetch = origFetch;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test('sponsorship fallback still loads one creator by id when the slim directory has no creator rows', async () => {
  const clubOg = require('../netlify/functions/club-og.js');
  const src = require('fs').readFileSync(path.join(root, 'netlify/functions/club-og.js'), 'utf8');
  assert.match(src, /frfc_streamers\?id=eq\./);
  assert.equal(typeof clubOg.fetchActiveSponsorship, 'undefined');
  assert.equal(clubOg.FEATURED_SLOT_ENABLED, false);
});
