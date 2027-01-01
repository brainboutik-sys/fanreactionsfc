const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { writeBrowserDirectorySnapshot, BROWSER_DIRECTORY_SELECT } = require('../netlify/generate-og-images.js');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');

test('the browser directory no longer selects every frfc_streamers column', () => {
  assert.doesNotMatch(appJs, /frfc_streamers'\)\.select\('\*'\)/);
  assert.match(appJs, /\/data\/creators-directory\.json/);
  assert.match(appJs, /CREATOR_LIVE_SELECT = 'id,is_live,live_video_id/);
  assert.match(appJs, /CREATORS_CACHE_TTL_MS = 20 \* 60 \* 1000/);
  assert.match(appJs, /refreshLiveCreatorFlags/);
});

test('the browser snapshot omits live fields and the CDN caches the JSON', () => {
  assert.equal(BROWSER_DIRECTORY_SELECT.includes('is_live'), false);
  const snap = writeBrowserDirectorySnapshot([
    { id: '1', name: 'AFTV', slug: 'aftvmedia', team: 'Arsenal', is_live: true, live_video_id: 'abcdefghijk' },
  ]);
  assert.equal(Object.hasOwn(snap.creators[0], 'is_live'), false);
  assert.equal(Object.hasOwn(snap.creators[0], 'live_video_id'), false);
  assert.match(toml, /for = "\/data\/creators-directory\.json"/);
  assert.match(toml, /for = "\/data\/creators-directory\.json"[\s\S]*s-maxage=3600/);
  fs.rmSync(path.join(root, 'data'), { recursive: true, force: true });
});
