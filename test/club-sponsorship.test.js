const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lib = require('../js/lib/club-sponsorship.js');
const og = require('../netlify/functions/club-og.js');

const NOW = new Date('2026-10-14T12:00:00Z');
const CREATOR_ID = '11111111-1111-1111-1111-111111111111';

function assertActiveMatrix(mod) {
  assert.equal(mod.isSponsorshipActive(null, NOW), false);
  assert.equal(mod.isSponsorshipActive({}, NOW), false);
  assert.equal(mod.isSponsorshipActive({ creator_id: '' }, NOW), false);
  assert.equal(mod.isSponsorshipActive({ creator_id: CREATOR_ID }, NOW), true);
  assert.equal(mod.isSponsorshipActive({
    creator_id: CREATOR_ID,
    starts_at: null,
    ends_at: null,
  }, NOW), true);
  assert.equal(mod.isSponsorshipActive({
    creator_id: CREATOR_ID,
    starts_at: '2026-10-01T00:00:00Z',
    ends_at: '2026-11-01T00:00:00Z',
  }, NOW), true);
  assert.equal(mod.isSponsorshipActive({
    creator_id: CREATOR_ID,
    starts_at: '2026-10-20T00:00:00Z',
  }, NOW), false);
  assert.equal(mod.isSponsorshipActive({
    creator_id: CREATOR_ID,
    ends_at: '2026-10-01T00:00:00Z',
  }, NOW), false);
  assert.equal(mod.isSponsorshipActive({
    creator_id: CREATOR_ID,
    starts_at: '2026-10-14T12:00:00Z',
  }, NOW), true);
  assert.equal(mod.isSponsorshipActive({
    creator_id: CREATOR_ID,
    ends_at: '2026-10-14T12:00:00Z',
  }, NOW), false);
}

function assertSlot(mod) {
  const html = mod.sponsoredSlotHtml('Liverpool', {
    name: 'TheRedmenTV',
    slug: 'theredmentv',
    subscriber_count: 797000,
    channel_url: 'https://www.youtube.com/@TheRedmenTV',
    avatar_url: 'https://example.com/a.jpg',
    description: 'Watchalongs from the Kop. Second sentence.',
  });
  assert.match(html, /class="sponsored-slot"/);
  assert.match(html, />Sponsored</);
  assert.match(html, />Featured</);
  assert.match(html, /Sponsored: Featured Liverpool creator/);
  assert.equal((html.match(/rel="sponsored noopener"/g) || []).length, 2);
  assert.match(html, /href="\/creators\/theredmentv"/);
  assert.match(html, /href="https:\/\/www\.youtube\.com\/@TheRedmenTV" target="_blank" rel="sponsored noopener"/);
  assert.match(html, /alt="TheRedmenTV – Liverpool fan YouTuber"/);
  assert.match(html, /797\.0K subscribers/);
  assert.match(html, /Watchalongs from the Kop\./);
  assert.doesNotMatch(html, /Second sentence/);
  assert.doesNotMatch(html, /<h[1-6]/i);
  assert.doesNotMatch(html, /#\d|Rank/);
  assert.equal((html.match(/data-frfc-link="featured"/g) || []).length, 2);
  assert.match(html, /data-frfc-link="featured" data-frfc-creator="theredmentv" data-frfc-club="Liverpool"/);
  assert.doesNotMatch(html, /data-frfc-link="(?:channel|live_hub|live|featured_buy)"/);
  assert.doesNotMatch(html, /<button|type="radio"|vote|rating|★|☆|star-rating|aria-label="Vote|aria-label="Rate/i);

  const camel = mod.sponsoredSlotHtml('Arsenal', {
    name: 'AFTV',
    slug: 'aftvmedia',
    subscriberCount: 1500,
    channel: 'https://www.youtube.com/@AFTV',
  });
  assert.match(camel, /1\.5K subscribers/);
  assert.match(camel, /rel="sponsored noopener"/);

  const evil = mod.sponsoredSlotHtml('Arsenal', {
    name: '<script>alert(1)</script>',
    slug: 'x',
    channel_url: 'javascript:alert(1)',
    avatar_url: 'javascript:alert(1)',
    description: '<img onerror=alert(1)>',
  });
  assert.doesNotMatch(evil, /<script>/i);
  assert.match(evil, /&lt;script&gt;/);
  assert.doesNotMatch(evil, /javascript:/);
  assert.doesNotMatch(evil, /<img/i);
  assert.equal(mod.sponsoredSlotHtml('', { name: 'X' }), '');
  assert.equal(mod.sponsoredSlotHtml('Liverpool', null), '');
}

test('browser helper and club prerender share the sponsorship rules', () => {
  assert.equal(lib.isSponsorshipActive.toString(), og.isSponsorshipActive.toString());
  assert.equal(lib.sponsoredSlotHtml.toString(), og.sponsoredSlotHtml.toString());
  assert.equal(lib.featuredSlotEnabled.toString(), og.featuredSlotEnabled.toString());
  assert.equal(lib.featuredPaymentHref.toString(), og.featuredPaymentHref.toString());
  assert.equal(lib.featuredBuyCtaHtml.toString(), og.featuredBuyCtaHtml.toString());
  assert.equal(lib.organicCreators.toString(), og.organicCreators.toString());
  assert.equal(lib.FEATURED_SLOT_ENABLED, false);
  assert.equal(og.FEATURED_SLOT_ENABLED, false);
  assert.equal(lib.FEATURED_SLOT_PRICE, 'CHF 5 / week');
  assert.equal(og.FEATURED_SLOT_PRICE, lib.FEATURED_SLOT_PRICE);
  assert.equal(lib.FEATURED_SLOT_PAYMENT_LINK, lib.FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER);
  assert.equal(og.FEATURED_SLOT_PAYMENT_LINK, og.FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER);
  for (const mod of [lib, og]) {
    assertActiveMatrix(mod);
    assertSlot(mod);
  }
});

test('the featured flag defaults off and the price is one constant', () => {
  assert.equal(lib.featuredSlotEnabled({}), false);
  assert.equal(lib.featuredSlotEnabled({ FEATURED_SLOT_ENABLED: '1' }), true);
  assert.equal(lib.featuredSlotEnabled({ FEATURED_SLOT_ENABLED: 'true' }), true);
  assert.equal(lib.featuredSlotEnabled({ FEATURED_SLOT_ENABLED: '0' }), false);
  assert.equal(lib.featuredSlotEnabled({ FEATURED_SLOT_ENABLED: 'off' }), false);
  assert.equal(lib.featuredPaymentHref({}), '');
  assert.equal(lib.featuredPaymentHref({ FEATURED_SLOT_PAYMENT_LINK: '' }), '');
  assert.equal(lib.featuredPaymentHref({ FEATURED_SLOT_PAYMENT_LINK: lib.FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER }), '');
  assert.equal(lib.featuredPaymentHref({ FEATURED_SLOT_PAYMENT_LINK: 'javascript:alert(1)' }), '');
  assert.equal(lib.featuredBuyCtaHtml('Liverpool', {}), '');
  const href = 'https://buy.stripe.com/test_featured_slot';
  const cta = lib.featuredBuyCtaHtml('Liverpool', { FEATURED_SLOT_PAYMENT_LINK: href });
  assert.match(cta, /Feature your channel here/);
  assert.match(cta, /CHF 5 \/ week/);
  assert.match(cta, new RegExp('href="' + href.replace(/[/.]/g, '\\$&') + '"'));
  assert.match(cta, /data-frfc-link="featured_buy"/);
  assert.match(cta, /data-frfc-club="Liverpool"/);
  assert.doesNotMatch(cta, /data-frfc-link="featured"/);
  assert.doesNotMatch(cta, /rel="sponsored"|sponsored-slot|Sponsored|Featured</);
  assert.doesNotMatch(cta, /<button|vote|rating/i);
  for (const file of ['js/lib/club-sponsorship.js', 'netlify/functions/club-og.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.equal(src.split('CHF 5 / week').length - 1, 1, file);
  }
});

test('organic order and indices ignore a sponsorship row', () => {
  const sorted = [
    { id: 'big', name: 'NathanConnorTV' },
    { id: 'paid', name: 'TheRedmenTV' },
    { id: 'small', name: 'Kop Cast' },
  ];
  const without = lib.organicCreators(sorted, null);
  const withRow = lib.organicCreators(sorted, { id: 'paid', creator_id: 'paid' });
  assert.deepEqual(withRow.map(c => c.id), without.map(c => c.id));
  assert.deepEqual(withRow.map((c, i) => i + 1), without.map((c, i) => i + 1));
  assert.deepEqual(withRow.map(c => c.id), ['big', 'paid', 'small']);
  assert.deepEqual(withRow.map((c, i) => i + 1), [1, 2, 3]);
  assert.notEqual(withRow, sorted);
  const app = fs.readFileSync(path.join(__dirname, '..', 'js/app.js'), 'utf8');
  assert.doesNotMatch(app, /c\.id !== sponsored\.id/);
  assert.match(app, /organicCreators\(bySubs, sponsored\)/);
  assert.match(app, /featuredSlotEnabled\(\)/);
  const ogSrc = fs.readFileSync(path.join(__dirname, '..', 'netlify/functions/club-og.js'), 'utf8');
  assert.doesNotMatch(ogSrc, /c\.id === sid/);
});

const STREAMERS = [
  { id: 'big', name: 'NathanConnorTV', slug: 'nathanconnortv', team: 'Liverpool', subscriber_count: 797000, channel_url: 'https://www.youtube.com/@NathanConnorTV', description: 'Top of the organic list.' },
  { id: 'paid', name: 'TheRedmenTV', slug: 'theredmentv', team: 'Liverpool', subscriber_count: 400000, channel_url: 'https://www.youtube.com/@TheRedmenTV', avatar_url: 'https://example.com/red.jpg', description: 'Kop watchalongs.' },
  { id: 'other', name: 'AFTVmedia', slug: 'aftvmedia', team: 'Arsenal', subscriber_count: 1800000, channel_url: 'https://www.youtube.com/@AFTVmedia', description: 'Arsenal fan TV.' },
  { id: 'united', name: 'Stretford Paddock', slug: 'stretford-paddock', team: 'Man United', subscriber_count: 500000, channel_url: 'https://www.youtube.com/@StretfordPaddock', description: 'United.' },
];

function withCwd(fn) {
  const prev = process.cwd();
  process.chdir(path.join(__dirname, '..'));
  return Promise.resolve()
    .then(fn)
    .finally(() => process.chdir(prev));
}

function installFetch(sponsorship, { sponsorshipOk = true, streamers = STREAMERS } = {}) {
  const calls = [];
  global.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('frfc_club_sponsorships')) {
      return { ok: sponsorshipOk, json: async () => (sponsorshipOk ? sponsorship : { message: 'missing' }) };
    }
    if (u.includes('frfc_streamers')) {
      if (u.includes('id=eq.')) {
        const id = decodeURIComponent(u.split('id=eq.')[1].split('&')[0]);
        return { ok: true, json: async () => streamers.filter(s => s.id === id) };
      }
      return { ok: true, json: async () => streamers };
    }
    return { ok: false, json: async () => [] };
  };
  return calls;
}

function jsonLdOf(body) {
  const raw = body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(raw, 'json-ld present');
  return JSON.parse(raw[1]);
}

function organicTable(body) {
  const start = body.indexOf('<table class="seo-table">');
  const end = body.indexOf('</table>');
  assert.ok(start > -1 && end > start);
  return body.slice(start, end);
}

function organicRanks(body) {
  const table = organicTable(body);
  return [...table.matchAll(/<td>(\d+)<\/td>[\s\S]*?href="\/creators\/([^"]+)"/g)]
    .map(m => ({ index: Number(m[1]), slug: m[2] }));
}

function itemPositions(body) {
  const page = jsonLdOf(body)['@graph'].find(n => n['@type'] === 'CollectionPage');
  return page.mainEntity.itemListElement.map(i => ({ position: i.position, name: i.name }));
}

describe('club hub sponsored slot prerender', { concurrency: false }, () => {
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFeatured = process.env.FEATURED_SLOT_ENABLED;
  const prevPay = process.env.FEATURED_SLOT_PAYMENT_LINK;
  const origFetch = global.fetch;

  test.afterEach(() => {
    global.fetch = origFetch;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    if (prevFeatured === undefined) delete process.env.FEATURED_SLOT_ENABLED;
    else process.env.FEATURED_SLOT_ENABLED = prevFeatured;
    if (prevPay === undefined) delete process.env.FEATURED_SLOT_PAYMENT_LINK;
    else process.env.FEATURED_SLOT_PAYMENT_LINK = prevPay;
  });

  test('active sponsorship renders above the organic ranking and stays in it', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    installFetch([{
      creator_id: 'paid',
      starts_at: '2026-10-01T00:00:00Z',
      ends_at: '2027-06-01T00:00:00Z',
    }]);
    await withCwd(async () => {
      const res = await og.handler({ path: '/clubs/liverpool' });
      assert.equal(res.statusCode, 200);
      const slotAt = res.body.indexOf('class="sponsored-slot"');
      const tableAt = res.body.indexOf('<table class="seo-table">');
      assert.ok(slotAt > -1 && tableAt > slotAt, 'sponsored box sits above the ranking table');
      assert.match(res.body, />Sponsored</);
      assert.match(res.body, />Featured</);
      assert.match(res.body, /Sponsored: Featured Liverpool creator/);
      assert.match(res.body, /rel="sponsored noopener"/);

      const table = organicTable(res.body);
      assert.doesNotMatch(table, /sponsored/i);
      const order = [...table.matchAll(/href="\/creators\/([^"]+)"/g)].map(m => m[1]);
      assert.deepEqual(order, ['nathanconnortv', 'theredmentv']);
      assert.match(table, /<td>1<\/td>[\s\S]*nathanconnortv/);
      assert.match(table, /<td>2<\/td>[\s\S]*theredmentv/);
      assert.match(res.body, /Top 2 Liverpool Fan YouTubers Ranked/);
      const slot = res.body.slice(slotAt, tableAt);
      assert.match(slot, /data-frfc-link="featured" data-frfc-creator="theredmentv" data-frfc-club="Liverpool"/);
      assert.doesNotMatch(slot, /<button|vote|rating|★|☆/i);
      assert.doesNotMatch(res.body, /featured-buy|featured_buy|Feature your channel/);

      const jsonLd = jsonLdOf(res.body);
      assert.doesNotMatch(JSON.stringify(jsonLd), /Sponsored/);
      const page = jsonLd['@graph'].find(n => n['@type'] === 'CollectionPage');
      assert.equal(page.mainEntity['@type'], 'ItemList');
      assert.equal(page.mainEntity.numberOfItems, 2);
      assert.equal(page.mainEntity.itemListElement.length, 2);
      assert.equal(page.mainEntity.itemListElement[0].position, 1);
      assert.equal(page.mainEntity.itemListElement[0].name, 'NathanConnorTV');
      assert.equal(page.mainEntity.itemListElement[1].position, 2);
      assert.equal(page.mainEntity.itemListElement[1].name, 'TheRedmenTV');
      assert.equal((jsonLd['@graph'] || []).filter(n => n['@type'] === 'ItemList').length, 0);

      const meta = res.body.match(/<meta name="description" content="([^"]*)"/);
      assert.ok(meta);
      assert.match(meta[1], /#1 is NathanConnorTV/);
      assert.doesNotMatch(meta[1], /Sponsored|TheRedmenTV/);
      assert.match(res.body, /<title>Best Liverpool Fan YouTubers/);
    });
  });

  test('hides the card when the window has not started, has ended, or the table is missing', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    const cases = [
      [{ creator_id: 'paid', starts_at: '2027-11-01T00:00:00Z' }],
      [{ creator_id: 'paid', ends_at: '2026-10-01T00:00:00Z' }],
      [],
    ];
    for (const sponsorship of cases) {
      installFetch(sponsorship);
      await withCwd(async () => {
        const res = await og.handler({ path: '/clubs/liverpool' });
        assert.equal(res.statusCode, 200);
        assert.doesNotMatch(res.body, /sponsored-slot|rel="sponsored"/);
        const table = organicTable(res.body);
        const order = [...table.matchAll(/href="\/creators\/([^"]+)"/g)].map(m => m[1]);
        assert.deepEqual(order, ['nathanconnortv', 'theredmentv']);
      });
    }
    installFetch([], { sponsorshipOk: false });
    await withCwd(async () => {
      const res = await og.handler({ path: '/clubs/liverpool' });
      assert.equal(res.statusCode, 200);
      assert.doesNotMatch(res.body, /sponsored-slot/);
      assert.match(res.body, /nathanconnortv/);
    });
  });

  test('a sponsor from another club is not inserted into the ranking or ItemList', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    installFetch([{ creator_id: 'other', starts_at: null, ends_at: null }]);
    await withCwd(async () => {
      const res = await og.handler({ path: '/clubs/liverpool' });
      assert.match(res.body, /Sponsored: Featured Liverpool creator/);
      assert.match(res.body, /href="\/creators\/aftvmedia" rel="sponsored noopener"/);
      const table = organicTable(res.body);
      assert.doesNotMatch(table, /aftvmedia/);
      const page = jsonLdOf(res.body)['@graph'].find(n => n['@type'] === 'CollectionPage');
      assert.equal(page.mainEntity.numberOfItems, 2);
      assert.ok(page.mainEntity.itemListElement.every(i => i.name !== 'AFTVmedia'));
    });
  });

  test('sponsored and verified boxes are siblings above the organic ranking', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    installFetch([{ creator_id: 'paid', starts_at: null, ends_at: null }], {
      streamers: [
        { id: 'big', name: 'NathanConnorTV', slug: 'nathanconnortv', team: 'Liverpool', subscriber_count: 797000, channel_url: 'https://www.youtube.com/@NathanConnorTV', description: 'Top of the organic list.', is_verified: true, verified_until: '2020-01-01T00:00:00Z' },
        { id: 'paid', name: 'TheRedmenTV', slug: 'theredmentv', team: 'Liverpool', subscriber_count: 400000, channel_url: 'https://www.youtube.com/@TheRedmenTV', avatar_url: 'https://example.com/red.jpg', description: 'Kop watchalongs.', is_verified: true, verified_until: null },
        { id: 'other', name: 'AFTVmedia', slug: 'aftvmedia', team: 'Arsenal', subscriber_count: 1800000, channel_url: 'https://www.youtube.com/@AFTVmedia', description: 'Arsenal fan TV.' },
        { id: 'united', name: 'Stretford Paddock', slug: 'stretford-paddock', team: 'Man United', subscriber_count: 500000, channel_url: 'https://www.youtube.com/@StretfordPaddock', description: 'United.' },
      ],
    });
    await withCwd(async () => {
      const res = await og.handler({ path: '/clubs/liverpool' });
      assert.equal(res.statusCode, 200);
      const sponsoredAt = res.body.indexOf('class="sponsored-slot"');
      const verifiedAt = res.body.indexOf('class="club-verified-slot"');
      const tableAt = res.body.indexOf('<table class="seo-table">');
      assert.ok(sponsoredAt > -1 && verifiedAt > sponsoredAt && tableAt > verifiedAt);
      const verified = res.body.match(/<section class="club-verified-slot"[\s\S]*?<\/section>/)[0];
      const sponsored = res.body.slice(sponsoredAt, verifiedAt);
      assert.match(verified, /TheRedmenTV/);
      assert.doesNotMatch(verified, /NathanConnorTV/);
      assert.doesNotMatch(verified, /sponsored-slot/);
      assert.doesNotMatch(sponsored, /club-verified-slot/);
      const table = organicTable(res.body);
      const order = [...table.matchAll(/href="\/creators\/([^"]+)"/g)].map(m => m[1]);
      assert.deepEqual(order, ['nathanconnortv', 'theredmentv']);
      assert.match(table, /<td>1<\/td>[\s\S]*nathanconnortv/);
      assert.match(table, /<td>2<\/td>[\s\S]*theredmentv/);
      const page = jsonLdOf(res.body)['@graph'].find(n => n['@type'] === 'CollectionPage');
      assert.deepEqual(page.mainEntity.itemListElement.map(i => i.name), ['NathanConnorTV', 'TheRedmenTV']);
      assert.equal(page.mainEntity.numberOfItems, 2);
      assert.doesNotMatch(JSON.stringify(page.mainEntity), /Sponsored/);
    });
  });

  test('videos hub and inactive lookup do not advertise a sponsorship', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    const calls = installFetch([{ creator_id: 'paid' }]);
    await withCwd(async () => {
      const res = await og.handler({ path: '/clubs/liverpool/videos' });
      assert.equal(res.statusCode, 200);
      assert.doesNotMatch(res.body, /sponsored-slot|rel="sponsored"/);
      assert.equal(calls.some(u => u.includes('frfc_club_sponsorships')), false);
    });
  });

  test('looks up the canonical club slug', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    const calls = installFetch([{ creator_id: 'united' }]);
    await withCwd(async () => {
      const res = await og.handler({ path: '/clubs/manchester-united' });
      assert.equal(res.statusCode, 200);
      assert.ok(calls.some(u => u.includes('frfc_club_sponsorships?club_slug=eq.manchester-united')));
      assert.match(res.body, /Sponsored: Featured Man United creator/);
      assert.match(res.body, /stretford-paddock/);
      const table = organicTable(res.body);
      assert.match(table, /<td>1<\/td>[\s\S]*stretford-paddock/);
      const page = jsonLdOf(res.body)['@graph'].find(n => n['@type'] === 'CollectionPage');
      assert.equal(page.mainEntity.numberOfItems, 1);
      assert.equal(page.mainEntity.itemListElement[0].name, 'Stretford Paddock');
      assert.equal(page.mainEntity.itemListElement[0].position, 1);
    });
  });

  test('flag off skips the sponsorship fetch and matches the page with no row', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    delete process.env.FEATURED_SLOT_ENABLED;
    process.env.FEATURED_SLOT_PAYMENT_LINK = 'https://buy.stripe.com/test_featured_slot';
    const calls = installFetch([{
      creator_id: 'paid',
      starts_at: '2026-10-01T00:00:00Z',
      ends_at: '2027-06-01T00:00:00Z',
    }]);
    await withCwd(async () => {
      const hidden = await og.handler({ path: '/clubs/liverpool' });
      assert.equal(hidden.statusCode, 200);
      assert.equal(calls.some(u => u.includes('frfc_club_sponsorships')), false);
      assert.doesNotMatch(hidden.body, /sponsored-slot|featured-buy|featured_buy|Feature your channel|rel="sponsored"/);
      installFetch([]);
      const plain = await og.handler({ path: '/clubs/liverpool' });
      assert.equal(hidden.body, plain.body);
      assert.deepEqual(organicRanks(hidden.body), [
        { index: 1, slug: 'nathanconnortv' },
        { index: 2, slug: 'theredmentv' },
      ]);
    });
  });

  test('organic order and indices are identical with and without a sponsorship row', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    delete process.env.FEATURED_SLOT_PAYMENT_LINK;
    installFetch([]);
    await withCwd(async () => {
      const plain = await og.handler({ path: '/clubs/liverpool' });
      installFetch([{ creator_id: 'paid', starts_at: null, ends_at: null }]);
      const paid = await og.handler({ path: '/clubs/liverpool' });
      assert.match(paid.body, /class="sponsored-slot"/);
      assert.doesNotMatch(plain.body, /sponsored-slot|featured-buy/);
      assert.deepEqual(organicRanks(paid.body), organicRanks(plain.body));
      assert.deepEqual(itemPositions(paid.body), itemPositions(plain.body));
      assert.deepEqual(organicRanks(paid.body), [
        { index: 1, slug: 'nathanconnortv' },
        { index: 2, slug: 'theredmentv' },
      ]);

      const leader = STREAMERS.map(s => s.id === 'paid' ? Object.assign({}, s, { subscriber_count: 900000 }) : s);
      installFetch([], { streamers: leader });
      const plainLeader = await og.handler({ path: '/clubs/liverpool' });
      installFetch([{ creator_id: 'paid', starts_at: null, ends_at: null }], { streamers: leader });
      const paidLeader = await og.handler({ path: '/clubs/liverpool' });
      assert.deepEqual(organicRanks(paidLeader.body), organicRanks(plainLeader.body));
      assert.deepEqual(itemPositions(paidLeader.body), itemPositions(plainLeader.body));
      assert.deepEqual(organicRanks(paidLeader.body), [
        { index: 1, slug: 'theredmentv' },
        { index: 2, slug: 'nathanconnortv' },
      ]);
    });
  });

  test('buy CTA shows the price only when the flag is on and the Payment Link is real', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.FEATURED_SLOT_ENABLED = '1';
    const href = 'https://buy.stripe.com/test_featured_slot';
    process.env.FEATURED_SLOT_PAYMENT_LINK = href;
    installFetch([]);
    await withCwd(async () => {
      const open = await og.handler({ path: '/clubs/liverpool' });
      assert.doesNotMatch(open.body, /sponsored-slot|rel="sponsored"/);
      assert.match(open.body, /Feature your channel here/);
      assert.match(open.body, /CHF 5 \/ week/);
      assert.match(open.body, /data-frfc-link="featured_buy" data-frfc-club="Liverpool"/);
      assert.match(open.body, new RegExp('href="' + href.replace(/[/.]/g, '\\$&') + '"'));
      const cta = open.body.match(/<p class="featured-buy">[\s\S]*?<\/p>/)[0];
      assert.doesNotMatch(cta, /<button|vote|rating|rel="sponsored"/i);

      process.env.FEATURED_SLOT_PAYMENT_LINK = og.FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER;
      installFetch([]);
      const placeholder = await og.handler({ path: '/clubs/liverpool' });
      assert.doesNotMatch(placeholder.body, /featured-buy|Feature your channel|sponsored-slot/);

      delete process.env.FEATURED_SLOT_PAYMENT_LINK;
      installFetch([]);
      const unset = await og.handler({ path: '/clubs/liverpool' });
      assert.doesNotMatch(unset.body, /featured-buy|Feature your channel/);

      process.env.FEATURED_SLOT_PAYMENT_LINK = 'javascript:alert(1)';
      installFetch([]);
      const bad = await og.handler({ path: '/clubs/liverpool' });
      assert.doesNotMatch(bad.body, /javascript:|featured-buy|Feature your channel/);

      process.env.FEATURED_SLOT_PAYMENT_LINK = href;
      installFetch([{ creator_id: 'paid', starts_at: null, ends_at: null }]);
      const taken = await og.handler({ path: '/clubs/liverpool' });
      assert.match(taken.body, /sponsored-slot/);
      assert.doesNotMatch(taken.body, /featured-buy|Feature your channel/);
    });
  });

  test('a creator name containing </script> and $& stays literal in HTML and JSON-LD', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    const name = '$&</script>\u2028';
    installFetch([], {
      streamers: [{
        id: 'evil',
        name,
        slug: 'evil-name',
        team: 'Liverpool',
        subscriber_count: 1200,
        description: "costs $' dollars",
        latest_video_id: 'abcdefghijk',
        latest_video_title: '$$ clip $&',
        channel_url: 'https://www.youtube.com/@evil',
      }],
    });
    await withCwd(async () => {
      const res = await og.handler({ path: '/clubs/liverpool' });
      assert.equal(res.statusCode, 200);
      assert.match(res.body, /\$&amp;&lt;\/script&gt;/);
      assert.match(res.body, /costs \$&#39; dollars/);
      assert.match(res.body, /\$\$ clip \$&amp;/);
      const raw = res.body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      assert.ok(raw, 'json-ld script present');
      assert.match(raw[1], /\\u003c\/script>/);
      assert.match(raw[1], /\\u2028/);
      assert.doesNotMatch(raw[1], /<\/script>/);
      const data = JSON.parse(raw[1]);
      const page = data['@graph'].find(n => n['@type'] === 'CollectionPage');
      assert.equal(page.mainEntity.itemListElement[0].name, name);
      assert.equal(page.mainEntity.numberOfItems, 1);
    });
  });
});

test('featured link types are an additive check with a rollback and no sponsorship inserts', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261207155054_frfc_link_clicks_featured.sql'), 'utf8');
  const rollback = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261207155054_frfc_link_clicks_featured.rollback.sql'), 'utf8');
  assert.match(sql, /link_type in \('live', 'channel', 'poll', 'live_hub', 'streamwall_play', 'featured', 'featured_buy'\)/);
  assert.match(sql, /Not applied by the app or by CI/);
  assert.doesNotMatch(sql, /frfc_club_sponsorships/i);
  assert.doesNotMatch(sql, /\binsert\b/i);
  assert.match(rollback, /delete from public\.frfc_link_clicks/);
  assert.match(rollback, /where link_type in \('featured', 'featured_buy'\)/);
  assert.match(rollback, /link_type in \('live', 'channel', 'poll', 'live_hub', 'streamwall_play'\)/);
  assert.doesNotMatch(rollback, /frfc_club_sponsorships/i);
  assert.doesNotMatch(rollback, /\binsert\b/i);
});

test('migration defines one sponsorship row per club and does not grant client writes', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261014090917_frfc_club_sponsorships.sql'), 'utf8');
  assert.match(sql, /create table public\.frfc_club_sponsorships/i);
  assert.match(sql, /unique \(club_slug\)/);
  assert.match(sql, /creator_id uuid not null references public\.frfc_streamers/i);
  assert.match(sql, /starts_at timestamptz/);
  assert.match(sql, /ends_at timestamptz/);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /for select/);
  assert.match(sql, /revoke insert, update, delete/i);
  assert.match(sql, /insert into public\.frfc_club_sponsorships/i);
});
