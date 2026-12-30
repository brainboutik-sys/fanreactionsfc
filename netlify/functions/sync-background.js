// Netlify scheduled background function — refreshes full creator metadata
// twice a day (07:00 and 15:00 UTC).
//
// Schedule: `0 7,15 * * *` UTC. It has to be declared in netlify.toml.
// This file still exports `config.schedule` (the same constant), but
// Netlify's bundler only honours that export on the modern default-export
// function shape. A legacy `exports.handler` drops it, so this job never
// registered and the sync only ran when something requested the URL
// (no runs 6–16 Nov 2026). Same registration fix as rank-snapshot-background.
// The `-background` suffix stays: walking every creator can outlive the 30s
// scheduled-function limit. A background function scheduled from netlify.toml
// still runs on the cron and gets the 15-minute limit.
//
// Monday 07:00 UTC writes frfc_subscriber_history an hour before
// weekly-ranking-scheduled (Monday 08:00 UTC) reads it.
//
// A public GET must not start a sync. Once the cron is registered, Netlify
// does not accept web requests to a scheduled function (403). This handler
// also refuses anything that is not the scheduler's POST body
// `{"next_run":"<iso-8601>"}`, which is the payload Clockwork sends. A URL
// probe therefore cannot call YouTube or insert frfc_job_runs. The scheduled
// run still opens that row.
//
// Required env vars:
//   YOUTUBE_API_KEY             — YouTube Data API key
//   SUPABASE_URL                — optional, falls back to hardcoded
//   SUPABASE_SERVICE_ROLE_KEY   — Supabase secret key so writes bypass RLS
//
// Two quota numbers, on purpose:
// quota_used adds 9 per creator that reaches a channel lookup (channels 5,
// playlistItems 3, videos 1) and is what frfc_job_runs.quota_used stores.
// The weight stays put so the trend line matches older runs. It is not
// YouTube units: channels.list, playlistItems.list and videos.list cost 1
// unit per HTTP call, and those calls are batched (up to 50 ids).
// quota_units_official counts each YouTube Data API HTTP request once.
// That is the figure on the YouTube quota dashboard, and the figure
// reporting should show.
//
// NOTE: is_live / live_video_id are deliberately NOT touched here — the
// live-check function (every 5 min) owns those fields.

const SCHEDULE = '0 7,15 * * *';
const JOB_TYPE = 'sync-background';
const DEFAULT_SUPABASE_URL = 'https://dsxijgrpxsfywxuffbmt.supabase.co';
const YT_BATCH_SIZE = 50;

exports.SCHEDULE = SCHEDULE;
exports.JOB_TYPE = JOB_TYPE;
exports.config = { schedule: SCHEDULE };

// Netlify's scheduler POSTs {"next_run":"<iso>"}. A browser GET, or any
// other request that reaches this background URL, is not that invocation.
function scheduledNextRun(event) {
  if (!event || typeof event !== 'object') return null;
  if (String(event.httpMethod || '').toUpperCase() !== 'POST') return null;
  let raw = event.body;
  if (raw == null || raw === '') return null;
  if (event.isBase64Encoded && typeof raw === 'string') {
    try {
      raw = Buffer.from(raw, 'base64').toString('utf8');
    } catch (e) {
      return null;
    }
  }
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const nextRun = parsed && parsed.next_run;
    if (typeof nextRun !== 'string' || !Number.isFinite(Date.parse(nextRun))) return null;
    return nextRun;
  } catch (e) {
    return null;
  }
}

exports.scheduledNextRun = scheduledNextRun;

// Same @handle pattern the sync has always used. A /channel/UC… URL has none.
function handleFromChannelUrl(channelUrl) {
  const match = String(channelUrl || '').match(/@([A-Za-z0-9_.-]+)/);
  return match ? match[1] : null;
}

function storedChannelId(creator) {
  if (!creator || creator.youtube_channel_id == null) return null;
  const trimmed = String(creator.youtube_channel_id).trim();
  return trimmed || null;
}

function chunkList(list, size) {
  const items = Array.isArray(list) ? list : [];
  const batchSize = size > 0 ? size : YT_BATCH_SIZE;
  const out = [];
  for (let i = 0; i < items.length; i += batchSize) out.push(items.slice(i, i + batchSize));
  return out;
}

// Next channels.list, or a terminal reason. `seen` is the previous step's
// seen object. Stored youtube_channel_id is tried first. forHandle is only
// planned when there is no stored id, or after a stored id was not returned.
// The existing id fallback still runs after a handle miss. An empty result
// is what makes the caller ask for the next step; this function does not
// look at items.
function channelLookupStep(creator, seen) {
  const handle = handleFromChannelUrl(creator && creator.channel_url);
  const channelId = storedChannelId(creator);
  const state = seen || { handleTried: false, idTried: false, idFallbackTried: false };
  if (channelId && !state.idTried) {
    return {
      call: { id: channelId },
      seen: { handleTried: !!state.handleTried, idTried: true, idFallbackTried: !!state.idFallbackTried },
    };
  }
  if (handle && !state.handleTried) {
    return {
      call: { forHandle: handle },
      seen: { handleTried: true, idTried: !!state.idTried, idFallbackTried: !!state.idFallbackTried },
    };
  }
  if (channelId && state.handleTried && !state.idFallbackTried) {
    return {
      call: { id: channelId },
      seen: { handleTried: true, idTried: true, idFallbackTried: true },
    };
  }
  if (!handle && !channelId) return { reason: 'no_handle_no_id', seen: state };
  return { reason: 'channel_not_found_by_handle_or_id', seen: state };
}

function failureItem(creator, reason) {
  const slug = creator && creator.slug != null ? String(creator.slug).trim() : '';
  if (slug) return { slug, reason };
  if (creator && creator.id != null && String(creator.id) !== '') {
    return { id: String(creator.id), reason };
  }
  return { slug: null, reason };
}

function exceptionReason(error) {
  const message = String((error && error.message) || error || '').trim().slice(0, 120);
  return `exception:${message}`;
}

function applyVideoDetails(update, creatorId, vids, items, videoMetricRows) {
  const latest = vids[0];
  const latestDetail = items.find(it => it.id === latest.videoId);
  if (latestDetail) {
    update.latest_video_views = parseInt(latestDetail.statistics && latestDetail.statistics.viewCount) || 0;
  }

  const now = Date.now();
  let soonest = null;
  for (const it of items) {
    const sched = it.liveStreamingDetails && it.liveStreamingDetails.scheduledStartTime;
    const state = it.snippet && it.snippet.liveBroadcastContent;
    if (state !== 'upcoming' || !sched) continue;
    const schedMs = new Date(sched).getTime();
    if (!schedMs || schedMs < now) continue;
    if (!soonest || schedMs < soonest.ms) {
      soonest = { ms: schedMs, it: it, sched: sched };
    }
  }
  if (soonest) {
    const it = soonest.it;
    const sn = it.snippet || {};
    update.upcoming_video_id = it.id;
    update.upcoming_video_title = sn.title || '';
    update.upcoming_video_thumbnail = `https://i.ytimg.com/vi/${it.id}/mqdefault.jpg`;
    update.upcoming_video_scheduled_at = soonest.sched;
  }

  videoMetricRows.push(...items.map(it => ({
    creator_id: creatorId,
    video_id: it.id,
    views: parseInt(it.statistics && it.statistics.viewCount) || 0,
    likes: it.statistics && it.statistics.likeCount != null ? parseInt(it.statistics.likeCount) : null,
    comments: it.statistics && it.statistics.commentCount != null ? parseInt(it.statistics.commentCount) : null,
  })));
}

function uploadFrequencyFromVids(vids) {
  const dates = (vids || []).map(v => v.publishedAt).filter(Boolean);
  if (dates.length < 2) return null;
  const sorted = dates.map(d => new Date(d).getTime()).sort((a, b) => b - a);
  const gaps = [];
  for (let g = 0; g < sorted.length - 1; g++) gaps.push((sorted[g] - sorted[g + 1]) / 86400000);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  return avg < 2 ? 'Daily' :
    avg < 2.5 ? '5x/week' :
    avg < 3.5 ? '3x/week' :
    avg < 5 ? '2x/week' :
    avg < 10 ? 'Weekly' :
    avg < 20 ? 'Biweekly' :
    avg < 45 ? 'Monthly' : 'Inactive';
}

exports.handleFromChannelUrl = handleFromChannelUrl;
exports.channelLookupStep = channelLookupStep;
exports.failureItem = failureItem;
exports.exceptionReason = exceptionReason;
exports.chunkList = chunkList;
exports.YT_BATCH_SIZE = YT_BATCH_SIZE;
exports.storedChannelId = storedChannelId;

exports.handler = async (event) => {
  const nextRun = scheduledNextRun(event);
  if (!nextRun) return ok({ error: 'Forbidden' }, 403);
  console.log('sync-background next run:', nextRun);

  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ytKey = process.env.YOUTUBE_API_KEY;

  if (!sbKey) return ok({ error: 'SUPABASE_SERVICE_ROLE_KEY not set' }, 500);
  if (!ytKey) return ok({ error: 'YOUTUBE_API_KEY not set' }, 500);

  const jobRunId = await startJobRun(supabaseUrl, sbKey, JOB_TYPE);

  // 1. Fetch all creators.
  const selectRes = await fetch(
    `${supabaseUrl}/rest/v1/frfc_streamers?select=id,name,channel_url,avatar_url,avatar_custom,youtube_channel_id,slug`,
    { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` } }
  );
  if (!selectRes.ok) return ok({ error: 'supabase select failed', status: selectRes.status }, 502);
  const creators = await selectRes.json();

  let okCount = 0, failCount = 0, quota = 0, quotaUnitsOfficial = 0;
  const failedItems = [];
  const videoMetricRows = [];
  const videoPublishRows = [];
  const viewHistoryRows = [];

  function recordFail(creator, reason) {
    failCount += 1;
    failedItems.push(failureItem(creator, reason));
  }

  async function fetchChannelsByIds(ids) {
    const byId = new Map();
    const unique = [...new Set((ids || []).filter(Boolean))];
    for (const batch of chunkList(unique, YT_BATCH_SIZE)) {
      quotaUnitsOfficial += 1;
      try {
        const chData = await ytFetch(ytKey, 'channels', {
          part: 'snippet,statistics,contentDetails',
          id: batch.join(','),
          maxResults: YT_BATCH_SIZE,
        });
        for (const item of chData.items || []) {
          if (item && item.id) byId.set(item.id, item);
        }
      } catch (e) {
        // A failed id batch must not drop every creator in it. Fall back to
        // the existing one-id channels.list, then handle lookup later.
        for (const id of batch) {
          try {
            quotaUnitsOfficial += 1;
            const chData = await ytFetch(ytKey, 'channels', { part: 'snippet,statistics,contentDetails', id });
            const item = chData.items && chData.items[0];
            if (item && item.id) byId.set(item.id, item);
          } catch (inner) { /* handle fallback still runs for this creator */ }
        }
      }
    }
    return byId;
  }

  async function fetchChannelByHandleOrId(creator) {
    const handle = handleFromChannelUrl(creator && creator.channel_url);
    const channelId = storedChannelId(creator);
    let ch = null;
    if (handle) {
      quotaUnitsOfficial += 1;
      const chData = await ytFetch(ytKey, 'channels', { part: 'snippet,statistics,contentDetails', forHandle: handle });
      ch = chData.items && chData.items[0] || null;
    }
    // Existing id fallback: a handle miss still tries the stored channel id.
    if (!ch && channelId) {
      quotaUnitsOfficial += 1;
      const chData = await ytFetch(ytKey, 'channels', { part: 'snippet,statistics,contentDetails', id: channelId });
      ch = chData.items && chData.items[0] || null;
    }
    return ch;
  }

  async function fetchVideosByIds(ids) {
    const byId = new Map();
    const failedIds = new Set();
    const unique = [...new Set((ids || []).filter(Boolean))];

    async function fetchBatch(batch) {
      quotaUnitsOfficial += 1;
      const vidData = await ytFetch(ytKey, 'videos', { id: batch.join(','), part: 'snippet,statistics,liveStreamingDetails' });
      for (const item of vidData.items || []) {
        if (item && item.id) byId.set(item.id, item);
      }
    }

    for (const batch of chunkList(unique, YT_BATCH_SIZE)) {
      try {
        await fetchBatch(batch);
      } catch (e) {
        try {
          await fetchBatch(batch);
        } catch (retryError) {
          // Recover per id so one failed 50-id call cannot silently drop a
          // creator's latest_video_views, upcoming stream, or metrics.
          for (const id of batch) {
            try {
              await fetchBatch([id]);
            } catch (inner) {
              failedIds.add(id);
            }
          }
        }
      }
    }
    return { byId, failedIds };
  }

  const pending = [];
  for (const c of creators) {
    const opening = channelLookupStep(c, null);
    if (!opening.call) {
      recordFail(c, opening.reason || 'no_handle_no_id');
      continue;
    }
    quota += 5;
    pending.push(c);
  }

  const storedIds = pending.map(storedChannelId).filter(Boolean);
  let channelsById = new Map();
  try {
    channelsById = storedIds.length ? await fetchChannelsByIds(storedIds) : new Map();
  } catch (e) {
    channelsById = new Map();
  }

  const resolved = [];
  for (const c of pending) {
    try {
      const channelId = storedChannelId(c);
      let ch = channelId ? channelsById.get(channelId) || null : null;
      // forHandle only when there is no stored id, or the stored id was not
      // returned. A percent-encoded handle is not looked up when the id hit.
      if (!ch) ch = await fetchChannelByHandleOrId(c);
      if (!ch) {
        recordFail(c, 'channel_not_found_by_handle_or_id');
        continue;
      }
      resolved.push({ creator: c, channel: ch });
    } catch (e) {
      recordFail(c, exceptionReason(e));
    }
  }

  const works = [];
  for (const row of resolved) {
    const c = row.creator;
    const ch = row.channel;
    try {
      const stats = ch.statistics || {};
      const snippet = ch.snippet || {};
      const uploadsPlaylist = ch.contentDetails && ch.contentDetails.relatedPlaylists && ch.contentDetails.relatedPlaylists.uploads;

      // Channel fields only. Do not add is_verified or verified_until here —
      // this PATCH would clear the paid Verified tier on every sync.
      const update = {
        youtube_channel_id: ch.id,
        subscriber_count: parseInt(stats.subscriberCount) || 0,
        total_view_count: parseInt(stats.viewCount) || 0,
        video_count: parseInt(stats.videoCount) || 0,
        channel_created_at: snippet.publishedAt || null,
        // A claimed creator's uploaded avatar (avatar_custom=true, set via
        // manage-channel.js) is never overwritten by the YouTube sync.
        avatar_url: c.avatar_custom ? c.avatar_url :
          (snippet.thumbnails && (snippet.thumbnails.high && snippet.thumbnails.high.url || snippet.thumbnails.medium && snippet.thumbnails.medium.url)) ||
          c.avatar_url,
        channel_country: snippet.country || c.channel_country || null,
        last_youtube_sync: new Date().toISOString(),
      };

      // Default: no upcoming stream found. We NULL these out every sync so
      // stale data doesn't linger once a scheduled stream has started or
      // been cancelled.
      update.upcoming_video_id = null;
      update.upcoming_video_title = null;
      update.upcoming_video_thumbnail = null;
      update.upcoming_video_scheduled_at = null;

      let vids = [];
      if (uploadsPlaylist) {
        try {
          quota += 3;
          quotaUnitsOfficial += 1;
          const plData = await ytFetch(ytKey, 'playlistItems', {
            playlistId: uploadsPlaylist,
            part: 'snippet',
            maxResults: 5,
          });
          vids = (plData.items || [])
            .map(item => ({
              videoId: item.snippet && item.snippet.resourceId && item.snippet.resourceId.videoId,
              publishedAt: item.snippet && item.snippet.publishedAt,
              title: (item.snippet && item.snippet.title) || '',
            }))
            .filter(v => v.videoId);

          if (vids.length) {
            const latest = vids[0];
            update.latest_video_id = latest.videoId;
            update.latest_video_title = latest.title;
            update.latest_video_date = latest.publishedAt;
            update.latest_video_thumbnail = `https://i.ytimg.com/vi/${latest.videoId}/mqdefault.jpg`;

            // Upload time is already on these playlist items (snippet.publishedAt).
            // Kept off frfc_video_metrics, which is one stats row per sync.
            videoPublishRows.push(...publishRowsFromVids(c.id, vids));
            // Titles come from the same playlist items. No extra YouTube call.

            const frequency = uploadFrequencyFromVids(vids);
            if (frequency) update.upload_frequency = frequency;
            quota += 1;
          }
        } catch (e) { /* playlist fetch failed, proceed with channel-only data */ }
      }

      works.push({ creator: c, update, vids });
    } catch (e) {
      recordFail(c, exceptionReason(e));
    }
  }

  const videoIds = [];
  for (const work of works) {
    for (const v of work.vids) videoIds.push(v.videoId);
  }
  const videoFetch = videoIds.length ? await fetchVideosByIds(videoIds) : { byId: new Map(), failedIds: new Set() };

  for (const work of works) {
    const c = work.creator;
    const update = work.update;
    const vids = work.vids;
    let videoStatsFailed = false;
    try {
      if (vids.length) {
        const missing = vids.filter(v => videoFetch.failedIds.has(v.videoId));
        if (missing.length) {
          // Last chance for this creator alone, so a failed batch is not a
          // silent stats drop.
          try {
            quotaUnitsOfficial += 1;
            const ids = vids.map(v => v.videoId).join(',');
            const vidData = await ytFetch(ytKey, 'videos', { id: ids, part: 'snippet,statistics,liveStreamingDetails' });
            const items = vidData.items || [];
            applyVideoDetails(update, c.id, vids, items, videoMetricRows);
          } catch (e) {
            videoStatsFailed = true;
          }
        } else {
          const items = vids.map(v => videoFetch.byId.get(v.videoId)).filter(Boolean);
          applyVideoDetails(update, c.id, vids, items, videoMetricRows);
        }
      }

      // Persist creator update even when video stats failed, so channel
      // fields are not lost. The failure is recorded below.
      const patchRes = await fetch(
        `${supabaseUrl}/rest/v1/frfc_streamers?id=eq.${encodeURIComponent(c.id)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: sbKey,
            Authorization: `Bearer ${sbKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify(update),
        }
      );
      if (!patchRes.ok) {
        recordFail(c, `patch_failed_${patchRes.status}`);
        continue;
      }

      if (update.subscriber_count > 0) {
        await fetch(`${supabaseUrl}/rest/v1/frfc_subscriber_history`, {
          method: 'POST',
          headers: {
            apikey: sbKey,
            Authorization: `Bearer ${sbKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({ creator_id: c.id, subscriber_count: update.subscriber_count }),
        });
      }

      if (update.total_view_count > 0) {
        viewHistoryRows.push({ creator_id: c.id, view_count: update.total_view_count });
      }

      if (videoStatsFailed) {
        recordFail(c, 'video_details_failed');
        continue;
      }

      okCount++;
    } catch (e) {
      recordFail(c, exceptionReason(e));
    }
  }

  // One batch insert for every video snapshot collected across the whole
  // run, rather than a request per creator.
  if (videoMetricRows.length) {
    try {
      await fetch(`${supabaseUrl}/rest/v1/frfc_video_metrics`, {
        method: 'POST',
        headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(videoMetricRows),
      });
    } catch (e) { /* metrics are a nice-to-have for rankings, never fail the sync over them */ }
  }

  // One upsert for every upload time collected above. A missing frfc_videos
  // table (migration not applied yet) is ignored so this deploy can land
  // first. The in-browser admin sync does not write this table: it runs as
  // the admin user, and the table has no insert policy.
  let videosRecorded = 0;
  let videosMigrationRequired = false;
  let videosError = null;
  const videoRows = dedupeVideoRows(videoPublishRows);
  if (videoRows.length) {
    try {
      const videoResult = await upsertVideoPublishTimes(supabaseUrl, sbKey, videoRows);
      videosRecorded = videoResult.recorded;
      videosMigrationRequired = !!videoResult.migration_required;
      videosError = videoResult.error || null;
    } catch (e) { /* publish times never fail the creator sync */ }
  }

  let viewHistoryRecorded = 0;
  let viewHistoryMigrationRequired = false;
  if (viewHistoryRows.length) {
    try {
      const viewResult = await insertChannelViewHistory(supabaseUrl, sbKey, viewHistoryRows);
      viewHistoryRecorded = viewResult.recorded;
      viewHistoryMigrationRequired = !!viewResult.migration_required;
    } catch (e) { /* view history never fails the creator sync */ }
  }

  const creatorOrder = new Map(creators.map((c, i) => [String(c.id), i]));
  failedItems.sort((a, b) => {
    const aKey = a.id != null ? String(a.id) : null;
    const bKey = b.id != null ? String(b.id) : null;
    const aCreator = creators.find((c) => (a.slug && String(c.slug || '').trim() === a.slug) || (aKey && String(c.id) === aKey));
    const bCreator = creators.find((c) => (b.slug && String(c.slug || '').trim() === b.slug) || (bKey && String(c.id) === bKey));
    const aIdx = aCreator ? creatorOrder.get(String(aCreator.id)) : creators.length;
    const bIdx = bCreator ? creatorOrder.get(String(bCreator.id)) : creators.length;
    return aIdx - bIdx;
  });

  await finishJobRun(supabaseUrl, sbKey, jobRunId, {
    status: failCount === 0 ? 'success' : (okCount > 0 ? 'partial' : 'failed'),
    items_processed: okCount,
    items_failed: failCount,
    quota_used: quota,
    details: {
      failed_items: failedItems,
      quota_units_official: quotaUnitsOfficial,
    },
  });

  return ok({
    total: creators.length,
    ok: okCount,
    fail: failCount,
    quota,
    quota_units_official: quotaUnitsOfficial,
    videoMetricsRecorded: videoMetricRows.length,
    videosRecorded,
    videosMigrationRequired,
    viewHistoryRecorded,
    viewHistoryMigrationRequired,
    ...(videosError ? { videosError } : {}),
  });
};

function publishRowsFromVids(creatorId, vids) {
  const rows = [];
  const seen = new Set();
  for (const v of vids || []) {
    if (!v || !v.videoId || !v.publishedAt || seen.has(v.videoId)) continue;
    const ms = Date.parse(v.publishedAt);
    if (!Number.isFinite(ms)) continue;
    seen.add(v.videoId);
    const row = {
      video_id: v.videoId,
      creator_id: creatorId,
      published_at: new Date(ms).toISOString(),
    };
    const title = String(v.title || '').replace(/\s+/g, ' ').trim();
    if (title) row.title = title;
    rows.push(row);
  }
  return rows;
}

function dedupeVideoRows(rows) {
  const byId = new Map();
  for (const row of rows) byId.set(row.video_id, row);
  return [...byId.values()];
}

function isSchemaMissing(status, body) {
  if (status !== 400 && status !== 404 && status !== 406) return false;
  return /PGRST204|PGRST205|schema cache|Could not find the|column .* does not exist|relation .* does not exist/i.test(body || '');
}

async function upsertVideoPublishTimes(supabaseUrl, sbKey, rows) {
  const stamped = rows.map(row => ({ ...row, updated_at: new Date().toISOString() }));
  const headers = {
    apikey: sbKey,
    Authorization: `Bearer ${sbKey}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=minimal',
  };
  const res = await fetch(`${supabaseUrl}/rest/v1/frfc_videos?on_conflict=video_id`, {
    method: 'POST',
    headers,
    body: JSON.stringify(stamped),
  });
  if (res.ok) return { recorded: stamped.length };
  const body = await res.text();
  if (isSchemaMissing(res.status, body) && /title/i.test(body)) {
    const withoutTitle = stamped.map(row => {
      const copy = { ...row };
      delete copy.title;
      return copy;
    });
    const retry = await fetch(`${supabaseUrl}/rest/v1/frfc_videos?on_conflict=video_id`, {
      method: 'POST',
      headers,
      body: JSON.stringify(withoutTitle),
    });
    if (retry.ok) return { recorded: withoutTitle.length };
    const retryBody = await retry.text();
    if (isSchemaMissing(retry.status, retryBody)) return { recorded: 0, migration_required: true };
    return { recorded: 0, error: retryBody.slice(0, 300) };
  }
  if (isSchemaMissing(res.status, body)) return { recorded: 0, migration_required: true };
  return { recorded: 0, error: body.slice(0, 300) };
}

async function insertChannelViewHistory(supabaseUrl, sbKey, rows) {
  const res = await fetch(`${supabaseUrl}/rest/v1/frfc_channel_view_history`, {
    method: 'POST',
    headers: {
      apikey: sbKey,
      Authorization: `Bearer ${sbKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (res.ok) return { recorded: rows.length };
  const body = await res.text();
  if (isSchemaMissing(res.status, body)) return { recorded: 0, migration_required: true };
  return { recorded: 0, error: body.slice(0, 300) };
}

exports.publishRowsFromVids = publishRowsFromVids;
exports.dedupeVideoRows = dedupeVideoRows;
exports.isSchemaMissing = isSchemaMissing;
exports.insertChannelViewHistory = insertChannelViewHistory;

// ── Job health tracking (frfc_job_runs) ─────────────────────────────────────
// Best-effort on both ends — a health-tracking failure should never take
// down the actual sync it's reporting on.
async function startJobRun(supabaseUrl, sbKey, jobType) {
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/frfc_job_runs`, {
      method: 'POST',
      headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({ job_type: jobType, status: 'running' }),
    });
    const rows = await res.json().catch(() => []);
    return rows[0] && rows[0].id;
  } catch (e) { return null; }
}

function sendJobRunPatch(supabaseUrl, sbKey, jobRunId, body) {
  return fetch(`${supabaseUrl}/rest/v1/frfc_job_runs?id=eq.${jobRunId}`, {
    method: 'PATCH',
    headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(body),
  });
}

async function finishJobRun(supabaseUrl, sbKey, jobRunId, patch) {
  if (!jobRunId) return;
  const sent = { ...patch, finished_at: new Date().toISOString() };
  try {
    const res = await sendJobRunPatch(supabaseUrl, sbKey, jobRunId, sent);
    // details is new. Until that migration is applied, PostgREST rejects
    // the column and the row would stay "running". Retry the same patch
    // without it. Any other error stays best-effort, as before.
    if (!res || res.ok || sent.details == null) return;
    const body = await res.text();
    if (!isSchemaMissing(res.status, body)) return;
    const retry = { ...sent };
    delete retry.details;
    await sendJobRunPatch(supabaseUrl, sbKey, jobRunId, retry);
  } catch (e) { /* non-critical */ }
}

async function ytFetch(key, endpoint, params) {
  params.key = key;
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?${new URLSearchParams(params)}`);
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error((e.error && e.error.message) || res.statusText);
  }
  return res.json();
}

function ok(body, statusCode = 200) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}
