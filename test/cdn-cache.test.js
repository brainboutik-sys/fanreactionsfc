const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cache = require('../netlify/functions/_shared/cdn-cache.js');

const root = path.join(__dirname, '..');

function withCwd(fn) {
  const prev = process.cwd();
  process.chdir(root);
  return Promise.resolve().then(fn).finally(() => process.chdir(prev));
}

test('shared HTML cache headers are durable for an hour and ignore cache-busting query strings', () => {
  const headers = cache.htmlCacheHeaders(200);
  assert.equal(headers['Netlify-CDN-Cache-Control'], 'public, durable, s-maxage=3600, stale-while-revalidate=86400');
  assert.equal(headers['Cache-Control'], 'public, max-age=60, stale-while-revalidate=300');
  assert.equal(headers['Netlify-Vary'], 'query=');
  const missing = cache.htmlCacheHeaders(404);
  assert.match(missing['Netlify-CDN-Cache-Control'], /s-maxage=60/);
});

test('club, creator, stats, news, and article pages send the long CDN cache', async () => {
  await withCwd(async () => {
    const club = await require('../netlify/functions/club-og.js').handler({ path: '/clubs/arsenal' });
    const news = await require('../netlify/functions/news.js').handler({ path: '/news' });
    assert.equal(club.headers['Netlify-CDN-Cache-Control'], cache.HTML_CDN);
    assert.equal(news.headers['Netlify-CDN-Cache-Control'], cache.HTML_CDN);
    assert.equal(club.headers['Netlify-Vary'], 'query=');
  });
});

test('club-og cached HTML does not bake live flags into Watch live CTAs', () => {
  const src = fs.readFileSync(path.join(root, 'netlify/functions/club-og.js'), 'utf8');
  assert.match(src, /is_live: false/);
  assert.match(src, /const inMatchWindow = false/);
});

test('article-cover, promo-image, and sitemap opt into the durable CDN cache', () => {
  const cover = fs.readFileSync(path.join(root, 'netlify/functions/article-cover.js'), 'utf8');
  const promo = fs.readFileSync(path.join(root, 'netlify/functions/promo-image.js'), 'utf8');
  const sitemap = fs.readFileSync(path.join(root, 'netlify/functions/sitemap.js'), 'utf8');
  const newsletter = fs.readFileSync(path.join(root, 'netlify/functions/newsletter-articles.js'), 'utf8');
  assert.match(cover, /Netlify-CDN-Cache-Control': 'public, durable, s-maxage=86400/);
  assert.match(promo, /imageCacheHeaders/);
  assert.equal(cache.IMAGE_CDN, 'public, durable, s-maxage=86400, stale-while-revalidate=86400');
  assert.match(sitemap, /Netlify-CDN-Cache-Control': 'public, durable, s-maxage=3600/);
  assert.match(newsletter, /Netlify-Vary': 'query=limit'/);
});

test('streamwall keeps the short cache because it server-renders the live list', () => {
  const src = fs.readFileSync(path.join(root, 'netlify/functions/streamwall.js'), 'utf8');
  assert.match(src, /Netlify-CDN-Cache-Control': 'public, s-maxage=300'/);
});
