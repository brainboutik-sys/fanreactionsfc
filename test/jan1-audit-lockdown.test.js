const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const adminJs = fs.readFileSync(path.join(root, 'js', 'admin.js'), 'utf8');

function withCwd(fn) {
  const prev = process.cwd();
  process.chdir(root);
  return Promise.resolve().then(fn).finally(() => process.chdir(prev));
}

test('bare /manage and /docs rewrite to the real not-found page', () => {
  for (const from of ['/manage', '/manage/', '/docs', '/docs/', '/docs/*']) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      toml,
      new RegExp(`from = "${escaped}"\\s+to = "/\\.netlify/functions/not-found"\\s+status = 200\\s+force = true`)
    );
  }
  assert.match(toml, /from = "\/manage\/\*"\s+to = "\/index\.html"\s+status = 200/);
  assert.doesNotMatch(toml, /from = "\/docs\/\*"\s+to = "\/index\.html"/);
  assert.doesNotMatch(toml, /from = "\/manage"\s+to = "\/index\.html"/);
});

test('existing Köln club redirects and robots disallows stay in place', () => {
  assert.match(toml, /from = "\/clubs\/1-fc-koln"\s+to = "\/clubs\/1-fc-k-ln"\s+status = 301\s+force = true/);
  assert.match(toml, /from = "\/clubs\/1-fc-koln\/"\s+to = "\/clubs\/1-fc-k-ln"\s+status = 301\s+force = true/);
  assert.match(robots, /Disallow: \/admin/);
  assert.match(robots, /Disallow: \/account/);
  assert.match(robots, /Disallow: \/manage\//);
  assert.match(robots, /Disallow: \/docs\//);
});

test('not-found body for /manage and /docs is the 404 page, not the homepage', async () => {
  const { handler } = require('../netlify/functions/not-found.js');
  await withCwd(async () => {
    for (const reqPath of ['/manage', '/manage/', '/docs', '/docs/']) {
      const res = await handler({ path: reqPath, rawUrl: 'https://fanreactionsfc.com' + reqPath });
      assert.equal(res.statusCode, 404, reqPath);
      assert.equal(res.headers['X-Robots-Tag'], 'noindex, follow', reqPath);
      assert.match(res.body, /<h1 class="es-title">Page not found<\/h1>/);
      assert.match(res.body, /name="robots" content="noindex, follow"/);
      assert.doesNotMatch(res.body, /canonical" id="canonicalLink" href="https:\/\/fanreactionsfc.com\/"/);
      assert.doesNotMatch(res.body, /Discover the best football/);
      assert.match(res.body, new RegExp('No page at <code>' + reqPath.replace('/', '\\/') + '<\\/code>'));
    }
  });
});

test('signed-in account and admin still boot from the private shell', async () => {
  assert.match(appJs, /path === '\/account'/);
  assert.match(appJs, /path\.startsWith\('\/admin'\)/);
  assert.match(appJs, /path\.startsWith\('\/manage\/'\)/);
  assert.match(appJs, /createClient\(SUPABASE_URL, SUPABASE_KEY\)/);
  const { handler } = require('../netlify/functions/private-pages.js');
  await withCwd(async () => {
    const account = await handler({ path: '/account' });
    const admin = await handler({ path: '/admin' });
    for (const res of [account, admin]) {
      assert.equal(res.statusCode, 401);
      assert.match(res.body, /src="\/js\/app\.js"/);
      assert.match(res.body, /id="app"/);
    }
  });
});

test('admin tables and admin functions stay closed without a session', () => {
  const adminUsers = fs.readFileSync(path.join(root, 'netlify/functions/admin-users.js'), 'utf8');
  const adminNewsletter = fs.readFileSync(path.join(root, 'netlify/functions/admin-newsletter.js'), 'utf8');
  const adminClicks = fs.readFileSync(path.join(root, 'netlify/functions/admin-link-clicks.js'), 'utf8');
  const adminPayments = fs.readFileSync(path.join(root, 'netlify/functions/admin-unlinked-payments.js'), 'utf8');
  for (const src of [adminUsers, adminNewsletter, adminClicks, adminPayments]) {
    assert.match(src, /Missing auth token/);
    assert.match(src, /auth\/v1\/user/);
  }
  assert.match(adminJs, /sb\.from\('frfc_admin_roles'\)/);
  assert.match(adminJs, /sb\.from\('frfc_submissions'\)\.select\('\*'\)/);
  const lockdown = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261201101314_lock_down_anon_reads.sql'),
    'utf8'
  );
  assert.match(lockdown, /revoke select, update, delete on table public\.%I from anon/);
  assert.match(lockdown, /'frfc_submissions'/);
  assert.match(lockdown, /revoke select, insert, update, delete, truncate on table public\.frfc_user_profiles from anon/);
});
