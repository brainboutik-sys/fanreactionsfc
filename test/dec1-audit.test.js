const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'main.css'), 'utf8');
const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');

const ORIGINAL_BYTES = {
  'img/hero-bg.jpg': 126155,
  'img/og-social-card.jpg': 141502,
  'img/logo-wide.png': 196008,
};

function sha12(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
}

test('public HTML does not reference admin css or js', async () => {
  assert.doesNotMatch(indexHtml, /(?:href|src)="[^"]*admin\.(?:css|js)"/);
  const { handler } = require('../netlify/functions/home.js');
  const prev = process.cwd();
  process.chdir(root);
  try {
    const res = await handler({ path: '/' });
    assert.equal(res.statusCode, 200);
    assert.doesNotMatch(res.body, /(?:href|src)="[^"]*admin\.(?:css|js)"/);
    assert.equal(res.headers['Cache-Control'], 'public, max-age=300, s-maxage=300');
  } finally {
    process.chdir(prev);
  }
});

test('admin css loads on account and admin, and admin js stays on admin', () => {
  assert.equal(appJs.match(/(?<!un)loadAdminStylesheet\(\)/g).length, 3);
  assert.match(appJs, /async function renderAccount\(\) \{\n  loadAdminStylesheet\(\);/);
  assert.match(appJs, /async function renderAdmin\(\) \{\n  loadAdminStylesheet\(\);/);
  assert.match(appJs, /function loadAdminAssets\(\)/);
  assert.match(appJs, /script\.src = '\/js\/admin\.js'/);
  assert.match(appJs, /if \(path !== '\/account' && !path\.startsWith\('\/admin'\)\) unloadAdminStylesheet\(\);/);
  assert.match(css, /\.admin-form-input\{/);
  assert.match(css, /\.admin-form-select\{/);
});

test('sitemap lists the four previously missing public pages and skips private ones', async () => {
  const { handler } = require('../netlify/functions/sitemap.js');
  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    const res = await handler();
    for (const path of ['/community/features', '/contact', '/privacy', '/cookies']) {
      assert.match(res.body, new RegExp(`<loc>https://fanreactionsfc.com${path}</loc>`));
    }
    assert.doesNotMatch(res.body, /<loc>https:\/\/fanreactionsfc\.com\/(?:admin|account|streamwall|terms|newsletter)/);
  } finally {
    if (prev !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('hashed img files are smaller, immutable, and the social card stays a jpeg', () => {
  const files = {
    webpHero: 'img/hero-bg.840e2cc54f14.webp',
    jpgHero: 'img/hero-bg.591229d52871.jpg',
    jpgCard: 'img/og-social-card.2df767b8cd4c.jpg',
    webpLogo: 'img/logo-wide.6b09d9e11706.webp',
    pngLogo: 'img/logo-wide.93482c78bb94.png',
  };
  for (const rel of Object.values(files)) {
    const abs = path.join(root, rel);
    assert.equal(sha12(abs), rel.match(/\.([a-f0-9]{12})\./)[1], rel);
  }
  assert.ok(fs.statSync(path.join(root, files.webpHero)).size < ORIGINAL_BYTES['img/hero-bg.jpg']);
  assert.ok(fs.statSync(path.join(root, files.jpgHero)).size < ORIGINAL_BYTES['img/hero-bg.jpg']);
  assert.ok(fs.statSync(path.join(root, files.jpgCard)).size < ORIGINAL_BYTES['img/og-social-card.jpg']);
  assert.ok(fs.statSync(path.join(root, files.webpLogo)).size < ORIGINAL_BYTES['img/logo-wide.png']);
  assert.ok(fs.statSync(path.join(root, files.pngLogo)).size < ORIGINAL_BYTES['img/logo-wide.png']);
  assert.equal(fs.existsSync(path.join(root, 'img/hero-bg.jpg')), false);
  assert.equal(fs.existsSync(path.join(root, 'img/og-social-card.jpg')), false);
  assert.equal(fs.existsSync(path.join(root, 'img/logo-wide.png')), false);

  assert.match(indexHtml, /property="og:image" content="https:\/\/fanreactionsfc\.com\/img\/og-social-card\.[a-f0-9]{12}\.jpg"/);
  assert.match(indexHtml, /name="twitter:image" content="https:\/\/fanreactionsfc\.com\/img\/og-social-card\.[a-f0-9]{12}\.jpg"/);
  assert.match(indexHtml, /property="og:image:type" content="image\/jpeg"/);
  assert.doesNotMatch(indexHtml, /property="og:image" content="[^"]*\.webp"/);
  assert.match(appJs, /<source srcset="\/img\/logo-wide\.[a-f0-9]{12}\.webp" type="image\/webp">/);
  assert.match(appJs, /<img src="\/img\/logo-wide\.[a-f0-9]{12}\.png" alt="FanReactionsFC" class="hero-logo">/);
  assert.match(css, /image-set\(url\('\/img\/hero-bg\.[a-f0-9]{12}\.webp'\) type\('image\/webp'\)/);
  assert.match(appJs, /poster="\/img\/hero-bg\.[a-f0-9]{12}\.jpg"/);

  for (const glob of ['/img/hero-bg.*', '/img/og-social-card.*', '/img/logo-wide.*']) {
    const block = toml.slice(toml.indexOf(`for = "${glob}"`));
    assert.match(block, /Cache-Control = "public, max-age=31536000, immutable"/);
  }
  assert.match(toml, /for = "\/"\s+\[headers\.values\]\s+Cache-Control = "public, max-age=300, s-maxage=300"/);
  assert.match(toml, /for = "\/admin"\s+\[headers\.values\]\s+Cache-Control = "private, no-store"/);
  assert.match(toml, /for = "\/account"\s+\[headers\.values\]\s+Cache-Control = "private, no-store"/);
  assert.match(toml, /for = "\/assets\/\*"[\s\S]*?Cache-Control = "public, max-age=31536000, immutable"/);
});
