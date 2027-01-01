const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { promoSlotHTML, firstPartyPromoUrl } = require('../js/lib/promo.js');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const articleFn = fs.readFileSync(path.join(root, 'netlify/functions/news-article.js'), 'utf8');
const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');

test('news cards load covers through the first-party /article-covers proxy', () => {
  assert.match(appJs, /function newsCardCoverUrl/);
  assert.equal((appJs.match(/newsCardCoverUrl\(a\.cover_image_url\)/g) || []).length >= 2, true);
  assert.equal(appJs.includes('src="${escHtml(a.cover_image_url)}"'), false);
});

test('promo banners rewrite Supabase Storage URLs onto /promo-images', () => {
  const stored = 'https://dsxijgrpxsfywxuffbmt.supabase.co/storage/v1/object/public/promos/banner.webp';
  assert.equal(firstPartyPromoUrl(stored), '/promo-images/banner.webp');
  const html = promoSlotHTML({
    image_url: stored,
    mobile_image_url: stored,
    alt_text: 'Banner',
    link_url: 'https://example.test/',
  });
  assert.match(html, /\/promo-images\/banner\.webp/);
  assert.doesNotMatch(html, /storage\/v1\/object\/public\/promos/);
  assert.match(toml, /from = "\/promo-images\/\*"/);
});

test('news-article no longer requests the missing creator_links column', () => {
  assert.doesNotMatch(articleFn, /select=[^']*creator_links/);
  assert.match(articleFn, /select=title,dek,summary,body,cover_image_url,tags,related_team,published_at,updated_at,slug/);
});

test('news-article still maps storage covers to the first-party proxy for X', async () => {
  const { handler } = require('../netlify/functions/news-article.js');
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetch = global.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    return {
      ok: true,
      json: async () => [{
        title: 'Liverpool YouTubers react to a 2-1',
        dek: '',
        summary: 'A summary.',
        body: 'Body text.',
        cover_image_url: 'https://dsxijgrpxsfywxuffbmt.supabase.co/storage/v1/object/public/article-covers/news/liverpool.jpg?t=1',
        tags: [],
        related_team: 'liverpool',
        published_at: '2026-10-20T00:00:00Z',
        updated_at: '2026-10-20T00:00:00Z',
        slug: 'liverpool-react',
      }],
    };
  };
  const prev = process.cwd();
  process.chdir(root);
  try {
    const res = await handler({ path: '/news/liverpool-react' });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /https:\/\/fanreactionsfc\.com\/article-covers\/news\/liverpool\.jpg/);
    assert.equal(urls.some((u) => u.includes('creator_links')), false);
    assert.equal(urls.length, 1);
  } finally {
    process.chdir(prev);
    global.fetch = origFetch;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});
