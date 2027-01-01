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

function toPosix(rel) {
  return String(rel).split(/[/\\]/).join('/');
}

function walkSources(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'img') continue;
    const rel = toPosix(path.relative(root, path.join(dir, entry.name)));
    if (entry.isDirectory()) out.push(...walkSources(path.join(dir, entry.name)));
    else if (/\.(js|html|css|md|json)$/.test(entry.name) && rel !== 'test/dec1-audit.test.js') out.push(rel);
  }
  return out;
}

test('image scans compare source paths with forward slashes', () => {
  const raw = path.win32.relative(
    path.win32.join('C:', 'repo'),
    path.win32.join('C:', 'repo', 'test', 'dec1-audit.test.js')
  );
  assert.equal(toPosix(raw), 'test/dec1-audit.test.js');
  assert.equal(toPosix('test/dec1-audit.test.js'), 'test/dec1-audit.test.js');
  assert.equal(walkSources(root).includes('test/dec1-audit.test.js'), false);
});

test('public HTML does not reference admin css or js', async () => {
  assert.doesNotMatch(indexHtml, /(?:href|src)="[^"]*admin\.(?:css|js)"/);
  assert.equal(indexHtml.includes('admin-sync-patch'), false);
  const { handler } = require('../netlify/functions/home.js');
  const prev = process.cwd();
  process.chdir(root);
  try {
    const res = await handler({ path: '/' });
    assert.equal(res.statusCode, 200);
    assert.doesNotMatch(res.body, /(?:href|src)="[^"]*admin\.(?:css|js)"/);
    assert.equal(res.body.includes('admin-sync-patch'), false);
    assert.equal(res.headers['Cache-Control'], 'public, max-age=300, s-maxage=300');
  } finally {
    process.chdir(prev);
  }
});

test('admin css loads on account and admin, and admin js stays on admin', () => {
  assert.equal(appJs.match(/(?<!un)loadAdminStylesheet\(\)/g).length, 3);
  const lfApp = appJs.replace(/\r\n/g, '\n');
  const crlfApp = lfApp.replace(/\n/g, '\r\n');
  assert.match(lfApp, /async function renderAccount\(\) \{\r?\n  loadAdminStylesheet\(\);/);
  assert.match(crlfApp, /async function renderAccount\(\) \{\r?\n  loadAdminStylesheet\(\);/);
  assert.match(lfApp, /async function renderAdmin\(\) \{\r?\n  loadAdminStylesheet\(\);/);
  assert.match(crlfApp, /async function renderAdmin\(\) \{\r?\n  loadAdminStylesheet\(\);/);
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
    assert.match(res.body, /<loc>https:\/\/fanreactionsfc\.com\/terms<\/loc>/);
    assert.match(res.body, /<loc>https:\/\/fanreactionsfc\.com\/clubs\/multi-club<\/loc>/);
    assert.doesNotMatch(res.body, /<loc>https:\/\/fanreactionsfc\.com\/(?:admin|account|streamwall|newsletter)/);
  } finally {
    if (prev !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('hashed img files are smaller, immutable, and the social card stays a jpeg', () => {
  const files = {
    webpHero: 'img/hero-bg.840e2cc54f14.webp',
    jpgHero: 'img/hero-bg.591229d52871.jpg',
    jpgCard: 'img/og-social-card.009231bf8bde.jpg',
    webpLogo: 'img/logo-wide.6b09d9e11706.webp',
    pngLogo: 'img/logo-wide.be03ad74c9ba.png',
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
  assert.ok(fs.statSync(path.join(root, files.jpgCard)).size < 100385);
  assert.ok(fs.statSync(path.join(root, files.pngLogo)).size < 162239);
  const jpeg = fs.readFileSync(path.join(root, files.jpgCard));
  assert.equal(jpeg[0], 0xff);
  assert.equal(jpeg[1], 0xd8);
  assert.equal(fs.existsSync(path.join(root, 'img/og-social-card.2df767b8cd4c.jpg')), true);
  assert.equal(fs.existsSync(path.join(root, 'img/logo-wide.93482c78bb94.png')), true);
  // Cached social URLs must stay 200. These are the optimized bytes, not redirects.
  assert.equal(fs.readFileSync(path.join(root, 'img/hero-bg.jpg')).equals(fs.readFileSync(path.join(root, files.jpgHero))), true);
  assert.equal(fs.readFileSync(path.join(root, 'img/og-social-card.jpg')).equals(fs.readFileSync(path.join(root, files.jpgCard))), true);
  assert.equal(fs.readFileSync(path.join(root, 'img/logo-wide.png')).equals(fs.readFileSync(path.join(root, files.pngLogo))), true);

  assert.match(indexHtml, /property="og:image" content="https:\/\/fanreactionsfc\.com\/img\/og-social-card\.[a-f0-9]{12}\.jpg"/);
  assert.match(indexHtml, /name="twitter:image" content="https:\/\/fanreactionsfc\.com\/img\/og-social-card\.[a-f0-9]{12}\.jpg"/);
  assert.match(indexHtml, /property="og:image:type" content="image\/jpeg"/);
  assert.doesNotMatch(indexHtml, /property="og:image" content="[^"]*\.webp"/);
  assert.match(appJs, /<source srcset="\/img\/logo-wide\.[a-f0-9]{12}\.webp" type="image\/webp">/);
  assert.match(appJs, /<img src="\/img\/logo-wide\.[a-f0-9]{12}\.png" alt="FanReactionsFC" class="hero-logo">/);
  assert.match(css, /image-set\(url\('\/img\/hero-bg\.[a-f0-9]{12}\.webp'\) type\('image\/webp'\)/);
  assert.match(appJs, /poster="\/img\/hero-bg\.[a-f0-9]{12}\.jpg"/);

  for (const exact of [
    '/img/hero-bg.840e2cc54f14.webp',
    '/img/hero-bg.591229d52871.jpg',
    '/img/og-social-card.009231bf8bde.jpg',
    '/img/logo-wide.6b09d9e11706.webp',
    '/img/logo-wide.be03ad74c9ba.png',
  ]) {
    const block = toml.slice(toml.indexOf(`for = "${exact}"`));
    assert.match(block, /Cache-Control = "public, max-age=31536000, immutable"/);
  }
  for (const legacy of ['/img/hero-bg.jpg', '/img/og-social-card.jpg', '/img/logo-wide.png']) {
    const block = toml.slice(toml.indexOf(`for = "${legacy}"`));
    assert.match(block, /Cache-Control = "public, max-age=86400"/);
    assert.doesNotMatch(block.slice(0, 180), /immutable/);
    assert.doesNotMatch(toml, new RegExp(`from = "${legacy.replace(/\//g, '\\/')}"`));
  }
  const legacyPaths = ['/img/hero-bg.jpg', '/img/og-social-card.jpg', '/img/logo-wide.png'];
  for (const rel of walkSources(root)) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const legacy of legacyPaths) {
      assert.equal(text.includes(legacy), false, rel + ' still references ' + legacy);
    }
  }
  assert.match(toml, /for = "\/"\s+\[headers\.values\]\s+Cache-Control = "public, max-age=300, s-maxage=300"/);
  assert.match(toml, /for = "\/admin"\s+\[headers\.values\]\s+Cache-Control = "private, no-store"/);
  assert.match(toml, /for = "\/account"\s+\[headers\.values\]\s+Cache-Control = "private, no-store"/);
  assert.match(toml, /for = "\/assets\/\*"[\s\S]*?Cache-Control = "public, max-age=31536000, immutable"/);
});

test('logo-round is a hashed webp plus png, and the old path stays a day-cached png', () => {
  const originalBytes = 42737;
  const png = 'img/logo-round.e875a128f032.png';
  const webp = 'img/logo-round.ec47fd2628fd.webp';
  assert.equal(sha12(path.join(root, png)), 'e875a128f032');
  assert.equal(sha12(path.join(root, webp)), 'ec47fd2628fd');
  assert.ok(fs.statSync(path.join(root, png)).size < originalBytes);
  assert.ok(fs.statSync(path.join(root, webp)).size < originalBytes);
  assert.ok(fs.statSync(path.join(root, webp)).size < fs.statSync(path.join(root, png)).size);
  assert.equal(
    fs.readFileSync(path.join(root, 'img/logo-round.png')).equals(fs.readFileSync(path.join(root, png))),
    true
  );
  assert.match(indexHtml, /rel="icon" type="image\/png" href="\/img\/logo-round\.[a-f0-9]{12}\.png"/);
  assert.match(indexHtml, /rel="apple-touch-icon" href="\/img\/logo-round\.[a-f0-9]{12}\.png"/);
  assert.doesNotMatch(indexHtml, /rel="icon"[^>]*logo-round\.[a-f0-9]{12}\.webp/);
  assert.match(indexHtml, /<source srcset="\/img\/logo-round\.[a-f0-9]{12}\.webp" type="image\/webp"><img src="\/img\/logo-round\.[a-f0-9]{12}\.png" alt="FanReactionsFC" class="brand-logo-round">/);
  assert.match(appJs, /<source srcset="\/img\/logo-round\.[a-f0-9]{12}\.webp" type="image\/webp">/);
  assert.match(appJs, /src="\/img\/logo-round\.[a-f0-9]{12}\.png" alt="FanReactionsFC" class="frfc-banner-logo"/);
  assert.match(css, /picture:has\(> \.brand-logo-round\),picture:has\(> \.frfc-banner-logo\)\{display:contents\}/);
  for (const exact of ['/img/logo-round.ec47fd2628fd.webp', '/img/logo-round.e875a128f032.png']) {
    const block = toml.slice(toml.indexOf(`for = "${exact}"`));
    assert.match(block, /Cache-Control = "public, max-age=31536000, immutable"/);
  }
  const legacy = toml.slice(toml.indexOf('for = "/img/logo-round.png"'));
  assert.match(legacy, /Cache-Control = "public, max-age=86400"/);
  assert.doesNotMatch(legacy.slice(0, 180), /immutable/);
  assert.doesNotMatch(toml, /from = "\/img\/logo-round\.png"/);
  for (const rel of walkSources(root)) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(text.includes('/img/logo-round.png'), false, rel + ' still references /img/logo-round.png');
  }
});
