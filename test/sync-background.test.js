const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sync = require('../netlify/functions/sync-background.js');

const ROOT = path.join(__dirname, '..');
const NEXT_RUN = '2026-11-17T15:00:00.000Z';

function jsonResponse(body, ok = true, status = ok ? 200 : 500) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok,
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => text,
  };
}

function scheduledEvent(body = { next_run: NEXT_RUN }, extra = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    httpMethod: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Netlify Clockwork',
      'x-nf-event': 'schedule',
    },
    body: extra.isBase64Encoded ? Buffer.from(raw, 'utf8').toString('base64') : raw,
    isBase64Encoded: Boolean(extra.isBase64Encoded),
  };
}

function withFetch(impl, fn) {
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevYt = process.env.YOUTUBE_API_KEY;
  const prevUrl = process.env.SUPABASE_URL;
  const prevFetch = global.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
  process.env.YOUTUBE_API_KEY = 'yt-test-key';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  const calls = [];
  global.fetch = async (url, options = {}) => {
    const entry = {
      url: String(url),
      method: options.method || 'GET',
      body: options.body ? JSON.parse(options.body) : null,
    };
    calls.push(entry);
    return impl(entry, calls);
  };
  return fn(calls).finally(() => {
    global.fetch = prevFetch;
    if (prevKey == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    if (prevYt == null) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = prevYt;
    if (prevUrl == null) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
  });
}

describe('sync-background schedule', { concurrency: false }, () => {
  test('07:00 and 15:00 UTC are registered in netlify.toml, and the other crons stay', () => {
    assert.equal(sync.SCHEDULE, '0 7,15 * * *');
    assert.equal(sync.config.schedule, sync.SCHEDULE);
    assert.equal(sync.JOB_TYPE, 'sync-background');
    const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
    const section = toml.split('[functions."sync-background"]')[1];
    assert.ok(section, 'sync-background schedule block missing from netlify.toml');
    const body = section.split(/\n\[/)[0];
    assert.match(body, /schedule = "0 7,15 \* \* \*"/);
    assert.match(toml, /\[functions\."rank-snapshot-background"\]\s+schedule = "0 3 \* \* 1"/);
    assert.match(toml, /\[functions\."weekly-ranking-scheduled"\]\s+schedule = "0 8 \* \* 1"/);
    const rankAt = toml.indexOf('[functions."rank-snapshot-background"]');
    const syncAt = toml.indexOf('[functions."sync-background"]');
    const weeklyAt = toml.indexOf('[functions."weekly-ranking-scheduled"]');
    assert.ok(rankAt > 0 && syncAt > rankAt && weeklyAt > syncAt);
  });

  test('the YouTube calls this job makes are unchanged', () => {
    const src = fs.readFileSync(path.join(ROOT, 'netlify/functions/sync-background.js'), 'utf8');
    assert.match(src, /ytFetch\(ytKey, 'channels'/);
    assert.match(src, /ytFetch\(ytKey, 'playlistItems'/);
    assert.match(src, /ytFetch\(ytKey, 'videos'/);
    assert.match(src, /part: 'snippet,statistics,contentDetails'/);
    assert.match(src, /part: 'snippet'/);
    assert.match(src, /part: 'snippet,statistics,liveStreamingDetails'/);
    assert.match(src, /quota \+= 5/);
    assert.match(src, /quota \+= 3/);
    assert.match(src, /quota \+= 1/);
    assert.match(src, /maxResults: YT_BATCH_SIZE/);
    assert.doesNotMatch(src, /is_verified\s*:/);
    assert.doesNotMatch(src, /verified_until\s*:/);
    assert.doesNotMatch(src, /youtube.com\/feeds\/videos.xml/);
  });

  test('a public GET returns 403 and does not call YouTube or write a job run', async () => {
    await withFetch(() => {
      throw new Error('fetch should not run');
    }, async (calls) => {
      const res = await sync.handler({
        httpMethod: 'GET',
        headers: { 'user-agent': 'curl/8.0' },
        body: null,
      });
      assert.equal(res.statusCode, 403);
      assert.deepEqual(JSON.parse(res.body), { error: 'Forbidden' });
      assert.equal(calls.length, 0);
    });
  });

  test('a GET with a scheduler body still returns 403', async () => {
    const res = await sync.handler({
      httpMethod: 'GET',
      body: JSON.stringify({ next_run: NEXT_RUN }),
    });
    assert.equal(res.statusCode, 403);
    assert.equal(sync.scheduledNextRun({ httpMethod: 'GET', body: JSON.stringify({ next_run: NEXT_RUN }) }), null);
  });

  test('a POST without the scheduler payload returns 403 and does no work', async () => {
    await withFetch(() => {
      throw new Error('fetch should not run');
    }, async (calls) => {
      const empty = await sync.handler({ httpMethod: 'POST', body: '' });
      const junk = await sync.handler({ httpMethod: 'POST', body: '{"hello":1}' });
      const badDate = await sync.handler({ httpMethod: 'POST', body: '{"next_run":"tomorrow"}' });
      const missing = await sync.handler();
      for (const res of [empty, junk, badDate, missing]) {
        assert.equal(res.statusCode, 403);
        assert.equal(JSON.parse(res.body).error, 'Forbidden');
      }
      assert.equal(calls.length, 0);
    });
  });

  test('a scheduled run with no service key does not call YouTube or open a job', async () => {
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevYt = process.env.YOUTUBE_API_KEY;
    const prevFetch = global.fetch;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.YOUTUBE_API_KEY = 'yt-test-key';
    let called = false;
    global.fetch = async () => { called = true; return jsonResponse([]); };
    try {
      const res = await sync.handler(scheduledEvent());
      assert.equal(res.statusCode, 500);
      assert.match(JSON.parse(res.body).error, /SUPABASE_SERVICE_ROLE_KEY/);
      assert.equal(called, false);
    } finally {
      global.fetch = prevFetch;
      if (prevKey == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      if (prevYt == null) delete process.env.YOUTUBE_API_KEY;
      else process.env.YOUTUBE_API_KEY = prevYt;
    }
  });

  test('the scheduler POST syncs one creator and logs the run to frfc_job_runs', async () => {
      const creators = [{
      id: 'c1',
      name: 'AFTV',
      slug: 'aftv',
      channel_url: 'https://www.youtube.com/@aftv',
      youtube_channel_id: 'UC123',
      avatar_url: 'https://example/old.jpg',
      avatar_custom: false,
    }];

    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) {
        return jsonResponse([{ id: 'job-1' }]);
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) {
        return jsonResponse([], true, 204);
      }
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse(creators);
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        return jsonResponse({
          items: [{
            id: 'UC123',
            statistics: { subscriberCount: '1000', viewCount: '5000', videoCount: '12' },
            snippet: {
              publishedAt: '2020-01-01T00:00:00Z',
              country: 'GB',
              thumbnails: { high: { url: 'https://yt.example/avatar.jpg' } },
            },
            contentDetails: { relatedPlaylists: { uploads: 'UU123' } },
          }],
        });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          items: [
            { snippet: { resourceId: { videoId: 'vid1' }, publishedAt: '2026-11-16T12:00:00Z', title: 'Reaction' } },
            { snippet: { resourceId: { videoId: 'vid2' }, publishedAt: '2026-11-10T12:00:00Z', title: 'Older' } },
          ],
        });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) {
        return jsonResponse({
          items: [
            {
              id: 'vid1',
              statistics: { viewCount: '100', likeCount: '4', commentCount: '1' },
              snippet: { liveBroadcastContent: 'none', title: 'Reaction' },
            },
            {
              id: 'vid2',
              statistics: { viewCount: '50', likeCount: '2', commentCount: '0' },
              snippet: { liveBroadcastContent: 'none', title: 'Older' },
            },
          ],
        });
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse([], true, 204);
      }
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_subscriber_history')) {
        return jsonResponse([], true, 201);
      }
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_video_metrics')) {
        return jsonResponse([], true, 201);
      }
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_videos')) {
        return jsonResponse([], true, 201);
      }
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_channel_view_history')) {
        return jsonResponse([], true, 201);
      }
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      assert.equal(res.statusCode, 200);
      const body = JSON.parse(res.body);
      assert.equal(body.total, 1);
      assert.equal(body.ok, 1);
      assert.equal(body.fail, 0);
      assert.equal(body.quota, 9);
      assert.equal(body.quota_units_official, 3);
      assert.equal(body.videoMetricsRecorded, 2);

      const select = calls.find((c) => c.method === 'GET' && c.url.includes('/frfc_streamers'));
      assert.match(select.url, /youtube_channel_id/);
      assert.match(select.url, /slug/);

      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 1);
      const channels = channelCalls[0];
      const playlist = calls.find((c) => c.url.includes('/youtube/v3/playlistItems'));
      const videos = calls.find((c) => c.url.includes('/youtube/v3/videos'));
      assert.ok(channels && playlist && videos);
      assert.equal(new URL(channels.url).searchParams.get('id'), 'UC123');
      assert.equal(new URL(channels.url).searchParams.get('forHandle'), null);
      assert.equal(new URL(channels.url).searchParams.get('maxResults'), '50');
      assert.equal(new URL(channels.url).searchParams.get('part'), 'snippet,statistics,contentDetails');
      assert.equal(new URL(channels.url).searchParams.get('key'), 'yt-test-key');
      assert.equal(new URL(playlist.url).searchParams.get('playlistId'), 'UU123');
      assert.equal(new URL(playlist.url).searchParams.get('part'), 'snippet');
      assert.equal(new URL(playlist.url).searchParams.get('maxResults'), '5');
      assert.equal(new URL(videos.url).searchParams.get('id'), 'vid1,vid2');
      assert.equal(new URL(videos.url).searchParams.get('part'), 'snippet,statistics,liveStreamingDetails');

      const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_streamers?'));
      assert.equal(patch.body.youtube_channel_id, 'UC123');
      assert.equal(patch.body.subscriber_count, 1000);
      assert.equal(patch.body.latest_video_id, 'vid1');
      assert.equal(patch.body.latest_video_views, 100);
      assert.equal(patch.body.upcoming_video_id, null);
      assert.equal(Object.hasOwn(patch.body, 'is_verified'), false);
      assert.equal(Object.hasOwn(patch.body, 'verified_until'), false);
      assert.equal(Object.hasOwn(patch.body, 'is_live'), false);

      const history = calls.find((c) => c.method === 'POST' && c.url.includes('/frfc_subscriber_history'));
      assert.deepEqual(history.body, { creator_id: 'c1', subscriber_count: 1000 });
      const metrics = calls.find((c) => c.method === 'POST' && c.url.includes('/frfc_video_metrics'));
      assert.equal(metrics.body.length, 2);
      assert.equal(metrics.body[0].video_id, 'vid1');
      assert.equal(metrics.body[0].views, 100);

      const start = calls.find((c) => c.method === 'POST' && c.url.includes('/frfc_job_runs'));
      assert.deepEqual(start.body, { job_type: 'sync-background', status: 'running' });
      const finish = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.equal(finish.url.includes('id=eq.job-1'), true);
      assert.equal(finish.body.status, 'success');
      assert.equal(finish.body.items_processed, 1);
      assert.equal(finish.body.items_failed, 0);
      assert.equal(finish.body.quota_used, 9);
      assert.equal(typeof finish.body.finished_at, 'string');
      assert.deepEqual(finish.body.details, {
        failed_items: [],
        quota_units_official: 3,
      });
      assert.equal(Object.hasOwn(patch.body, 'channel_url'), false);
      assert.equal(Object.hasOwn(patch.body, 'is_live'), false);
    });
  });

  test('a base64 scheduler body is accepted and a handle-less creator is still logged', async () => {
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) {
        return jsonResponse([{ id: 'job-2' }]);
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) {
        return jsonResponse([], true, 204);
      }
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse([{
          id: 'c2',
          name: 'No handle',
          channel_url: 'https://www.youtube.com/channel/UC999',
          avatar_url: null,
          avatar_custom: false,
        }]);
      }
      return jsonResponse({ error: 'unexpected ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent({ next_run: NEXT_RUN }, { isBase64Encoded: true }));
      assert.equal(res.statusCode, 200);
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 0);
      assert.equal(body.fail, 1);
      assert.equal(body.quota, 0);
      assert.equal(calls.some((c) => c.url.includes('googleapis.com')), false);
      const finish = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.equal(finish.body.status, 'failed');
      assert.equal(finish.body.items_processed, 0);
      assert.equal(finish.body.items_failed, 1);
      assert.equal(finish.body.quota_used, 0);
      assert.equal(typeof finish.body.finished_at, 'string');
      assert.equal(body.quota_units_official, 0);
      assert.deepEqual(finish.body.details, {
        failed_items: [{ id: 'c2', reason: 'no_handle_no_id' }],
        quota_units_official: 0,
      });
    });
  });

  test('a stored id that is not returned falls back to forHandle, then the id fallback', async () => {
    const creators = [{
      id: 'lee',
      slug: 'leesstartv',
      name: 'Leesstar',
      channel_url: 'https://www.youtube.com/@leesstar-old',
      youtube_channel_id: 'UClee',
      avatar_url: null,
      avatar_custom: false,
    }];

    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-fb' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse(creators);
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        if (url.searchParams.get('forHandle') === 'leesstar-old') return jsonResponse(channelPayload('UClee', 'UUlee'));
        if (url.searchParams.get('id')) return jsonResponse({ items: [] });
        return jsonResponse({ items: [] });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          items: [
            { snippet: { resourceId: { videoId: 'vid1' }, publishedAt: '2026-11-16T12:00:00Z', title: 'Reaction' } },
            { snippet: { resourceId: { videoId: 'vid2' }, publishedAt: '2026-11-10T12:00:00Z', title: 'Older' } },
          ],
        });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) {
        return jsonResponse({
          items: [
            { id: 'vid1', statistics: { viewCount: '100', likeCount: '4', commentCount: '1' }, snippet: { liveBroadcastContent: 'none' } },
            { id: 'vid2', statistics: { viewCount: '50', likeCount: '2', commentCount: '0' }, snippet: { liveBroadcastContent: 'none' } },
          ],
        });
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_subscriber_history')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_video_metrics')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.includes('/frfc_videos')) return jsonResponse([], true, 201);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      assert.equal(res.statusCode, 200);
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 1);
      assert.equal(body.fail, 0);
      assert.equal(body.quota, 9);
      assert.equal(body.quota_units_official, 4);

      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 2);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id'), 'UClee');
      assert.equal(new URL(channelCalls[0].url).searchParams.get('forHandle'), null);
      assert.equal(new URL(channelCalls[1].url).searchParams.get('forHandle'), 'leesstar-old');
      assert.equal(new URL(channelCalls[1].url).searchParams.get('id'), null);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('part'), 'snippet,statistics,contentDetails');
      assert.equal(new URL(channelCalls[1].url).searchParams.get('part'), 'snippet,statistics,contentDetails');
      const ytCalls = calls.filter((c) => c.url.includes('googleapis.com/youtube/v3/'));
      assert.equal(ytCalls.length, 4);
      assert.equal(new URL(calls.find((c) => c.url.includes('/playlistItems')).url).searchParams.get('playlistId'), 'UUlee');

      const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_streamers?'));
      assert.equal(patch.body.youtube_channel_id, 'UClee');
      assert.equal(Object.hasOwn(patch.body, 'channel_url'), false);
      assert.equal(Object.hasOwn(patch.body, 'is_live'), false);
      assert.equal(Object.hasOwn(patch.body, 'live_video_id'), false);

      const finish = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.equal(finish.body.status, 'success');
      assert.equal(finish.body.quota_used, 9);
      assert.deepEqual(finish.body.details, {
        failed_items: [],
        quota_units_official: 4,
      });
    });
  });

  test('a stored id miss that also misses the handle still uses the id fallback', async () => {
    const creators = [{
      id: 'lee',
      slug: 'leesstartv',
      name: 'Leesstar',
      channel_url: 'https://www.youtube.com/@leesstar-old',
      youtube_channel_id: 'UClee',
      avatar_url: null,
      avatar_custom: false,
    }];

    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-idfb' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse(creators);
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        if (url.searchParams.get('forHandle')) return jsonResponse({ items: [] });
        const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
        if (ids.length === 1 && ids[0] === 'UClee' && !url.searchParams.get('maxResults')) {
          return jsonResponse(channelPayload('UClee', 'UUlee'));
        }
        return jsonResponse({ items: [] });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          items: [
            { snippet: { resourceId: { videoId: 'vid1' }, publishedAt: '2026-11-16T12:00:00Z', title: 'Reaction' } },
          ],
        });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) {
        return jsonResponse({
          items: [
            { id: 'vid1', statistics: { viewCount: '100', likeCount: '4', commentCount: '1' }, snippet: { liveBroadcastContent: 'none' } },
          ],
        });
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_subscriber_history')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_video_metrics')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.includes('/frfc_videos')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_channel_view_history')) return jsonResponse([], true, 201);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 1);
      assert.equal(body.fail, 0);
      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 3);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id'), 'UClee');
      assert.equal(new URL(channelCalls[0].url).searchParams.get('maxResults'), '50');
      assert.equal(new URL(channelCalls[1].url).searchParams.get('forHandle'), 'leesstar-old');
      assert.equal(new URL(channelCalls[2].url).searchParams.get('id'), 'UClee');
      assert.equal(new URL(channelCalls[2].url).searchParams.get('forHandle'), null);
    });
  });

  test('a url with no @handle is loaded by youtube_channel_id', async () => {
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-id' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse([{
          id: 'latvian',
          slug: 'latviangooner',
          name: 'Latvian',
          channel_url: 'https://www.youtube.com/channel/UCstored',
          youtube_channel_id: 'UCstored',
          avatar_url: null,
          avatar_custom: false,
        }]);
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        if (url.searchParams.get('forHandle')) return jsonResponse({ error: 'forHandle should not be called' }, false, 500);
        return jsonResponse(channelPayload('UCstored', null));
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 1);
      assert.equal(body.fail, 0);
      assert.equal(body.quota, 5);
      assert.equal(body.quota_units_official, 1);
      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 1);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id'), 'UCstored');
      assert.equal(new URL(channelCalls[0].url).searchParams.get('forHandle'), null);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('part'), 'snippet,statistics,contentDetails');
      const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_streamers?'));
      assert.equal(patch.body.youtube_channel_id, 'UCstored');
      assert.equal(Object.hasOwn(patch.body, 'channel_url'), false);
    });
  });

  test('a null youtube_channel_id does not fall back, and the reason is stored', async () => {
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-null' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse([{
          id: 'dave',
          slug: 'dave-talks-barca',
          name: 'Dave',
          channel_url: 'https://www.youtube.com/@dave-old-handle',
          youtube_channel_id: null,
          avatar_url: null,
          avatar_custom: false,
        }]);
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        return jsonResponse({ items: [] });
      }
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 0);
      assert.equal(body.fail, 1);
      assert.equal(body.quota, 5);
      assert.equal(body.quota_units_official, 1);
      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 1);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('forHandle'), 'dave-old-handle');
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id'), null);
      const finish = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.deepEqual(finish.body.details.failed_items, [{
        slug: 'dave-talks-barca',
        reason: 'channel_not_found_by_handle_or_id',
      }]);
      assert.equal(finish.body.items_failed, 1);
      assert.equal(finish.body.quota_used, 5);
    });
  });

  test('each failure is stored as slug or id plus a short reason', async () => {
    const long = 'x'.repeat(180);
    const creators = [
      {
        id: 'lawrence',
        slug: 'lawrencetalksfootball',
        channel_url: 'https://www.youtube.com/@lawrenceold',
        youtube_channel_id: null,
      },
      {
        id: 'row-without-slug',
        slug: '  ',
        channel_url: 'https://www.youtube.com/channel/UCnone',
        youtube_channel_id: null,
      },
      {
        id: 'tactics-id',
        slug: 'the-tactics-board',
        channel_url: 'https://www.youtube.com/@tacticsold',
        youtube_channel_id: 'UCtactics',
      },
      {
        id: 'latvian-id',
        slug: 'latviangooner',
        channel_url: 'https://www.youtube.com/@latvianold',
        youtube_channel_id: 'UClatvian',
      },
    ];

    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-fail' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse(creators);
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        const handle = url.searchParams.get('forHandle');
        const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
        if (handle === 'lawrenceold') return jsonResponse({ items: [] });
        if (handle === 'latvianold') return jsonResponse({ error: { message: long } }, false, 403);
        if (ids.includes('UClatvian') && ids.length === 1) return jsonResponse({ error: { message: long } }, false, 403);
        if (ids.includes('UCtactics') || ids.includes('UClatvian')) {
          const items = [];
          if (ids.includes('UCtactics')) items.push(channelPayload('UCtactics', null).items[0]);
          return jsonResponse({ items });
        }
        return jsonResponse({ error: 'unexpected channel ' + entry.url }, false, 500);
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) {
        if (url.searchParams.get('id') === 'eq.tactics-id') return jsonResponse({ message: 'conflict' }, false, 409);
        return jsonResponse([], true, 204);
      }
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 0);
      assert.equal(body.fail, 4);
      assert.equal(body.quota, 15);
      assert.equal(body.quota_units_official, 3);

      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 3);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id'), 'UCtactics,UClatvian');
      assert.equal(new URL(channelCalls[1].url).searchParams.get('forHandle'), 'lawrenceold');
      assert.equal(new URL(channelCalls[2].url).searchParams.get('forHandle'), 'latvianold');

      const finish = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.equal(finish.body.status, 'failed');
      assert.equal(finish.body.items_failed, 4);
      assert.equal(finish.body.quota_used, 15);
      assert.deepEqual(finish.body.details.failed_items, [
        { slug: 'lawrencetalksfootball', reason: 'channel_not_found_by_handle_or_id' },
        { id: 'row-without-slug', reason: 'no_handle_no_id' },
        { slug: 'the-tactics-board', reason: 'patch_failed_409' },
        { slug: 'latviangooner', reason: 'exception:' + long.slice(0, 120) },
      ]);
      assert.equal(finish.body.details.failed_items[3].reason.length, 'exception:'.length + 120);
      assert.equal(finish.body.details.quota_units_official, 3);
    });
  });

  test('a missing details column retries the job-run update without it', async () => {
    let jobPatches = 0;
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-col' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) {
        jobPatches += 1;
        if (jobPatches === 1) {
          return jsonResponse({
            code: 'PGRST204',
            message: "Could not find the 'details' column of 'frfc_job_runs' in the schema cache",
          }, false, 400);
        }
        return jsonResponse([], true, 204);
      }
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse([{
          id: 'plain',
          channel_url: 'https://www.youtube.com/channel/UCplain',
          youtube_channel_id: null,
        }]);
      }
      return jsonResponse({ error: 'unexpected ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      assert.equal(res.statusCode, 200);
      const patches = calls.filter((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.equal(patches.length, 2);
      assert.deepEqual(patches[0].body.details.failed_items, [{ id: 'plain', reason: 'no_handle_no_id' }]);
      assert.equal(Object.hasOwn(patches[1].body, 'details'), false);
      assert.equal(patches[1].body.status, patches[0].body.status);
      assert.equal(patches[1].body.items_failed, 1);
      assert.equal(patches[1].body.quota_used, 0);
      assert.equal(patches[1].body.finished_at, patches[0].body.finished_at);
      assert.equal(patches[1].body.status, 'failed');
    });
  });

  test('a job-run error that is not a missing column is not retried', async () => {
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-500' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) {
        return jsonResponse({ message: 'unavailable' }, false, 500);
      }
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([]);
      return jsonResponse({ error: 'unexpected ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      assert.equal(res.statusCode, 200);
      const patches = calls.filter((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.equal(patches.length, 1);
      assert.deepEqual(patches[0].body.details, { failed_items: [], quota_units_official: 0 });
      assert.equal(patches[0].body.status, 'success');
    });
  });
});

function channelPayload(id, uploads) {
  return {
    items: [{
      id,
      statistics: { subscriberCount: uploads ? '1000' : '0', viewCount: '20', videoCount: '1' },
      snippet: {
        publishedAt: '2020-01-01T00:00:00Z',
        country: 'GB',
        thumbnails: { high: { url: 'https://yt.example/avatar.jpg' } },
      },
      contentDetails: { relatedPlaylists: uploads ? { uploads } : {} },
    }],
  };
}

test('channel lookup plans a stored id call, then a handle call, then the id fallback', () => {
  const changed = {
    slug: 'leesstartv',
    channel_url: 'https://www.youtube.com/@leesstar-old',
    youtube_channel_id: 'UClee',
  };
  const first = sync.channelLookupStep(changed, null);
  assert.deepEqual(first.call, { id: 'UClee' });
  const second = sync.channelLookupStep(changed, first.seen);
  assert.deepEqual(second.call, { forHandle: 'leesstar-old' });
  const third = sync.channelLookupStep(changed, second.seen);
  assert.deepEqual(third.call, { id: 'UClee' });
  const exhausted = sync.channelLookupStep(changed, third.seen);
  assert.equal(exhausted.call, undefined);
  assert.equal(exhausted.reason, 'channel_not_found_by_handle_or_id');

  const noId = { channel_url: 'https://www.youtube.com/@gone', youtube_channel_id: null };
  const handleOnly = sync.channelLookupStep(noId, null);
  const missed = sync.channelLookupStep(noId, handleOnly.seen);
  assert.equal(missed.call, undefined);
  assert.equal(missed.reason, 'channel_not_found_by_handle_or_id');

  const blankId = sync.channelLookupStep({
    channel_url: 'https://www.youtube.com/channel/UC1',
    youtube_channel_id: '  ',
  }, null);
  assert.equal(blankId.call, undefined);
  assert.equal(blankId.reason, 'no_handle_no_id');

  const idOnly = sync.channelLookupStep({
    channel_url: 'https://www.youtube.com/channel/UCstored',
    youtube_channel_id: 'UCstored',
  }, null);
  assert.deepEqual(idOnly.call, { id: 'UCstored' });
});

test('failure items prefer slug, and exception reasons stop at 120 characters', () => {
  assert.deepEqual(sync.failureItem({ slug: 'leesstartv', id: '1' }, 'no_handle_no_id'), {
    slug: 'leesstartv',
    reason: 'no_handle_no_id',
  });
  assert.deepEqual(sync.failureItem({ slug: '  ', id: 'abc' }, 'patch_failed_409'), {
    id: 'abc',
    reason: 'patch_failed_409',
  });
  const reason = sync.exceptionReason(new Error('m'.repeat(200)));
  assert.equal(reason, 'exception:' + 'm'.repeat(120));
  assert.equal(reason.slice('exception:'.length).length, 120);
});

test('the job-run details migration is additive and has a rollback', () => {
  const up = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261130082800_add_frfc_job_runs_details.sql'), 'utf8');
  const down = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261130082800_add_frfc_job_runs_details.rollback.sql'), 'utf8');
  assert.match(up, /add column if not exists details jsonb/i);
  assert.match(up, /drop column if exists details/i);
  assert.match(down, /drop column if exists details/i);
  assert.doesNotMatch(down, /add column/i);
  const schema = fs.readFileSync(path.join(ROOT, 'docs/schema.md'), 'utf8');
  assert.match(schema, /20261130082800_add_frfc_job_runs_details\.sql/);
  assert.match(schema, /20261130082800_add_frfc_job_runs_details\.rollback\.sql/);
});

test('chunkList splits at 50', () => {
  assert.equal(sync.YT_BATCH_SIZE, 50);
  const ids = Array.from({ length: 51 }, (_, i) => 'id' + i);
  const batches = sync.chunkList(ids, sync.YT_BATCH_SIZE);
  assert.equal(batches.length, 2);
  assert.equal(batches[0].length, 50);
  assert.equal(batches[1].length, 1);
  assert.deepEqual(sync.chunkList([], 50), []);
});

function creatorRow(i, extra = {}) {
  return {
    id: 'c' + i,
    slug: 'creator-' + i,
    name: 'Creator ' + i,
    channel_url: extra.channel_url || ('https://www.youtube.com/@creator' + i),
    youtube_channel_id: extra.youtube_channel_id === undefined ? ('UC' + i) : extra.youtube_channel_id,
    avatar_url: null,
    avatar_custom: false,
  };
}

function channelItem(id, uploads) {
  return channelPayload(id, uploads).items[0];
}

describe('sync-background youtube batching', { concurrency: false }, () => {
  test('channels.list and videos.list split at 50 ids', async () => {
    const creators = Array.from({ length: 51 }, (_, i) => creatorRow(i));
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-batch' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse(creators);
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        if (url.searchParams.get('forHandle')) return jsonResponse({ error: 'forHandle should not run when every row has a stored id' }, false, 500);
        const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
        assert.ok(ids.length <= 50, 'channel batch larger than 50');
        return jsonResponse({ items: ids.map((id) => channelItem(id, 'UU' + id)) });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/playlistItems')) {
        const playlistId = url.searchParams.get('playlistId');
        const n = playlistId.replace('UUUC', '');
        return jsonResponse({
          items: [{ snippet: { resourceId: { videoId: 'vid' + n }, publishedAt: '2026-11-16T12:00:00Z', title: 'Reaction' } }],
        });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) {
        const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
        assert.ok(ids.length <= 50, 'video batch larger than 50');
        return jsonResponse({
          items: ids.map((id) => ({
            id,
            statistics: { viewCount: '9', likeCount: '1', commentCount: '0' },
            snippet: { liveBroadcastContent: 'none' },
          })),
        });
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_subscriber_history')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_video_metrics')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.includes('/frfc_videos')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_channel_view_history')) return jsonResponse([], true, 201);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 51);
      assert.equal(body.fail, 0);
      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 2);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id').split(',').length, 50);
      assert.equal(new URL(channelCalls[1].url).searchParams.get('id').split(',').length, 1);
      assert.ok(channelCalls.every((c) => new URL(c.url).searchParams.get('forHandle') == null));
      const videoCalls = calls.filter((c) => c.url.includes('/youtube/v3/videos'));
      assert.equal(videoCalls.length, 2);
      assert.equal(new URL(videoCalls[0].url).searchParams.get('id').split(',').length, 50);
      assert.equal(new URL(videoCalls[1].url).searchParams.get('id').split(',').length, 1);
      assert.equal(body.quota_units_official, 2 + 51 + 2);
    });
  });

  test('a row with no stored id is looked up by handle', async () => {
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-handle' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse([creatorRow(1, { youtube_channel_id: null, channel_url: 'https://www.youtube.com/@handleonly' })]);
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        if (url.searchParams.get('id')) return jsonResponse({ error: 'id lookup should not run without a stored id' }, false, 500);
        if (url.searchParams.get('forHandle') === 'handleonly') return jsonResponse(channelPayload('UChandle', null));
        return jsonResponse({ items: [] });
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 1);
      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 1);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('forHandle'), 'handleonly');
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id'), null);
    });
  });

  test('a percent-encoded handle does not cause an extra lookup when a channel id is stored', async () => {
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-enc' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) {
        return jsonResponse([creatorRow(1, {
          youtube_channel_id: 'UCencoded',
          channel_url: 'https://www.youtube.com/@fc-k%C3%B6ln-forever',
        })]);
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        if (url.searchParams.get('forHandle')) return jsonResponse({ error: 'encoded handle should not be looked up' }, false, 500);
        if ((url.searchParams.get('id') || '').split(',').includes('UCencoded')) {
          return jsonResponse(channelPayload('UCencoded', null));
        }
        return jsonResponse({ items: [] });
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 1);
      assert.equal(body.quota_units_official, 1);
      const channelCalls = calls.filter((c) => c.url.includes('/youtube/v3/channels'));
      assert.equal(channelCalls.length, 1);
      assert.equal(new URL(channelCalls[0].url).searchParams.get('id'), 'UCencoded');
      assert.equal(new URL(channelCalls[0].url).searchParams.get('forHandle'), null);
    });
  });

  test('a failed video batch does not silently drop a creator stats', async () => {
    const creators = [creatorRow(1), creatorRow(2)];
    let videoCalls = 0;
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-vidfail' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse(creators);
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
        return jsonResponse({ items: ids.map((id) => channelItem(id, 'UU' + id)) });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/playlistItems')) {
        const playlistId = url.searchParams.get('playlistId');
        const n = playlistId.replace('UUUC', '');
        return jsonResponse({
          items: [{ snippet: { resourceId: { videoId: 'vid' + n }, publishedAt: '2026-11-16T12:00:00Z', title: 'Reaction ' + n } }],
        });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) {
        videoCalls += 1;
        const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
        if (ids.length > 1) return jsonResponse({ error: { message: 'batch failed' } }, false, 500);
        return jsonResponse({
          items: ids.map((id) => ({
            id,
            statistics: { viewCount: id === 'vid1' ? '111' : '222', likeCount: '1', commentCount: '0' },
            snippet: { liveBroadcastContent: 'none' },
          })),
        });
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_subscriber_history')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_video_metrics')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.includes('/frfc_videos')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_channel_view_history')) return jsonResponse([], true, 201);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 2);
      assert.equal(body.fail, 0);
      assert.ok(videoCalls >= 3, 'failed batch should retry or fall back per id');
      const patches = calls.filter((c) => c.method === 'PATCH' && c.url.includes('/frfc_streamers?'));
      assert.equal(patches.length, 2);
      const views = patches.map((p) => p.body.latest_video_views).sort((a, b) => a - b);
      assert.deepEqual(views, [111, 222]);
      const metrics = calls.find((c) => c.method === 'POST' && c.url.includes('/frfc_video_metrics'));
      assert.equal(metrics.body.length, 2);
    });
  });

  test('a video batch that still fails after fallback is recorded, not treated as success', async () => {
    await withFetch((entry) => {
      const url = new URL(entry.url);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([{ id: 'job-vidgone' }]);
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_job_runs')) return jsonResponse([], true, 204);
      if (entry.method === 'GET' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([creatorRow(1)]);
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/channels')) {
        return jsonResponse(channelPayload('UC1', 'UUUC1'));
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          items: [{ snippet: { resourceId: { videoId: 'vid1' }, publishedAt: '2026-11-16T12:00:00Z', title: 'Reaction' } }],
        });
      }
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) {
        return jsonResponse({ error: { message: 'videos unavailable' } }, false, 500);
      }
      if (entry.method === 'PATCH' && url.pathname.endsWith('/frfc_streamers')) return jsonResponse([], true, 204);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_subscriber_history')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.includes('/frfc_videos')) return jsonResponse([], true, 201);
      if (entry.method === 'POST' && url.pathname.endsWith('/frfc_channel_view_history')) return jsonResponse([], true, 201);
      return jsonResponse({ error: 'unexpected ' + entry.method + ' ' + entry.url }, false, 500);
    }, async (calls) => {
      const res = await sync.handler(scheduledEvent());
      const body = JSON.parse(res.body);
      assert.equal(body.ok, 0);
      assert.equal(body.fail, 1);
      const finish = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_job_runs'));
      assert.deepEqual(finish.body.details.failed_items, [{ slug: 'creator-1', reason: 'video_details_failed' }]);
      const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/frfc_streamers?'));
      assert.equal(patch.body.subscriber_count, 1000);
      assert.equal(Object.hasOwn(patch.body, 'latest_video_views'), false);
    });
  });
});
