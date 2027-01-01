const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const peer = require('../js/lib/peer-rank.js');
const directory = require('../netlify/functions/_shared/creator-directory.js');
const { writeDirectorySnapshot } = require('../netlify/generate-og-images.js');

const ROWS = [
  { id: '1', name: 'Zed', slug: 'zed', team: 'Arsenal', league: 'Premier League', subscriber_count: 10, total_view_count: 100, video_count: 4, content_types: ['Reactions'], channel_url: 'https://youtube.com/@zed', is_live: true },
  { id: '2', name: 'Ann', slug: 'ann', team: 'Arsenal', league: 'Premier League', subscriber_count: 50, total_view_count: 80, video_count: 9, content_types: ['Watchalong'], channel_url: 'https://youtube.com/@ann', is_live: false },
  { id: '3', name: 'Mo', slug: 'mo', team: 'Chelsea', league: 'Premier League', subscriber_count: 40, total_view_count: 200, video_count: 3, content_types: ['Reactions'], channel_url: 'https://youtube.com/@mo' },
];

test('the directory snapshot drops live fields and keeps rank inputs', () => {
  const slim = directory.slimRow(ROWS[0]);
  assert.equal(Object.hasOwn(slim, 'is_live'), false);
  assert.equal(slim.subscriber_count, 10);
  assert.equal(slim.total_view_count, 100);
  assert.equal(slim.video_count, 4);
});

test('snapshot ranks match addSiteRanks on the same rows', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frfc-dir-'));
  const snapPath = path.join(tmp, 'creator-directory.json');
  const prev = process.env.CREATOR_DIRECTORY_SNAPSHOT;
  process.env.CREATOR_DIRECTORY_SNAPSHOT = snapPath;
  directory.resetCreatorDirectoryCache();
  try {
    fs.writeFileSync(snapPath, JSON.stringify({
      rows: directory.sortDirectory(ROWS.map(directory.slimRow)),
    }));
    const loaded = await directory.loadCreatorDirectory({});
    const fromSnap = peer.addSiteRanks({}, ROWS[1], loaded);
    const fromLive = peer.addSiteRanks({}, ROWS[1], directory.sortDirectory(ROWS.map(directory.slimRow)));
    assert.deepEqual(fromSnap.ranks, fromLive.ranks);
    assert.equal(fromSnap.ranks.subs.club.rank, 1);
    assert.equal(fromSnap.ranks.subs.overall.rank, 1);
  } finally {
    if (prev === undefined) delete process.env.CREATOR_DIRECTORY_SNAPSHOT;
    else process.env.CREATOR_DIRECTORY_SNAPSHOT = prev;
    directory.resetCreatorDirectoryCache();
  }
});

test('a warm cache coalesces concurrent snapshot reads', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frfc-dir-'));
  const snapPath = path.join(tmp, 'creator-directory.json');
  const prev = process.env.CREATOR_DIRECTORY_SNAPSHOT;
  const prevCtx = process.env.NODE_TEST_CONTEXT;
  process.env.CREATOR_DIRECTORY_SNAPSHOT = snapPath;
  delete process.env.NODE_TEST_CONTEXT;
  directory.resetCreatorDirectoryCache();
  fs.writeFileSync(snapPath, JSON.stringify({ rows: ROWS.map(directory.slimRow) }));
  try {
    const [a, b] = await Promise.all([
      directory.loadCreatorDirectory({}),
      directory.loadCreatorDirectory({}),
    ]);
    assert.equal(a, b);
    assert.equal(a.length, 3);
  } finally {
    if (prev === undefined) delete process.env.CREATOR_DIRECTORY_SNAPSHOT;
    else process.env.CREATOR_DIRECTORY_SNAPSHOT = prev;
    if (prevCtx === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = prevCtx;
    directory.resetCreatorDirectoryCache();
  }
});

test('writeDirectorySnapshot stores rank columns and omits live status', () => {
  const out = writeDirectorySnapshot(ROWS);
  assert.equal(out.rows.length, 3);
  assert.equal(out.rows.every((row) => !Object.hasOwn(row, 'is_live')), true);
  const disk = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'netlify/functions/_shared/creator-directory.json'), 'utf8'));
  assert.equal(disk.rows.length, 3);
  fs.unlinkSync(path.join(__dirname, '..', 'netlify/functions/_shared/creator-directory.json'));
});
