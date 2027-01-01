const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { fingerprintImages, sha12 } = require('../netlify/fingerprint-images.js');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frfc-img-'));
  fs.mkdirSync(path.join(root, 'img', 'crests'), { recursive: true });
  fs.mkdirSync(path.join(root, 'img', 'leagues'), { recursive: true });
  fs.mkdirSync(path.join(root, 'img', 'icons'), { recursive: true });
  fs.mkdirSync(path.join(root, 'img', 'promo'), { recursive: true });
  fs.mkdirSync(path.join(root, 'img', 'og', 'clubs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'img', 'og', 'leagues'), { recursive: true });
  fs.mkdirSync(path.join(root, 'js', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'js', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'img', 'crests', 'arsenal.svg'), '<svg>arsenal</svg>');
  fs.writeFileSync(path.join(root, 'img', 'leagues', 'premier-league.png'), 'league-bytes');
  fs.writeFileSync(path.join(root, 'img', 'icons', 'creator-battle.png'), 'battle-bytes');
  fs.writeFileSync(path.join(root, 'img', 'promo', 'card.webp'), 'promo-bytes');
  fs.writeFileSync(path.join(root, 'img', 'og', 'clubs', 'arsenal.png'), 'club-card');
  fs.writeFileSync(path.join(root, 'img', 'og', 'leagues', 'premier-league.png'), 'league-card');
  fs.writeFileSync(path.join(root, 'img', 'og', 'rankings.png'), 'rank-card');
  fs.writeFileSync(path.join(root, 'js', 'data', 'teams.js'), "const TEAM_CRESTS = { Arsenal: '/img/crests/arsenal.svg' };\nconst logo = '/img/leagues/premier-league.png';\n");
  fs.writeFileSync(path.join(root, 'js', 'app.js'), "const icon = '/img/icons/creator-battle.png';\n");
  fs.writeFileSync(path.join(root, 'js', 'lib', 'studio-promo.js'), "const src = '/img/promo/card.webp';\n");
  fs.writeFileSync(path.join(root, 'img', 'og', 'manifest.json'), JSON.stringify({
    clubs: { arsenal: { path: '/img/og/clubs/arsenal.png', count: 85 } },
    rankings: { path: '/img/og/rankings.png', count: 507 },
    leagues: { 'premier-league': { path: '/img/og/leagues/premier-league.png', count: 340 } },
  }));
  return root;
}

test('fingerprint-images writes hashed copies, rewrites references, and keeps originals', () => {
  const root = fixture();
  const originalCrest = fs.readFileSync(path.join(root, 'img', 'crests', 'arsenal.svg'));
  const result = fingerprintImages(root);
  const hashedCrest = result.urls['/img/crests/arsenal.svg'];
  assert.match(hashedCrest, /^\/assets\/img\/crests\/arsenal\.[a-f0-9]{12}\.svg$/);
  assert.equal(sha12(originalCrest), hashedCrest.match(/\.([a-f0-9]{12})\.svg$/)[1]);
  assert.equal(fs.readFileSync(path.join(root, hashedCrest.slice(1))).equals(originalCrest), true);
  assert.equal(fs.readFileSync(path.join(root, 'img', 'crests', 'arsenal.svg')).equals(originalCrest), true);

  const teams = fs.readFileSync(path.join(root, 'js', 'data', 'teams.js'), 'utf8');
  assert.match(teams, /\/assets\/img\/crests\/arsenal\.[a-f0-9]{12}\.svg/);
  assert.match(teams, /\/assets\/img\/leagues\/premier-league\.[a-f0-9]{12}\.png/);
  assert.doesNotMatch(teams, /\/img\/crests\/arsenal\.svg/);

  const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
  assert.match(app, /\/assets\/img\/icons\/creator-battle\.[a-f0-9]{12}\.png/);
  const promo = fs.readFileSync(path.join(root, 'js', 'lib', 'studio-promo.js'), 'utf8');
  assert.match(promo, /\/assets\/img\/promo\/card\.[a-f0-9]{12}\.webp/);

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'img', 'og', 'manifest.json'), 'utf8'));
  assert.match(manifest.clubs.arsenal.path, /^\/assets\/img\/og\/clubs\/arsenal\.[a-f0-9]{12}\.png$/);
  assert.match(manifest.rankings.path, /^\/assets\/img\/og\/rankings\.[a-f0-9]{12}\.png$/);
  assert.match(manifest.leagues['premier-league'].path, /^\/assets\/img\/og\/leagues\/premier-league\.[a-f0-9]{12}\.png$/);
  assert.equal(fs.existsSync(path.join(root, 'img', 'og', 'clubs', 'arsenal.png')), true);
});

test('a changed preview card gets a new hashed URL', () => {
  const root = fixture();
  const first = fingerprintImages(root).urls['/img/og/clubs/arsenal.png'];
  fs.writeFileSync(path.join(root, 'img', 'og', 'clubs', 'arsenal.png'), 'club-card-v2');
  const second = fingerprintImages(root).urls['/img/og/clubs/arsenal.png'];
  assert.notEqual(first, second);
  assert.equal(fs.existsSync(path.join(root, second.slice(1))), true);
});

test('the repo build fingerprints images and caches hashed assets immutably', () => {
  const root = path.join(__dirname, '..');
  const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  assert.match(toml, /node netlify\/fingerprint-images\.js/);
  assert.match(toml, /for = "\/assets\/\*"[\s\S]*?Cache-Control = "public, max-age=31536000, immutable"/);
  assert.match(toml, /for = "\/img\/promo\/stream-builder-studio-c269163c9aa6\.webp"[\s\S]*?Cache-Control = "public, max-age=31536000, immutable"/);
  const teams = fs.readFileSync(path.join(root, 'js', 'data', 'teams.js'), 'utf8');
  assert.match(teams, /\/img\/crests\/arsenal\.svg/);
  assert.equal(fs.existsSync(path.join(root, 'img', 'crests', 'arsenal.svg')), true);
  assert.equal(fs.existsSync(path.join(root, 'img', 'icons', 'creator-battle.png')), true);
  assert.equal(fs.existsSync(path.join(root, 'img', 'promo', 'stream-builder-studio-c269163c9aa6.webp')), true);
});

test('the CLI does not rewrite the repo unless this is a Netlify publish build', () => {
  const repo = path.join(__dirname, '..');
  const before = fs.readFileSync(path.join(repo, 'js', 'data', 'teams.js'), 'utf8');
  const run = spawnSync(process.execPath, [path.join(repo, 'netlify', 'fingerprint-images.js')], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, CONTEXT: 'dev', NETLIFY: 'true', FINGERPRINT_IMAGES: '' },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /skipped/);
  assert.equal(fs.readFileSync(path.join(repo, 'js', 'data', 'teams.js'), 'utf8'), before);
});
