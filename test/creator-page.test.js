const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const page = require('../js/lib/creator-page.js');
const peer = require('../js/lib/peer-rank.js');

const NOW = Date.parse('2026-12-28T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function iso(ms) {
  return new Date(ms).toISOString();
}

function historyPoint(daysAgo, count) {
  return { subscriber_count: count, recorded_at: iso(NOW - daysAgo * DAY) };
}

test('30-day subscriber change uses the first and last snapshot in the window', () => {
  const rows = [
    historyPoint(40, 1000),
    historyPoint(29, 1100),
    historyPoint(10, 1100),
    historyPoint(0, 1200),
  ];
  const change = page.seriesChange(page.filterSince(page.parseHistory(rows, 'subscriber_count'), NOW, 30));
  assert.equal(change, 100);
  assert.equal(page.subscriberChangeLabel(change), '+100 in 30 days');
  const html = page.subscriberGraphHtml(rows, { now: NOW, rangeDays: 30 });
  assert.match(html, /id="creator-sub-graph"/);
  assert.match(html, /\+100/);
  assert.match(html, /sub-sparkline/);
  assert.match(html, /YouTube rounds public subscriber counts/);
  assert.doesNotMatch(html, /data-sub-range="90"/);
});

test('a longer subscriber range appears only when the history is usable', () => {
  const short = [historyPoint(10, 100), historyPoint(0, 120)];
  assert.equal(page.longerSubscriberRangeUsable(short, NOW), false);

  const long = [];
  for (let d = 80; d >= 0; d -= 5) long.push(historyPoint(d, 1000 + (80 - d)));
  assert.equal(page.longerSubscriberRangeUsable(long, NOW), true);
  const html = page.subscriberGraphHtml(long, { now: NOW, rangeDays: 30 });
  assert.match(html, /data-sub-range="90"/);
  const longer = page.subscriberGraphHtml(long, { now: NOW, rangeDays: 90 });
  assert.match(longer, /last 90 days/);
});

test('the channel views graph stays hidden until two snapshots exist', () => {
  assert.equal(page.channelViewsGraphHtml([], { now: NOW }), '');
  assert.equal(page.channelViewsGraphHtml([{ view_count: 10, recorded_at: iso(NOW) }], { now: NOW }), '');
  const html = page.channelViewsGraphHtml([
    { view_count: 1000, recorded_at: iso(NOW - 10 * DAY) },
    { view_count: 1400, recorded_at: iso(NOW) },
  ], { now: NOW });
  assert.match(html, /id="creator-views-graph"/);
  assert.match(html, /\+400/);
  assert.match(html, /not backfilled/);
});

test('tracked highlights use the latest snapshot and stored titles, labelled as recent uploads', () => {
  const metrics = [
    { video_id: 'aaaaaaaaaaa', views: 10, likes: 1, comments: 1, recorded_at: iso(NOW - 2 * DAY) },
    { video_id: 'aaaaaaaaaaa', views: 50, likes: 8, comments: 2, recorded_at: iso(NOW - DAY) },
    { video_id: 'bbbbbbbbbbb', views: 40, likes: 9, comments: 7, recorded_at: iso(NOW - DAY) },
    { video_id: 'ccccccccccc', views: 20, likes: 3, comments: 1, recorded_at: iso(NOW - DAY) },
  ];
  const titles = page.titleMapFromSources(
    { latest_video_id: 'aaaaaaaaaaa', latest_video_title: 'Latest stored title' },
    [{ video_id: 'bbbbbbbbbbb', title: 'Playlist title' }]
  );
  const model = page.trackedHighlights(metrics, titles);
  assert.equal(model.trackedCount, 3);
  assert.equal(model.mostViewed.videoId, 'aaaaaaaaaaa');
  assert.equal(model.mostViewed.title, 'Latest stored title');
  assert.equal(model.mostLiked.videoId, 'bbbbbbbbbbb');
  assert.equal(model.mostLiked.title, 'Playlist title');
  assert.equal(model.mostCommented.videoId, 'bbbbbbbbbbb');
  const html = page.trackedHighlightsHtml(model);
  assert.match(html, /Tracked recent uploads/);
  assert.match(html, /not the channel's full catalogue and not all-time records/);
  assert.doesNotMatch(html, /\bever\b/i);
  const untitled = page.trackedHighlightsHtml(page.trackedHighlights(metrics, {}));
  assert.match(untitled, /Recent upload/);
  assert.match(untitled, /i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/mqdefault\.jpg/);
});

test('battle record hides when there are no battles', () => {
  assert.equal(page.battleRecord(0, 0), null);
  assert.equal(page.battleRecordHtml(null), '');
  const record = page.battleRecord(3, 1);
  assert.equal(record.winRate, 0.75);
  const html = page.battleRecordHtml(record);
  assert.match(html, /cp-battle-icon--wins/);
  assert.match(html, /cp-battle-icon--losses/);
  assert.match(html, /stroke-dasharray="\d+ 100"/);
  assert.match(html, /Wins/);
  assert.match(html, />3</);
  assert.match(html, />1</);
  assert.match(html, /75%/);
});

test('matchday share counts stored uploads around club fixtures only', () => {
  const videos = [
    { video_id: 'aaaaaaaaaaa', published_at: '2026-12-20T14:00:00Z' },
    { video_id: 'bbbbbbbbbbb', published_at: '2026-12-10T12:00:00Z' },
  ];
  const fixtures = [
    { home_team: 'Arsenal', away_team: 'Chelsea', kickoff_at: '2026-12-20T15:00:00Z' },
    { home_team: 'Liverpool', away_team: 'Everton', kickoff_at: '2026-12-10T12:00:00Z' },
  ];
  const model = page.matchdayShare(videos, fixtures, 'Arsenal');
  assert.equal(model.around, 1);
  assert.equal(model.stored, 2);
  const html = page.matchdayShareHtml(model);
  assert.match(html, /1<\/strong> of <strong>2/);
  assert.match(html, /Recent stored uploads only/);
  assert.equal(page.matchdayShare(videos, fixtures, 'Multi-Club / Other'), null);
  assert.equal(page.matchdayShare([], fixtures, 'Arsenal'), null);
});

test('claim prompt is omitted for a claimed channel and does not invent a description', () => {
  assert.equal(page.claimPromptHtml({ name: 'AFTV', claimed_by: 'user-1', slug: 'aftv' }), '');
  const html = page.claimPromptHtml({ id: '11111111-1111-4111-8111-111111111111', name: 'AFTV', slug: 'aftv' }, { interactive: true });
  assert.match(html, /Is this your channel/);
  assert.match(html, /see how many people FanReactionsFC sent/);
  assert.match(html, /Click counts stay private/);
  assert.equal(page.storedDescription({ description: '  Arsenal fan channel. ' }), 'Arsenal fan channel.');
  assert.equal(page.storedDescription({ description: '   ' }), '');
});

test('club rank ignores Verified and Featured flags', () => {
  const directory = [
    { id: '11111111-1111-4111-8111-111111111111', team: 'Arsenal', subscriber_count: 100, is_verified: true, featured: true },
    { id: '22222222-2222-4222-8222-222222222222', team: 'Arsenal', subscriber_count: 500, is_verified: false, featured: false },
  ];
  const featured = peer.buildPeerRank({
    creator: directory[0],
    directory: directory,
    metrics: [],
    history: [],
    now: NOW,
  });
  assert.equal(featured.rank, 2);
  assert.equal(featured.clubSize, 2);
});

test('creator prerender puts the 30-day change in HTML and hides owner clicks', async () => {
  const { handler } = require('../netlify/functions/creator-og.js');
  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  const origFetch = global.fetch;
  const urls = [];
  global.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('/rpc/frfc_creator_peer_rank')) {
      return {
        ok: true,
        json: async () => ({
          club_slug: 'wolves',
          club_label: 'Wolves',
          rank: 2,
          club_size: 6,
          subscriber_count: 50000,
          views_per_video: 1200,
          video_count: 4,
          club_median_views_per_video: 800,
          club_creators_with_videos: 4,
          week_delta: 20,
          week_from_count: 49980,
          week_to_count: 50000,
          week_from_at: iso(NOW - 7 * DAY),
          week_to_at: iso(NOW),
          week_gap_days: 7,
        }),
      };
    }
    if (u.includes('/rpc/get_creator_battle_stats')) {
      return { ok: true, json: async () => [{ wins: 0, losses: 0 }] };
    }
    if (u.includes('frfc_subscriber_history')) {
      return {
        ok: true,
        json: async () => [
          { subscriber_count: 49000, recorded_at: iso(Date.now() - 20 * DAY) },
          { subscriber_count: 50000, recorded_at: iso(Date.now() - 1 * DAY) },
        ],
      };
    }
    if (u.includes('frfc_video_metrics')) {
      return {
        ok: true,
        json: async () => [
          { video_id: 'abcdefghijk', views: 1200, likes: 40, comments: 8, recorded_at: iso(Date.now() - DAY) },
        ],
      };
    }
    if (u.includes('frfc_videos')) {
      return { ok: true, json: async () => [{ video_id: 'abcdefghijk', published_at: iso(Date.now() - DAY), title: 'Wolves watchalong' }] };
    }
    if (u.includes('frfc_fixtures')) {
      return { ok: true, json: async () => [{ home_team: 'Wolves', away_team: 'Arsenal', kickoff_at: iso(Date.now() - DAY) }] };
    }
    if (u.includes('frfc_channel_view_history')) {
      return { ok: false, status: 404, json: async () => ({ code: 'PGRST205' }) };
    }
    if (u.includes('team=eq')) return { ok: true, json: async () => [] };
    if (u.includes('frfc_streamers')) {
      return {
        ok: true,
        json: async () => [{
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Harry Mansell',
          slug: 'harry-mansell',
          team: 'Wolves',
          description: 'Wolves watchalongs.',
          subscriber_count: 50000,
          channel_url: 'https://www.youtube.com/@harrymansell',
          latest_video_id: 'abcdefghijk',
          latest_video_title: 'Wolves watchalong',
          latest_video_views: 1200,
        }],
      };
    }
    return { ok: true, json: async () => [] };
  };
  const prevCwd = process.cwd();
  process.chdir(path.join(__dirname, '..'));
  try {
    const res = await handler({ path: '/creators/harry-mansell' });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /\+1\.0K in 30 days|\+1000 in 30 days|\+1,000 in 30 days/);
    assert.match(res.body, /id="creator-sub-graph"/);
    assert.match(res.body, /id="creator-peer-rank"/);
    assert.match(res.body, /2 of 6/);
    assert.match(res.body, /Overall rank/);
    assert.match(res.body, /Tracked recent uploads/);
    assert.match(res.body, /Wolves watchalongs\./);
    assert.match(res.body, /Is this your channel/);
    assert.doesNotMatch(res.body, /id="creator-battle-record"/);
    assert.doesNotMatch(res.body, /id="creator-views-graph"/);
    assert.doesNotMatch(res.body, /Referral clicks|clicks_7d|clicks_30d|frfc_link_clicks/);
    assert.equal(urls.some((u) => u.includes('frfc_link_clicks') || u.includes('frfc_owner_referral')), false);
    assert.equal(urls.some((u) => u.includes('googleapis.com')), false);
  } finally {
    process.chdir(prevCwd);
    global.fetch = origFetch;
    if (prev === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('sync writes channel views and video titles without a new YouTube call', async () => {
  const sync = require('../netlify/functions/sync-background.js');
  const yt = [];
  const posts = [];
  const prev = {
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    yt: process.env.YOUTUBE_API_KEY,
    url: process.env.SUPABASE_URL,
    fetch: global.fetch,
  };
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
  process.env.YOUTUBE_API_KEY = 'yt';
  process.env.SUPABASE_URL = 'https://supabase.test';
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    const method = options.method || 'GET';
    if (u.includes('googleapis.com/youtube')) {
      yt.push(u);
      if (u.includes('/channels?')) {
        return jsonRes({
          items: [{
            id: 'UC1',
            statistics: { subscriberCount: '12', viewCount: '4000', videoCount: '2' },
            snippet: { publishedAt: '2020-01-01T00:00:00Z', thumbnails: { high: { url: 'https://img.example/a.jpg' } } },
            contentDetails: { relatedPlaylists: { uploads: 'UU1' } },
          }],
        });
      }
      if (u.includes('/playlistItems?')) {
        return jsonRes({
          items: [{ snippet: { resourceId: { videoId: 'vid00000001' }, publishedAt: '2026-11-16T22:10:00Z', title: 'Full time reaction' } }],
        });
      }
      if (u.includes('/videos?')) {
        return jsonRes({
          items: [{ id: 'vid00000001', statistics: { viewCount: '9', likeCount: '2', commentCount: '1' }, snippet: { liveBroadcastContent: 'none' } }],
        });
      }
    }
    if (method === 'POST' && (u.includes('/frfc_channel_view_history') || u.includes('/frfc_videos') || u.includes('/frfc_video_metrics') || u.includes('/frfc_subscriber_history'))) {
      posts.push({ url: u, body: JSON.parse(options.body) });
      return jsonRes({});
    }
    if (method === 'POST' && u.includes('/frfc_job_runs')) return jsonRes([{ id: 'job-1' }]);
    if (u.includes('/frfc_streamers?')) {
      return jsonRes([{ id: 'creator-1', name: 'AFTV', channel_url: 'https://www.youtube.com/@aftv', avatar_custom: false }]);
    }
    return jsonRes({});
  };
  try {
    const res = await sync.handler({
      httpMethod: 'POST',
      body: JSON.stringify({ next_run: '2026-12-28T07:00:00.000Z' }),
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.quota_units_official, 3);
    assert.equal(body.viewHistoryRecorded, 1);
    assert.equal(yt.length, 3);
    const views = posts.find((p) => p.url.includes('/frfc_channel_view_history'));
    assert.deepEqual(views.body, [{ creator_id: 'creator-1', view_count: 4000 }]);
    const videos = posts.find((p) => p.url.includes('/frfc_videos'));
    assert.equal(videos.body[0].title, 'Full time reaction');
  } finally {
    global.fetch = prev.fetch;
    if (prev.key == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev.key;
    if (prev.yt == null) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = prev.yt;
    if (prev.url == null) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prev.url;
  }
});

test('a missing view-history table does not fail the YouTube sync', async () => {
  const sync = require('../netlify/functions/sync-background.js');
  const prevFetch = global.fetch;
  const prev = {
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    yt: process.env.YOUTUBE_API_KEY,
    url: process.env.SUPABASE_URL,
  };
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
  process.env.YOUTUBE_API_KEY = 'yt';
  process.env.SUPABASE_URL = 'https://supabase.test';
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/channels?')) {
      return jsonRes({
        items: [{
          id: 'UC1',
          statistics: { subscriberCount: '3', viewCount: '4', videoCount: '1' },
          snippet: {},
          contentDetails: { relatedPlaylists: { uploads: 'UU1' } },
        }],
      });
    }
    if (u.includes('/playlistItems?')) {
      return jsonRes({ items: [{ snippet: { resourceId: { videoId: 'vid00000009' }, publishedAt: '2026-11-16T23:00:00Z', title: 'Reaction' } }] });
    }
    if (u.includes('/videos?')) {
      return jsonRes({ items: [{ id: 'vid00000009', statistics: { viewCount: '1' }, snippet: { liveBroadcastContent: 'none' } }] });
    }
    if ((options.method || 'GET') === 'POST' && u.includes('/frfc_channel_view_history')) {
      return jsonRes({ code: 'PGRST205', message: "Could not find the table 'public.frfc_channel_view_history' in the schema cache" }, 404);
    }
    if ((options.method || 'GET') === 'POST' && u.includes('/frfc_job_runs')) return jsonRes([{ id: 'job-1' }]);
    if (u.includes('/frfc_streamers?select=')) {
      return jsonRes([{ id: 'creator-9', channel_url: 'https://www.youtube.com/@creator', avatar_custom: false }]);
    }
    return jsonRes({});
  };
  try {
    const res = await sync.handler({
      httpMethod: 'POST',
      body: JSON.stringify({ next_run: '2026-12-28T07:00:00.000Z' }),
    });
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).ok, 1);
    assert.equal(JSON.parse(res.body).viewHistoryMigrationRequired, true);
  } finally {
    global.fetch = prevFetch;
    if (prev.key == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev.key;
    if (prev.yt == null) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = prev.yt;
    if (prev.url == null) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prev.url;
  }
});

test('the migration is unapplied SQL with a rollback, and public pages never read clicks', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261228110000_creator_page_history.sql'), 'utf8');
  const rollback = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261228110000_creator_page_history.rollback.sql'), 'utf8');
  assert.match(sql, /create table if not exists public\.frfc_channel_view_history/);
  assert.match(sql, /revoke truncate on table public\.frfc_channel_view_history from anon, authenticated/);
  assert.match(sql, /add column if not exists title text/);
  assert.match(sql, /Not applied by the app or by CI/);
  assert.match(rollback, /drop table if exists public\.frfc_channel_view_history/);
  assert.match(rollback, /drop column if exists title/);
  const og = fs.readFileSync(path.join(__dirname, '..', 'netlify/functions/creator-og.js'), 'utf8');
  assert.doesNotMatch(og, /frfc_link_clicks|frfc_owner_referral/);
  const app = fs.readFileSync(path.join(__dirname, '..', 'js/app.js'), 'utf8');
  assert.match(app, /shouldRequestReferralClicks/);
  assert.match(app, /subscriberSparkline/);
  const index = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(index.indexOf('/js/lib/creator-page.js') > 0);
  assert.ok(index.indexOf('/js/lib/creator-page.js') < index.indexOf('/js/app.js'));
  const src = fs.readFileSync(path.join(__dirname, '..', 'js/lib/creator-page.js'), 'utf8');
  assert.match(src, /^\(function \(\) \{/m);
});

function jsonRes(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => text,
  };
}

test('the served page reads every upload, and admins can save view history', () => {
  const fs = require('fs');
  const path = require('path');
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const og = read('netlify/functions/creator-og.js');
  assert.ok(!/limit=(200|1000)/.test(og));
  assert.match(og, /readAllRows\(\s*`\$\{supabaseUrl\}\/rest\/v1\/frfc_videos/);
  assert.match(read('supabase/migrations/20261228110000_creator_page_history.sql'),
    /grant insert on table public\.frfc_channel_view_history to authenticated;/);
});
