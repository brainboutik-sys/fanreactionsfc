const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const og = require('../js/lib/og-preview.js');
const { generateOgImages } = require('../netlify/generate-og-images.js');

function withCwd(fn) {
  const prev = process.cwd();
  process.chdir(root);
  return Promise.resolve()
    .then(fn)
    .finally(() => process.chdir(prev));
}

function pythonJson(args) {
  const r = spawnSync('python3', [path.join(root, 'netlify/og-preview/render_club_preview.py')].concat(args), {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}

test('colour rules match the FRFC preview spec', () => {
  const arsenal = og.resolveColours('#EF0107', '#FFFFFF');
  assert.equal(arsenal.bg, '#EF0107');
  assert.equal(arsenal.accent, '#FFFFFF');

  const city = og.resolveColours('#6CABDD', '#1C2C5B');
  assert.equal(city.bg, '#1C2C5B');
  assert.equal(city.accent, '#6CABDD');
  assert.equal(city.rule, 'B');

  const coventry = og.resolveColours('#059DD9', '#FFFFFF');
  assert.equal(coventry.bg, '#047FB0');
  assert.match(coventry.rule, /^C:0\.81/);

  const palace = og.resolveColours('#1B458F', '#C4122E');
  assert.equal(palace.accent, '#F6BE06');

  const hull = og.resolveColours('#F18A01', '#000000');
  assert.equal(hull.bg, '#000000');
  assert.equal(hull.accent, '#F18A01');

  const py = pythonJson(['colours', '--primary', '#059DD9', '--secondary', '#FFFFFF']);
  assert.equal(py.bg, coventry.bg);
});

test('long club names shrink to the spec sizes', () => {
  const united = pythonJson(['size', '--name', 'Manchester United']);
  const brighton = pythonJson(['size', '--name', 'Brighton & Hove Albion']);
  const wolves = pythonJson(['size', '--name', 'Wolverhampton Wanderers']);
  assert.ok(Math.abs(united.size - 126) <= 2, 'Manchester United ' + united.size);
  assert.ok(Math.abs(brighton.size - 106) <= 2, 'Brighton ' + brighton.size);
  assert.ok(Math.abs(wolves.size - 88) <= 2, 'Wolves ' + wolves.size);
});

test('SEO full names are used on the card and in alt text', () => {
  assert.equal(og.clubFullName('Man United'), 'Manchester United');
  assert.equal(og.clubFullName('Man City'), 'Manchester City');
  assert.equal(og.clubFullName('Nottm Forest'), 'Nottingham Forest');
  assert.equal(og.clubFullName('Arsenal'), 'Arsenal');
  assert.equal(og.clubFullName('Como'), 'Como');
  assert.equal(
    og.clubOgAlt('Man United', 50),
    'Top 50 Manchester United fan YouTubers, ranked on FanReactionsFC'
  );
});

test('club hub meta uses a generated image and falls back without one', async () => {
  const { handler } = require('../netlify/functions/club-og.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-preview-'));
  const manifestPath = path.join(tmp, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    clubs: {
      arsenal: {
        path: '/img/og/clubs/arsenal.png',
        count: 85,
        alt: 'Top 85 Arsenal fan YouTubers, ranked on FanReactionsFC',
      },
    },
  }));
  const prevManifest = process.env.OG_PREVIEW_MANIFEST;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.OG_PREVIEW_MANIFEST = manifestPath;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  og.resetManifestCache();
  try {
    await withCwd(async () => {
      const arsenal = await handler({ path: '/clubs/arsenal' });
      assert.equal(arsenal.statusCode, 200);
      assert.match(arsenal.body, /property="og:image" content="https:\/\/fanreactionsfc\.com\/img\/og\/clubs\/arsenal\.png\?v=85"/);
      assert.match(arsenal.body, /property="og:image:secure_url" content="https:\/\/fanreactionsfc\.com\/img\/og\/clubs\/arsenal\.png\?v=85"/);
      assert.match(arsenal.body, /name="twitter:image" content="https:\/\/fanreactionsfc\.com\/img\/og\/clubs\/arsenal\.png\?v=85"/);
      assert.match(arsenal.body, /property="og:image:type" content="image\/png"/);
      assert.match(arsenal.body, /property="og:image:width" content="1200"/);
      assert.match(arsenal.body, /property="og:image:height" content="630"/);
      assert.match(arsenal.body, /name="twitter:card" content="summary_large_image"/);
      assert.match(arsenal.body, /property="og:image:alt" content="Top 85 Arsenal fan YouTubers, ranked on FanReactionsFC"/);
      assert.match(arsenal.body, new RegExp('<title>Best Arsenal Fan YouTubers \\(' + new Date().getUTCFullYear() + '\\) – Ranked \\| FanReactionsFC<\\/title>'));

      const como = await handler({ path: '/clubs/como' });
      assert.equal(como.statusCode, 200);
      assert.match(como.body, /property="og:image" content="https:\/\/fanreactionsfc\.com\/img\/og-social-card\.2df767b8cd4c\.jpg"/);
      assert.match(como.body, /name="twitter:image" content="https:\/\/fanreactionsfc\.com\/img\/og-social-card\.2df767b8cd4c\.jpg"/);
      assert.doesNotMatch(como.body, /img\/og\/clubs\/como\.png/);
    });
  } finally {
    if (prevManifest === undefined) delete process.env.OG_PREVIEW_MANIFEST;
    else process.env.OG_PREVIEW_MANIFEST = prevManifest;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    og.resetManifestCache();
  }
});

test('rankings meta uses generated cards for the hub and a league page', async () => {
  const { handler } = require('../netlify/functions/rankings.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-rank-'));
  const manifestPath = path.join(tmp, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    rankings: {
      path: '/img/og/rankings.png',
      count: 507,
      alt: 'The ultimate football YouTuber rankings on FanReactionsFC',
    },
    leagues: {
      'premier-league': {
        path: '/img/og/leagues/premier-league.png',
        count: 340,
        alt: 'Top 340 Premier League fan YouTubers, ranked on FanReactionsFC',
      },
    },
  }));
  const prevManifest = process.env.OG_PREVIEW_MANIFEST;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.OG_PREVIEW_MANIFEST = manifestPath;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  og.resetManifestCache();
  try {
    await withCwd(async () => {
      const all = await handler({ path: '/rankings' });
      assert.match(all.body, new RegExp('<title>Best Football YouTubers \\(' + new Date().getUTCFullYear() + '\\) – Ranked \\| FanReactionsFC<\\/title>'));
      assert.match(all.body, /img\/og\/rankings\.png\?v=507/);
      const pl = await handler({
        path: '/rankings',
        queryStringParameters: { league: 'Premier League' },
      });
      assert.match(pl.body, /img\/og\/leagues\/premier-league\.png\?v=340/);
      assert.match(pl.body, /<title>Best Premier League Fan YouTubers Ranked \| FanReactionsFC<\/title>/);
    });
  } finally {
    if (prevManifest === undefined) delete process.env.OG_PREVIEW_MANIFEST;
    else process.env.OG_PREVIEW_MANIFEST = prevManifest;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    og.resetManifestCache();
  }
});

test('a failed public data fetch writes an empty manifest and does not throw', async () => {
  const prev = process.env.OG_PREVIEW_FETCH;
  process.env.OG_PREVIEW_FETCH = 'fail';
  try {
    const result = await generateOgImages();
    assert.equal(result.manifest.ok, false);
    assert.match(result.manifest.reason, /fetch-failed/);
    assert.deepEqual(result.manifest.clubs, {});
    assert.equal(result.manifest.rankings, null);
  } finally {
    if (prev === undefined) delete process.env.OG_PREVIEW_FETCH;
    else process.env.OG_PREVIEW_FETCH = prev;
  }
});
