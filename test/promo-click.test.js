const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const click = require('../netlify/functions/promo-click.js');
const { promoSlotHTML } = require('../js/lib/promo.js');
const { studioPromoHTML } = require('../js/lib/studio-promo.js');

const BANNER = '8e5c14d1-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';
const SERVICE = 'service-role-test-key';

function json(status, data) {
  const text = data == null ? '' : (typeof data === 'string' ? data : JSON.stringify(data));
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (text ? JSON.parse(text) : null),
    text: async () => text,
  };
}

async function withClickEnv(fetchImpl, fn) {
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = global.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
  global.fetch = fetchImpl;
  click.resetLimits();
  try {
    return await fn();
  } finally {
    click.resetLimits();
    global.fetch = prevFetch;
    if (prevUrl == null) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
}

function post(body, extraHeaders) {
  return {
    httpMethod: 'POST',
    headers: Object.assign({
      cookie: 'sb-access-token=secret',
      'user-agent': 'TestBrowser/1.0',
      'x-forwarded-for': '203.0.113.5',
    }, extraHeaders || {}),
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

test('a homepage banner click stores only placement, banner, and path', async () => {
  const inserts = [];
  const res = await withClickEnv(async (url, options = {}) => {
    const href = String(url);
    assert.equal(href.includes('frfc_link_clicks'), false);
    if (href.includes('frfc_promo_clicks')) {
      assert.notEqual(options.method, 'DELETE');
      inserts.push(JSON.parse(options.body));
      assert.equal(options.headers.Authorization, 'Bearer ' + SERVICE);
      return json(201, null);
    }
    return json(500, { message: 'unexpected' });
  }, () => click.handler(post({
    placement: 'home_banner',
    path: '/',
    banner: BANNER,
    email: 'fan@example.com',
    userId: USER,
    ip: '203.0.113.5',
    userAgent: 'TestBrowser/1.0',
  })));
  assert.equal(res.statusCode, 200);
  assert.equal(inserts.length, 1);
  assert.deepEqual(inserts[0], {
    placement: 'home_banner',
    page_path: '/',
    banner_id: BANNER,
  });
  assert.equal(JSON.stringify(inserts[0]).includes('203.0.113.5'), false);
  assert.equal(JSON.stringify(inserts[0]).includes('fan@example.com'), false);
  assert.equal(JSON.stringify(inserts[0]).includes(USER), false);
});

test('a become-a-creator studio click is stored as its own placement', async () => {
  const inserts = [];
  const res = await withClickEnv(async (url, options = {}) => {
    const href = String(url);
    assert.equal(href.includes('frfc_link_clicks'), false);
    if (href.includes('frfc_promo_clicks')) {
      inserts.push(JSON.parse(options.body));
      return json(201, null);
    }
    return json(500, { message: 'unexpected' });
  }, () => click.handler(post({
    placement: 'become_creator_studio',
    path: '/become-a-creator',
    banner: BANNER,
  })));
  assert.equal(res.statusCode, 200);
  assert.equal(inserts.length, 1);
  assert.deepEqual(inserts[0], {
    placement: 'become_creator_studio',
    page_path: '/become-a-creator',
  });
});

test('unknown placements, bad paths, bad banners, and non-POST requests are rejected', async () => {
  let inserts = 0;
  const fetchImpl = async (url) => {
    inserts += 1;
    return json(500, { message: 'should not insert ' + url });
  };

  const get = await withClickEnv(fetchImpl, () => click.handler({ httpMethod: 'GET' }));
  assert.equal(get.statusCode, 405);
  assert.equal(inserts, 0);

  const unknown = await withClickEnv(fetchImpl, () => click.handler(post({
    placement: 'advertise_here', path: '/',
  })));
  assert.equal(unknown.statusCode, 400);

  click.resetLimits();
  const query = await withClickEnv(fetchImpl, () => click.handler(post({
    placement: 'home_banner', path: '/?email=fan@example.com',
  })));
  assert.equal(query.statusCode, 400);

  click.resetLimits();
  const badBanner = await withClickEnv(fetchImpl, () => click.handler(post({
    placement: 'home_banner', path: '/', banner: 'not-a-uuid',
  })));
  assert.equal(badBanner.statusCode, 400);
  assert.equal(inserts, 0);

  assert.equal(click.parseClick(JSON.stringify({
    placement: 'home_banner', path: '/',
  })).banner, null);
});

test('the same placement is rate limited without using an address', async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes('frfc_promo_clicks')) return json(201, null);
    return json(500, { message: 'unexpected' });
  };
  await withClickEnv(fetchImpl, async () => {
    const body = { placement: 'home_banner', path: '/' };
    for (let i = 0; i < click.PER_KEY_LIMIT; i++) {
      const ok = await click.handler(post(body));
      assert.equal(ok.statusCode, 200, 'click ' + i);
    }
    const blocked = await click.handler(post(body));
    assert.equal(blocked.statusCode, 429);
  });
});

test('a missing promo clicks table returns 503', async () => {
  const res = await withClickEnv(async (url) => {
    if (String(url).includes('frfc_promo_clicks')) {
      return json(404, { code: 'PGRST205', message: 'Could not find the table frfc_promo_clicks' });
    }
    return json(500, { message: 'unexpected' });
  }, () => click.handler(post({ placement: 'home_banner', path: '/' })));
  assert.equal(res.statusCode, 503);
});

test('the migration is service-role only and the client sends no visitor id', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261223073500_frfc_promo_clicks.sql'), 'utf8');
  const rollback = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261223073500_frfc_promo_clicks.rollback.sql'), 'utf8');
  assert.match(sql, /Not applied by the app or by CI/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.frfc_promo_clicks from public, anon, authenticated/);
  assert.match(sql, /revoke truncate on table public\.frfc_promo_clicks from anon, authenticated/);
  assert.match(sql, /grant select, insert, delete on table public\.frfc_promo_clicks to service_role/);
  assert.match(sql, /frfc_promo_click_counts/);
  assert.match(sql, /home_banner/);
  assert.match(sql, /become_creator_studio/);
  assert.match(sql, /interval '7 days'/);
  assert.match(sql, /interval '30 days'/);
  assert.match(sql, /90 days/);
  const table = sql.slice(sql.indexOf('create table'), sql.indexOf(');'));
  assert.doesNotMatch(table, /ip_address|user_agent|user_id|cookie/i);
  assert.match(rollback, /drop view if exists public\.frfc_promo_click_counts/);
  assert.match(rollback, /drop table if exists public\.frfc_promo_clicks/);
  assert.doesNotMatch(sql, /frfc_link_clicks_link_type_check/);

  const app = fs.readFileSync(path.join(__dirname, '..', 'js/app.js'), 'utf8');
  const fn = app.match(/function sendPromoClick\(placement, banner\) \{[\s\S]*?\n\}/);
  assert.ok(fn);
  assert.match(fn[0], /keepalive:\s*true/);
  assert.match(fn[0], /credentials:\s*'omit'/);
  assert.match(fn[0], /location\.pathname/);
  assert.match(fn[0], /promo-click/);
  assert.doesNotMatch(fn[0], /localStorage|sessionStorage|userAgent|currentUser|cookie|fingerprint/i);
  assert.doesNotMatch(fn[0], /preventDefault/);
  const handler = app.match(/function onPromoLinkClick\(e\) \{[\s\S]*?\n\}/);
  assert.ok(handler);
  assert.match(handler[0], /auxclick/);
  assert.match(handler[0], /e\.button !== 1/);
  assert.doesNotMatch(handler[0], /preventDefault/);
  assert.match(app, /document\.addEventListener\('click', onPromoLinkClick, true\)/);
  assert.match(app, /document\.addEventListener\('auxclick', onPromoLinkClick, true\)/);
  assert.match(app, /function sendCreatorLinkClick\(slug, link, club\)/);
  assert.match(app, /\/\.netlify\/functions\/link-click/);

  const home = promoSlotHTML({
    id: BANNER,
    image_url: 'https://x.test/a.png',
    alt_text: 'Stream Builder',
    link_url: 'https://www.stream-builder.co.uk/studio/?referral=FanReactionsFC',
  });
  assert.match(home, /data-frfc-promo="home_banner"/);
  assert.match(home, /data-frfc-promo-id="8e5c14d1-2222-4222-8222-222222222222"/);
  assert.match(home, /rel="sponsored noopener"/);
  assert.doesNotMatch(promoSlotHTML(null), /data-frfc-promo/);
  assert.match(promoSlotHTML(null), /Advertise here/);

  const studio = studioPromoHTML();
  assert.match(studio, /data-frfc-promo="become_creator_studio"/);
  assert.match(studio, /Ask about Stream Builder Studio/);
  assert.equal((studio.match(/data-frfc-promo=/g) || []).length, 1);

  const linkClick = fs.readFileSync(path.join(__dirname, '..', 'netlify/functions/link-click.js'), 'utf8');
  assert.doesNotMatch(linkClick, /frfc_promo_clicks|home_banner|become_creator_studio/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'netlify/functions/promo-click.js'), 'utf8'), /rest\/v1\/frfc_link_clicks/);
});
