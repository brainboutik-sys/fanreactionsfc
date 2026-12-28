/* ═══════════════════════════════════════════════════════════════════════════
   FanReactionsFC — creator profile extras
   Loaded before app.js. creator-og.js requires this file.

   Public blocks for every creator page:
     * subscriber graph and 30-day change from frfc_subscriber_history
     * club rank / views per video / week-on-week (js/lib/peer-rank.js)
     * most viewed, liked, and commented among tracked recent uploads
     * battle wins, losses, and win rate when a record exists
     * 28-day channel views once frfc_channel_view_history has rows
     * matchday share of stored recent uploads

   Click totals stay on the owner RPC. This file never reads click rows.
   Paid Verified or Featured flags are not inputs to club rank.
   ═══════════════════════════════════════════════════════════════════════════ */

(function () {
const DAY_MS = 24 * 60 * 60 * 1000;
const SUB_SHORT_DAYS = 30;
const SUB_LONG_DAYS = 90;
const VIEW_GRAPH_DAYS = 28;
const MATCHDAY_BEFORE_MS = 6 * 60 * 60 * 1000;
const MATCHDAY_AFTER_MS = 36 * 60 * 60 * 1000;
const LONGER_MIN_SPAN_DAYS = 35;
const LONGER_MIN_POINTS = 8;

function clockMs(now) {
  if (typeof now === 'number') return now;
  if (now instanceof Date) return now.getTime();
  return Date.now();
}

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatCount(n) {
  n = Math.round(Number(n) || 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1e9) return sign + (abs / 1e9).toFixed(1) + 'B';
  if (abs >= 1e6) return sign + (abs / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return sign + (abs / 1e3).toFixed(1) + 'K';
  return sign + String(abs);
}

function formatSignedCount(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value);
  if (rounded > 0) return '+' + formatCount(rounded);
  if (rounded < 0) return formatCount(rounded);
  return '0';
}

function defaultEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function videoIdOk(id) {
  return /^[A-Za-z0-9_-]{11}$/.test(String(id || ''));
}

function parseHistory(rows, valueKey) {
  const points = [];
  const list = Array.isArray(rows) ? rows : [];
  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    const t = Date.parse(row && (row.recorded_at || row.recordedAt));
    const value = finiteNumber(row && (row[valueKey] != null ? row[valueKey] : row.subscriber_count));
    if (!Number.isFinite(t) || value == null) continue;
    points.push({ t: t, value: value, at: row.recorded_at || row.recordedAt });
  }
  points.sort((a, b) => a.t - b.t || a.value - b.value);
  return points;
}

function filterSince(points, now, days) {
  const clock = clockMs(now);
  const cutoff = clock - days * DAY_MS;
  return (points || []).filter((p) => p.t >= cutoff && p.t <= clock + 60 * 1000);
}

function seriesChange(points) {
  if (!points || points.length < 2) return null;
  return points[points.length - 1].value - points[0].value;
}

function spanDays(points) {
  if (!points || points.length < 2) return 0;
  return (points[points.length - 1].t - points[0].t) / DAY_MS;
}

function longerSubscriberRangeUsable(rows, now) {
  const all = parseHistory(rows, 'subscriber_count');
  const long = filterSince(all, now, SUB_LONG_DAYS);
  return long.length >= LONGER_MIN_POINTS && spanDays(long) >= LONGER_MIN_SPAN_DAYS;
}

function sparklineSvg(points, width, height) {
  const series = Array.isArray(points) ? points : [];
  if (series.length < 2) return '';
  const w = width || 280;
  const h = height || 64;
  const pad = 3;
  const values = series.map((p) => p.value);
  const min = Math.min.apply(null, values);
  const max = Math.max.apply(null, values);
  const range = max - min || 1;
  const t0 = series[0].t;
  const t1 = series[series.length - 1].t;
  const tSpan = t1 - t0 || 1;
  const coords = series.map((p) => {
    const x = pad + ((p.t - t0) / tSpan) * (w - pad * 2);
    const y = h - pad - ((p.value - min) / range) * (h - pad * 2);
    return x.toFixed(1) + ',' + y.toFixed(1);
  });
  const path = 'M ' + coords.join(' L ');
  const area = path + ' L ' + (w - pad) + ',' + h + ' L ' + pad + ',' + h + ' Z';
  const up = values[values.length - 1] >= values[0];
  const stroke = up ? '#16a34a' : 'var(--red)';
  return '<svg class="sub-sparkline" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" aria-hidden="true">'
    + '<path d="' + area + '" fill="' + stroke + '" fill-opacity="0.08" stroke="none"/>'
    + '<path d="' + path + '" fill="none" stroke="' + stroke + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
    + '</svg>';
}

function subscriberChangeLabel(change) {
  if (change == null) return '';
  return formatSignedCount(change) + ' in 30 days';
}

function subscriberGraphHtml(rows, options) {
  const opts = options || {};
  const esc = typeof opts.esc === 'function' ? opts.esc : defaultEsc;
  const now = clockMs(opts.now);
  const rangeDays = opts.rangeDays === SUB_LONG_DAYS ? SUB_LONG_DAYS : SUB_SHORT_DAYS;
  const all = parseHistory(rows, 'subscriber_count');
  const windowed = filterSince(all, now, rangeDays);
  const change30 = seriesChange(filterSince(all, now, SUB_SHORT_DAYS));
  const longer = longerSubscriberRangeUsable(rows, now);
  if (windowed.length < 2) {
    return '<section class="cp-section-card" id="creator-sub-graph" aria-label="Subscriber history">'
      + '<div class="cp-section-head"><span class="cp-section-label">Subscribers</span></div>'
      + '<p class="cp-graph-empty">Not enough subscriber history to draw a graph yet.</p>'
      + '</section>';
  }
  const change = seriesChange(windowed);
  const rangeLabel = rangeDays === SUB_LONG_DAYS ? 'last ' + SUB_LONG_DAYS + ' days' : 'last 30 days';
  const toggle = longer
    ? '<div class="cp-graph-ranges">'
      + '<button type="button" class="cp-graph-range' + (rangeDays === 30 ? ' active' : '') + '" data-sub-range="30">30 days</button>'
      + '<button type="button" class="cp-graph-range' + (rangeDays === SUB_LONG_DAYS ? ' active' : '') + '" data-sub-range="90">90 days</button>'
      + '</div>'
    : '';
  return '<section class="cp-section-card" id="creator-sub-graph" aria-label="Subscriber history">'
    + '<div class="cp-section-head"><span class="cp-section-label">Subscribers · ' + esc(rangeLabel) + '</span>'
    + toggle + '</div>'
    + '<div class="cp-graph-body">'
    + '<div class="cp-graph-change' + (change >= 0 ? ' up' : ' down') + '">' + esc(formatSignedCount(change)) + '</div>'
    + sparklineSvg(windowed, 320, 72)
    + '<p class="cp-graph-note">YouTube rounds public subscriber counts, so the line can stay flat for days.'
    + (change30 != null && rangeDays !== 30 ? ' Last 30 days: ' + esc(formatSignedCount(change30)) + '.' : '')
    + '</p></div></section>';
}

function channelViewsGraphHtml(rows, options) {
  const opts = options || {};
  const esc = typeof opts.esc === 'function' ? opts.esc : defaultEsc;
  if (opts.missing === true) return '';
  const points = filterSince(parseHistory(rows, 'view_count'), opts.now, VIEW_GRAPH_DAYS);
  if (points.length < 2) return '';
  const change = seriesChange(points);
  return '<section class="cp-section-card" id="creator-views-graph" aria-label="Channel views">'
    + '<div class="cp-section-head"><span class="cp-section-label">Channel views · last 28 days</span></div>'
    + '<div class="cp-graph-body">'
    + '<div class="cp-graph-change' + (change >= 0 ? ' up' : ' down') + '">' + esc(formatSignedCount(change)) + '</div>'
    + sparklineSvg(points, 320, 72)
    + '<p class="cp-graph-note">Channel total views recorded on each YouTube sync. History starts when recording began and is not backfilled.</p>'
    + '</div></section>';
}

function latestSnapshots(metrics) {
  const latest = new Map();
  const list = Array.isArray(metrics) ? metrics : [];
  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    const videoId = row && row.video_id ? String(row.video_id) : '';
    if (!videoIdOk(videoId)) continue;
    const t = Date.parse(row.recorded_at);
    if (!Number.isFinite(t)) continue;
    const views = finiteNumber(row.views) || 0;
    const likes = finiteNumber(row.likes);
    const comments = finiteNumber(row.comments);
    const prev = latest.get(videoId);
    if (!prev || t > prev.t || (t === prev.t && views > prev.views)) {
      latest.set(videoId, { videoId: videoId, t: t, views: views, likes: likes, comments: comments });
    }
  }
  return latest;
}

function titleForVideo(videoId, titles) {
  if (!titles) return '';
  if (typeof titles.get === 'function') return String(titles.get(videoId) || '').trim();
  return String(titles[videoId] || '').trim();
}

function pickBest(snapshots, key) {
  let best = null;
  snapshots.forEach((snap) => {
    const value = snap[key];
    if (value == null) return;
    if (!best || value > best[key] || (value === best[key] && snap.views > best.views)) best = snap;
  });
  return best;
}

function trackedHighlights(metrics, titles) {
  const latest = latestSnapshots(metrics);
  const snaps = Array.from(latest.values());
  if (!snaps.length) return null;
  function pack(snap, key, label) {
    if (!snap) return null;
    const stored = titleForVideo(snap.videoId, titles);
    return {
      videoId: snap.videoId,
      title: stored || 'Recent upload',
      value: snap[key],
      label: label,
    };
  }
  return {
    trackedCount: snaps.length,
    mostViewed: pack(pickBest(snaps, 'views'), 'views', 'Most viewed'),
    mostLiked: pack(pickBest(snaps, 'likes'), 'likes', 'Most liked'),
    mostCommented: pack(pickBest(snaps, 'comments'), 'comments', 'Most commented'),
  };
}

function trackedHighlightsHtml(model, esc) {
  const e = typeof esc === 'function' ? esc : defaultEsc;
  if (!model || !model.trackedCount) return '';
  const items = [model.mostViewed, model.mostLiked, model.mostCommented].filter(Boolean);
  if (!items.length) return '';
  return '<section class="cp-section-card" id="creator-tracked-videos" aria-label="Tracked recent uploads">'
    + '<div class="cp-section-head"><span class="cp-section-label">Tracked recent uploads</span>'
    + '<span class="cp-section-meta">' + e(String(model.trackedCount)) + ' videos with stored stats</span></div>'
    + '<ul class="cp-highlight-list">'
    + items.map((item) => {
      const unit = item.label === 'Most viewed' ? ' views' : item.label === 'Most liked' ? ' likes' : ' comments';
      const url = 'https://www.youtube.com/watch?v=' + e(item.videoId);
      // The thumbnail repeats the title link, so it stays out of the tab order.
      return '<li><span class="cp-highlight-kicker">' + e(item.label) + '</span>'
        + '<a class="cp-highlight-thumb" href="' + url + '" rel="noopener" tabindex="-1" aria-hidden="true">'
        + '<img src="https://i.ytimg.com/vi/' + e(item.videoId) + '/mqdefault.jpg" alt="" width="128" height="72" loading="lazy"></a>'
        + '<span class="cp-highlight-text"><a href="' + url + '" rel="noopener">' + e(item.title) + '</a>'
        + ' · ' + e(formatCount(item.value) + unit) + '</span></li>';
    }).join('')
    + '</ul>'
    + '<p class="cp-graph-note">Among recent uploads FanReactionsFC has stored stats for, not the channel\'s full catalogue and not all-time records.</p>'
    + '</section>';
}

function battleRecord(wins, losses) {
  const w = Math.max(0, Math.round(Number(wins) || 0));
  const l = Math.max(0, Math.round(Number(losses) || 0));
  const total = w + l;
  if (total <= 0) return null;
  return { wins: w, losses: l, total: total, winRate: w / total };
}

function battleIcon(kind, paths) {
  return '<svg class="cp-battle-icon cp-battle-icon--' + kind + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
}

// The ring fills to the win rate. pathLength makes the dash a percentage.
function winRateRing(pct) {
  return battleIcon('rate', '<circle cx="12" cy="12" r="9" stroke-opacity=".18" stroke-width="3.5"/>'
    + (pct > 0 ? '<circle cx="12" cy="12" r="9" stroke-width="3.5" pathLength="100" stroke-dasharray="' + pct + ' 100" transform="rotate(-90 12 12)"/>' : ''));
}

function battleRecordHtml(record, esc) {
  const e = typeof esc === 'function' ? esc : defaultEsc;
  if (!record) return '';
  const pct = Math.round(record.winRate * 100);
  const trophy = battleIcon('wins', '<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H4.5v1.5A3.5 3.5 0 0 0 8 11M16 6h3.5v1.5A3.5 3.5 0 0 1 16 11M12 13v4M8.5 20h7M10 17h4v3h-4z"/>');
  const cross = battleIcon('losses', '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>');
  function tile(icon, label, value) {
    return '<div class="cp-battle-tile">' + icon + '<div class="cp-stat-label">' + label + '</div><div class="cp-stat-num">' + e(value) + '</div></div>';
  }
  return '<section class="cp-section-card" id="creator-battle-record" aria-label="Battle record">'
    + '<div class="cp-section-head"><span class="cp-section-label"><img class="cp-battle-badge" src="/img/icons/creator-battle.png" alt="" width="28" height="28">Creator Battle record</span></div>'
    + '<div class="cp-battle-grid">'
    + tile(trophy, 'Wins', formatCount(record.wins))
    + tile(cross, 'Losses', formatCount(record.losses))
    + tile(winRateRing(pct), 'Win rate', pct + '%')
    + '</div>'
    + '<p class="cp-graph-note">' + e(String(record.total)) + ' recorded battles on FanReactionsFC.</p>'
    + '</section>';
}

function clubKey(team) {
  try {
    const peer = require('./peer-rank.js');
    return peer.canonicalClubSlug(team);
  } catch (e) {
    if (typeof canonicalClubSlug === 'function') return canonicalClubSlug(team);
    return String(team || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  }
}

function fixtureInvolvesClub(fixture, clubSlug) {
  if (!fixture || !clubSlug) return false;
  return clubKey(fixture.home_team) === clubSlug || clubKey(fixture.away_team) === clubSlug;
}

function uploadAroundFixture(publishedAt, fixtures, clubSlug) {
  const t = Date.parse(publishedAt);
  if (!Number.isFinite(t)) return false;
  const list = Array.isArray(fixtures) ? fixtures : [];
  for (let i = 0; i < list.length; i++) {
    const fixture = list[i];
    if (!fixtureInvolvesClub(fixture, clubSlug)) continue;
    const kick = Date.parse(fixture.kickoff_at);
    if (!Number.isFinite(kick)) continue;
    if (t >= kick - MATCHDAY_BEFORE_MS && t <= kick + MATCHDAY_AFTER_MS) return true;
  }
  return false;
}

function matchdayShare(videos, fixtures, team) {
  const clubSlug = clubKey(team);
  if (!clubSlug || clubSlug === 'multi-club') return null;
  const uploads = [];
  const seen = new Set();
  const list = Array.isArray(videos) ? videos : [];
  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    const id = row && row.video_id ? String(row.video_id) : '';
    if (!id || seen.has(id) || !row.published_at) continue;
    seen.add(id);
    uploads.push(row);
  }
  if (!uploads.length) return null;
  const clubFixtures = (Array.isArray(fixtures) ? fixtures : []).filter((f) => fixtureInvolvesClub(f, clubSlug));
  if (!clubFixtures.length) return null;
  let around = 0;
  for (let i = 0; i < uploads.length; i++) {
    if (uploadAroundFixture(uploads[i].published_at, clubFixtures, clubSlug)) around += 1;
  }
  return {
    around: around,
    stored: uploads.length,
    fixtures: clubFixtures.length,
    clubSlug: clubSlug,
  };
}

function matchdayShareHtml(model, esc) {
  const e = typeof esc === 'function' ? esc : defaultEsc;
  if (!model) return '';
  return '<section class="cp-section-card" id="creator-matchday-share" aria-label="Matchday uploads">'
    + '<div class="cp-section-head"><span class="cp-section-label">Matchday uploads</span></div>'
    + '<p class="cp-matchday-copy"><strong>' + e(String(model.around)) + '</strong> of <strong>'
    + e(String(model.stored)) + '</strong> stored recent uploads were published around this club\'s fixtures.</p>'
    + '<p class="cp-graph-note">Recent stored uploads only, from 6 hours before kickoff to 36 hours after. Not the full channel catalogue.</p>'
    + '</section>';
}

function storedDescription(creator) {
  return String((creator && (creator.description || creator.bio)) || '').replace(/\s+/g, ' ').trim();
}

function claimPromptHtml(creator, options) {
  const opts = options || {};
  const esc = typeof opts.esc === 'function' ? opts.esc : defaultEsc;
  if (!creator || creator.claimedBy || creator.claimed_by) return '';
  const name = esc(creator.name || 'this channel');
  const id = esc(creator.id || '');
  const button = opts.interactive
    ? '<button type="button" class="btn btn-primary btn-sm" data-claim-id="' + id + '">Claim this channel</button>'
    : '';
  return '<section class="cp-section-card cp-claim-card" id="creator-claim-prompt" aria-label="Claim this channel">'
    + '<div class="cp-section-head"><span class="cp-section-label">Is this your channel?</span></div>'
    + '<p class="cp-claim-copy">Claim <strong>' + name + '</strong> to add a short description, manage social links, and see how many people FanReactionsFC sent to your YouTube channel. Click counts stay private to the claimed owner.</p>'
    + button
    + '</section>';
}

function titleMapFromSources(creator, videoRows) {
  const map = {};
  if (creator) {
    if (videoIdOk(creator.latest_video_id) && creator.latest_video_title) {
      map[creator.latest_video_id] = creator.latest_video_title;
    }
    if (videoIdOk(creator.upcoming_video_id) && creator.upcoming_video_title) {
      map[creator.upcoming_video_id] = creator.upcoming_video_title;
    }
    if (videoIdOk(creator.latestVideoId) && creator.latestVideoTitle) {
      map[creator.latestVideoId] = creator.latestVideoTitle;
    }
    if (videoIdOk(creator.upcomingVideoId) && creator.upcomingVideoTitle) {
      map[creator.upcomingVideoId] = creator.upcomingVideoTitle;
    }
  }
  const rows = Array.isArray(videoRows) ? videoRows : [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row && videoIdOk(row.video_id) && row.title) map[row.video_id] = row.title;
  }
  return map;
}


const api = {
  DAY_MS,
  SUB_SHORT_DAYS,
  SUB_LONG_DAYS,
  VIEW_GRAPH_DAYS,
  MATCHDAY_BEFORE_MS,
  MATCHDAY_AFTER_MS,
  parseHistory,
  filterSince,
  seriesChange,
  longerSubscriberRangeUsable,
  sparklineSvg,
  subscriberChangeLabel,
  subscriberGraphHtml,
  channelViewsGraphHtml,
  latestSnapshots,
  trackedHighlights,
  trackedHighlightsHtml,
  battleRecord,
  battleRecordHtml,
  matchdayShare,
  matchdayShareHtml,
  storedDescription,
  claimPromptHtml,
  titleMapFromSources,
  formatCount,
  formatSignedCount,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
}
if (typeof window !== 'undefined') {
  Object.keys(api).forEach((key) => { window[key] = api[key]; });
}
})();
