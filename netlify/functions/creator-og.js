// Server-renders /creators/:slug with unique title/canonical/H1, a visible
// profile body (club link, subscriber figure, related creators), and
// ProfilePage + Person/Organization JSON-LD. Trailing slashes 301.
// Unknown slugs are HTTP 404, not the homepage shell.

const fs = require('fs');
const path = require('path');
const {
  creatorClubName,
  creatorSeoTitle,
  creatorSeoDescription,
  creatorBioText,
  creatorVideoId,
} = require('../../js/lib/creator-seo.js');
const { fetchAllRows } = require('./_shared/supabase-page.js');
const peer = require('../../js/lib/peer-rank.js');
const page = require('../../js/lib/creator-page.js');
const { applyOgImage, DEFAULT_OG_IMAGE, DEFAULT_OG_TYPE } = require('../../js/lib/og-preview.js');

const DEFAULT_SUPABASE_URL = 'https://dsxijgrpxsfywxuffbmt.supabase.co';
const SITE_URL = 'https://fanreactionsfc.com';

const CLUB_SLUG_OVERRIDES = {
  'Man United': 'manchester-united',
  'Man City': 'manchester-city',
  'Nottm Forest': 'nottingham-forest',
  'Oxford Utd': 'oxford-united',
  'Sheffield Utd': 'sheffield-united',
  'Sheffield Wed': 'sheffield-wednesday',
  'West Brom': 'west-bromwich-albion',
  'Multi-Club / Other': 'multi-club',
};
function slugify(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''); }
function clubSlug(team) { return CLUB_SLUG_OVERRIDES[team] || slugify(team); }
function clubPath(team) { return '/clubs/' + clubSlug(team); }

const MULTI_HOST = /aftv|unitedstand|that\'s football|thatsfootball|the united stand/i;

let indexHtmlCache = null;
function readIndexHtml() {
  if (indexHtmlCache) return indexHtmlCache;
  const candidates = [
    path.join(process.cwd(), 'index.html'),
    path.join(__dirname, '..', '..', 'index.html'),
    path.join(__dirname, '..', '..', '..', 'index.html'),
  ];
  for (const p of candidates) {
    try {
      indexHtmlCache = fs.readFileSync(p, 'utf8');
      return indexHtmlCache;
    } catch {}
  }
  return null;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatNum(n) {
  n = Number(n) || 0;
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return String(n);
}

function creatorVideosHtml(creator) {
  const latest = creatorVideoId(creator.latest_video_id);
  const featured = creatorVideoId(creator.featured_video_id);
  const items = [];
  if (latest) {
    const thumb = /^https?:\/\//i.test(creator.latest_video_thumbnail || '')
      ? creator.latest_video_thumbnail
      : `https://i.ytimg.com/vi/${latest}/hqdefault.jpg`;
    const views = Number(creator.latest_video_views) > 0 ? formatNum(creator.latest_video_views) + ' views' : '';
    items.push({
      id: latest,
      label: 'Latest video',
      title: String(creator.latest_video_title || '').replace(/\s+/g, ' ').trim() || 'Latest video',
      thumb,
      views,
    });
  }
  if (featured && featured !== latest) {
    items.push({
      id: featured,
      label: 'Featured video',
      title: 'Featured video',
      thumb: `https://i.ytimg.com/vi/${featured}/hqdefault.jpg`,
      views: '',
    });
  }
  if (!items.length) return '';
  return `
        <div class="cp-section-card">
          <div class="cp-section-head"><span class="cp-section-label">${items.length > 1 ? 'Videos' : esc(items[0].label)}</span></div>
          <ul class="seo-list">
            ${items.map(v => `<li><a href="https://www.youtube.com/watch?v=${esc(v.id)}" rel="noopener">${esc(v.title)}</a>${v.views ? ` · ${esc(v.views)}` : ''}</li>`).join('')}
          </ul>
        </div>`;
}

// Paid Verified tier. Keep in sync with js/lib/verified.js.
function isCurrentlyVerified(row, now) {
  if (!row) return false;
  const flag = row.isVerified !== undefined ? row.isVerified : row.is_verified;
  if (flag !== true) return false;
  const until = row.verifiedUntil !== undefined ? row.verifiedUntil : row.verified_until;
  if (until == null || until === '') return true;
  const ts = new Date(until).getTime();
  const clock = typeof now === 'number' ? now : (now instanceof Date ? now.getTime() : Date.now());
  return Number.isFinite(ts) && ts > clock;
}

function eventPathname(event) {
  if (event.rawUrl) {
    try { return new URL(event.rawUrl).pathname; } catch {}
  }
  return event.path || '';
}

function htmlResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': statusCode === 200
        ? 'public, max-age=300, s-maxage=300'
        : 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': statusCode === 200
        ? 'public, s-maxage=300'
        : 'public, s-maxage=60, must-revalidate',
    },
    body,
  };
}

function redirect301(toPath) {
  return {
    statusCode: 301,
    headers: { Location: SITE_URL + toPath, 'Cache-Control': 'public, max-age=86400' },
    body: '',
  };
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/[<\u2028\u2029]/g, function (ch) {
    if (ch === '<') return '\\u003c';
    if (ch === '\u2028') return '\\u2028';
    return '\\u2029';
  });
}

function creatorOgImage(creator) {
  return {
    url: DEFAULT_OG_IMAGE,
    type: DEFAULT_OG_TYPE,
    alt: ((creator && creator.name) || 'Creator') + ' on FanReactionsFC',
  };
}

function applyPage(html, { title, description, url, image, bodyHtml, jsonLd, noindex }) {
  let out = html;
  out = out.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`);
  out = out.replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(description)}">`);
  out = out.replace(/<meta property="og:title"[^>]*>/, () => `<meta property="og:title" content="${esc(title)}">`);
  out = out.replace(/<meta name="twitter:title"[^>]*>/, () => `<meta name="twitter:title" content="${esc(title)}">`);
  out = out.replace(/<meta property="og:description"[^>]*>/, () => `<meta property="og:description" content="${esc(description)}">`);
  out = out.replace(/<meta property="og:url"[^>]*>/, () => `<meta property="og:url" content="${esc(url)}">`);
  if (image) out = applyOgImage(out, typeof image === 'string' ? { url: image, type: DEFAULT_OG_TYPE } : image, esc);
  if (!/name="twitter:card"/.test(out)) {
    out = out.replace('<head>', '<head>\n  <meta name="twitter:card" content="summary_large_image">');
  } else {
    out = out.replace(/<meta name="twitter:card"[^>]*>/, '<meta name="twitter:card" content="summary_large_image">');
  }
  if (noindex) {
    out = out.replace('<head>', '<head>\n  <meta name="robots" content="noindex, follow">');
  }
  out = out.replace(/<link rel="canonical"[^>]*>/, () => (noindex
    ? '<link rel="canonical" id="canonicalLink" href="">'
    : `<link rel="canonical" id="canonicalLink" href="${esc(url)}">`));
  out = out.replace(/<main id="app">[\s\S]*?<\/main>/, () => `<main id="app">${bodyHtml}</main>`);
  if (jsonLd) {
    out = out.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, () => `<script type="application/ld+json">${jsonForScript(jsonLd)}</script>`);
  }
  return out;
}

function ssrFooter(clubs) {
  const clubLinks = (clubs || []).slice(0, 40).map(t => `<a href="${clubPath(t)}">${esc(t)}</a>`).join('');
  return `
    <footer class="site-footer">
      <div class="container">
        <div class="footer-grid">
          <div>
            <div class="footer-brand"><picture><source srcset="/img/logo-wide.6b09d9e11706.webp" type="image/webp"><img src="/img/logo-wide.be03ad74c9ba.png" alt="FanReactionsFC" class="footer-logo"></picture></div>
            <div class="footer-desc">The definitive database of football YouTubers across Europe's top leagues.</div>
          </div>
          <div class="footer-col">
            <h4>Browse</h4>
            <a href="/discover">Discover Creators</a>
            <a href="/rankings">Rankings</a>
            <a href="/news">News</a>
            <a href="/become-a-creator">Become a Creator</a>
          </div>
          <div class="footer-col">
            <h4>FanReactionsFC</h4>
            <a href="https://www.youtube.com/@fanreactionsfc" target="_blank" rel="noopener">YouTube</a>
            <a href="https://x.com/fanreactionsfc" target="_blank" rel="noopener">X</a>
            <a href="https://www.instagram.com/fanreactionsfc/" target="_blank" rel="noopener">Instagram</a>
          </div>
        </div>
        ${clubLinks ? `<div class="footer-clubs"><h4>Clubs</h4><div class="footer-club-links">${clubLinks}</div></div>` : ''}
      </div>
    </footer>`;
}

function emptyCreatorExtras() {
  return {
    subChange30: null,
    peerHtml: '',
    viewsGraphHtml: '',
    trackedHtml: '',
    battleHtml: '',
    matchdayHtml: '',
  };
}

async function readRows(url, headers) {
  try {
    const res = await fetch(url, { headers });
    if (!res || !res.ok) return { ok: false, status: res && res.status, rows: [] };
    const body = await res.json();
    return { ok: true, rows: Array.isArray(body) ? body : [] };
  } catch (e) {
    return { ok: false, rows: [] };
  }
}

// Supabase caps one response at 1000 rows, so long lists are paged. The
// served figures then match what the browser computes from the same rows.
async function readAllRows(url, headers) {
  try {
    return { ok: true, rows: await fetchAllRows(url, { headers }) };
  } catch (e) {
    return { ok: false, rows: [] };
  }
}

async function loadCreatorExtras(supabaseUrl, sbKey, creator) {
  const extras = emptyCreatorExtras();
  const headers = { apikey: sbKey, Authorization: 'Bearer ' + sbKey, Accept: 'application/json' };
  const id = creator && creator.id;
  const now = Date.now();
  if (!id) return extras;

  // Independent reads: run together so the page is not the sum of them.
  await Promise.all([
    (async () => {
      try {
        const historySince = new Date(now - page.SUB_SHORT_DAYS * page.DAY_MS).toISOString();
        const history = await readRows(
          `${supabaseUrl}/rest/v1/frfc_subscriber_history?select=subscriber_count,recorded_at&creator_id=eq.${encodeURIComponent(id)}&recorded_at=gte.${encodeURIComponent(historySince)}&order=recorded_at.asc`,
          headers
        );
        if (history.ok) {
          extras.subChange30 = page.seriesChange(page.filterSince(page.parseHistory(history.rows, 'subscriber_count'), now, page.SUB_SHORT_DAYS));
        }
      } catch (e) { /* the 30-day figure stays blank */ }
    })(),
    (async () => {
      try {
        const rpc = await fetch(`${supabaseUrl}/rest/v1/rpc/frfc_creator_peer_rank`, {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
          body: JSON.stringify({ p_creator_id: id }),
        });
        let model = null;
        if (rpc && rpc.ok) model = peer.normalizeRpcPeerRank(await rpc.json());
        if (!model) {
          const directory = await readRows(
            `${supabaseUrl}/rest/v1/frfc_streamers?select=id,team,subscriber_count&order=id.asc`,
            headers
          );
          const slug = peer.canonicalClubSlug(creator.team);
          const ids = [];
          if (slug && directory.ok) {
            directory.rows.forEach((row) => {
              if (peer.canonicalClubSlug(row.team) === slug) ids.push(row.id);
            });
          }
          if (ids.indexOf(id) === -1) ids.push(id);
          const since = new Date(now - peer.VIEWS_WINDOW_DAYS * page.DAY_MS).toISOString();
          const metrics = [];
          for (let i = 0; i < ids.length; i += 40) {
            const query = peer.videoMetricsQuery(ids.slice(i, i + 40), since);
            if (!query) continue;
            const pageRows = await readRows(`${supabaseUrl}/rest/v1/frfc_video_metrics?${query}`, headers);
            if (pageRows.ok) metrics.push.apply(metrics, pageRows.rows);
          }
          model = peer.buildPeerRank({
            creator: creator,
            directory: directory.ok ? directory.rows : [],
            metrics: metrics,
            now: now,
          });
        }
        const everyone = await readAllRows(
          `${supabaseUrl}/rest/v1/frfc_streamers?select=id,name,slug,team,league,subscriber_count,total_view_count,video_count,content_types,channel_url&order=team.asc,name.asc,id.asc`,
          headers
        );
        model = peer.addSiteRanks(model, creator, everyone.ok ? everyone.rows : []);
        extras.peerHtml = peer.peerRankSectionHtml(model, esc);
      } catch (e) {
        extras.peerHtml = peer.peerRankSectionHtml({ unavailable: true }, esc);
      }
    })(),
    (async () => {
      try {
        const metrics = await readAllRows(
          `${supabaseUrl}/rest/v1/frfc_video_metrics?select=video_id,views,likes,comments,recorded_at&creator_id=eq.${encodeURIComponent(id)}&order=recorded_at.desc,id.asc`,
          headers
        );
        let videos = await readAllRows(
          `${supabaseUrl}/rest/v1/frfc_videos?select=video_id,published_at,title&creator_id=eq.${encodeURIComponent(id)}&order=published_at.desc,video_id.asc`,
          headers
        );
        if (!videos.ok) {
          videos = await readAllRows(
            `${supabaseUrl}/rest/v1/frfc_videos?select=video_id,published_at&creator_id=eq.${encodeURIComponent(id)}&order=published_at.desc,video_id.asc`,
            headers
          );
        }
        const titles = page.titleMapFromSources(creator, videos.ok ? videos.rows : []);
        extras.trackedHtml = page.trackedHighlightsHtml(page.trackedHighlights(metrics.ok ? metrics.rows : [], titles), esc);
    
        if (creator.team) {
          const club = encodeURIComponent(creator.team);
          const fixtures = await readAllRows(
            `${supabaseUrl}/rest/v1/frfc_fixtures?select=home_team,away_team,kickoff_at&or=(home_team.eq.${club},away_team.eq.${club})&order=kickoff_at.desc,id.asc`,
            headers
          );
          extras.matchdayHtml = page.matchdayShareHtml(
            page.matchdayShare(videos.ok ? videos.rows : [], fixtures.ok ? fixtures.rows : [], creator.team),
            esc
          );
        }
      } catch (e) { /* tracked videos and matchday stay hidden */ }
    })(),
    (async () => {
      try {
        const battle = await fetch(`${supabaseUrl}/rest/v1/rpc/get_creator_battle_stats`, {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
          body: JSON.stringify({ cid: id }),
        });
        if (battle && battle.ok) {
          const rows = await battle.json();
          const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
          extras.battleHtml = page.battleRecordHtml(page.battleRecord(row && row.wins, row && row.losses), esc);
        }
      } catch (e) { /* no record, hide the block */ }
    })(),
    (async () => {
      try {
        const viewsSince = new Date(now - page.VIEW_GRAPH_DAYS * page.DAY_MS).toISOString();
        const views = await readRows(
          `${supabaseUrl}/rest/v1/frfc_channel_view_history?select=view_count,recorded_at&creator_id=eq.${encodeURIComponent(id)}&recorded_at=gte.${encodeURIComponent(viewsSince)}&order=recorded_at.asc`,
          headers
        );
        extras.viewsGraphHtml = views.ok
          ? page.channelViewsGraphHtml(views.rows, { now, esc })
          : '';
      } catch (e) { /* missing table hides the graph */ }
    })(),
  ]);

  return extras;
}

function notFoundHtml(html, reqPath) {
  const body = `
    <div class="container section-message">
      <div class="empty-state">
        <div class="es-title">Page not found</div>
        <p style="color:var(--text-dim);margin-bottom:16px">No page at <code>${esc(reqPath)}</code>.</p>
        <a href="/discover" class="btn btn-primary">Browse creators</a>
      </div>
    </div>
    ${ssrFooter(['Arsenal','Man United','Liverpool','Chelsea','Tottenham'])}`;
  return applyPage(html, {
    title: 'Page Not Found | FanReactionsFC',
    description: 'This page does not exist on FanReactionsFC.',
    url: SITE_URL + reqPath,
    bodyHtml: body,
    noindex: true,
  });
}

function siteGraph() {
  return [
    {
      '@type': 'Organization',
      '@id': SITE_URL + '/#organization',
      name: 'FanReactionsFC',
      url: SITE_URL,
      logo: SITE_URL + '/img/logo-wide.be03ad74c9ba.png',
      sameAs: [
        'https://www.youtube.com/@fanreactionsfc',
        'https://x.com/fanreactionsfc',
        'https://www.instagram.com/fanreactionsfc/',
      ],
    },
    {
      '@type': 'WebSite',
      '@id': SITE_URL + '/#website',
      name: 'FanReactionsFC',
      url: SITE_URL,
      publisher: { '@id': SITE_URL + '/#organization' },
      potentialAction: {
        '@type': 'SearchAction',
        target: SITE_URL + '/discover?q={search_term_string}',
        'query-input': 'required name=search_term_string',
      },
    },
  ];
}

exports.handler = async (event) => {
  const html = readIndexHtml();
  if (!html) {
    return { statusCode: 500, headers: { 'Content-Type': 'text/plain' }, body: 'index.html not available' };
  }

  const reqPath = eventPathname(event);
  if (reqPath === '/creators' || reqPath === '/creators/') {
    return redirect301('/discover');
  }

  const match = reqPath.match(/^\/creators\/([^\/\?]+)\/?$/);
  if (!match) {
    return htmlResponse(404, notFoundHtml(html, reqPath));
  }

  let slug = match[1];
  try { slug = decodeURIComponent(slug); } catch { /* keep raw */ }
  if (!slug) {
    return htmlResponse(404, notFoundHtml(html, reqPath));
  }

  if (reqPath.endsWith('/')) {
    return redirect301('/creators/' + slug);
  }

  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!sbKey) {
    return htmlResponse(404, notFoundHtml(html, reqPath));
  }

  let creator = null;
  let similar = [];
  let extraClubs = [];
  let extras = emptyCreatorExtras();
  try {
    const headers = { apikey: sbKey, Authorization: `Bearer ${sbKey}` };
    // Bio is description. Club link is team. Latest video is latest_video_*.
    // featured_video_id is the pinned video. frfc_videos.title is optional.
    const cols = 'id,name,slug,team,league,total_view_count,video_count,description,avatar_url,subscriber_count,channel_url,last_youtube_sync,updated_at,is_verified,verified_until,claimed_by,featured_video_id,latest_video_id,latest_video_title,latest_video_date,latest_video_thumbnail,latest_video_views,upcoming_video_id,upcoming_video_title';
    const legacyCols = 'name,slug,team,description,avatar_url,subscriber_count,channel_url,last_youtube_sync,updated_at';
    const base = `${supabaseUrl}/rest/v1/frfc_streamers?select=`;
    let res = await fetch(
      `${base}${cols}&or=(slug.eq.${encodeURIComponent(slug)},slug.eq.${encodeURIComponent(slugify(slug))})&limit=1`,
      { headers }
    );
    if (!res.ok) {
      res = await fetch(
        `${base}${legacyCols}&or=(slug.eq.${encodeURIComponent(slug)},slug.eq.${encodeURIComponent(slugify(slug))})&limit=1`,
        { headers }
      );
    }
    if (res.ok) {
      const rows = await res.json();
      creator = rows[0] || null;
    }
    if (!creator) {
      let res2 = await fetch(
        `${base}${cols}&slug=eq.${encodeURIComponent(slug)}&limit=1`,
        { headers }
      );
      if (!res2.ok) {
        res2 = await fetch(
          `${base}${legacyCols}&slug=eq.${encodeURIComponent(slug)}&limit=1`,
          { headers }
        );
      }
      if (res2.ok) creator = (await res2.json())[0] || null;
    }
    if (creator && creator.team) {
      const sim = await fetch(
        `${supabaseUrl}/rest/v1/frfc_streamers?select=name,slug,team,subscriber_count&team=eq.${encodeURIComponent(creator.team)}&order=subscriber_count.desc.nullslast&limit=8`,
        { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` } }
      );
      if (sim.ok) {
        similar = (await sim.json()).filter(c => (c.slug || slugify(c.name)) !== (creator.slug || slug));
      }
      extraClubs = [creator.team];
    }
    if (creator) extras = await loadCreatorExtras(supabaseUrl, sbKey, creator);
  } catch { /* 404 below */ }

  if (!creator) {
    return htmlResponse(404, notFoundHtml(html, reqPath));
  }

  const canonicalSlug = creator.slug || slugify(creator.name);
  if (slug !== canonicalSlug) {
    return redirect301('/creators/' + canonicalSlug);
  }

  const url = `${SITE_URL}/creators/${canonicalSlug}`;
  const subCount = Number(creator.subscriber_count) > 0 ? formatNum(creator.subscriber_count) : '';
  const title = creatorSeoTitle(creator.name, creator.team, canonicalSlug);
  const description = creatorSeoDescription(Object.assign({}, creator, { slug: canonicalSlug }));
  const image = creatorOgImage(creator);
  const isOrg = MULTI_HOST.test(creator.name || '') || MULTI_HOST.test(canonicalSlug);
  const clubName = creatorClubName(creator.team);
  const clubHref = creator.team ? clubPath(creator.team) : '';
  const clubCta = clubName
    ? `<a href="${clubHref}" class="btn btn-on-dark">Best ${esc(clubName)} fan YouTubers</a>`
    : (creator.team ? `<a href="${clubHref}" class="btn btn-on-dark">More football YouTubers</a>` : '');

  const stats = [];
  const change30 = extras.subChange30;
  const changeHtml = change30 == null
    ? ''
    : `<span class="cp-stat-growth ${change30 >= 0 ? 'up' : 'down'}">${esc(page.formatSignedCount(change30))} in 30 days</span>`;
  if (subCount) stats.push(`<label class="cp-stat-card cp-stat-card--rank" for="rank-by-subs"><div class="cp-stat-label">Subscribers</div><div class="cp-stat-num">${esc(subCount)}${changeHtml}</div></label>`);
  [['Total Views', 'views', creator.total_view_count], ['Videos', 'videos', creator.video_count]].forEach(([label, key, value]) => {
    if (value) stats.push(`<label class="cp-stat-card cp-stat-card--rank" for="rank-by-${key}"><div class="cp-stat-label">${label}</div><div class="cp-stat-num">${esc(page.formatCount(value))}</div></label>`);
  });

  const bodyHtml = `
    <div class="cp-hero">
      <div class="container">
        <div class="cp-hero-inner">
          <div class="cp-hero-info">
            <div class="cp-hero-eyebrow">${clubHref ? `<a href="${clubHref}">${esc(clubName || 'Multi-club')}</a>` : 'Football YouTuber'}</div>
            <h1 class="cp-hero-name">${esc(creator.name)}${isCurrentlyVerified(creator) ? ' <span class="badge badge-verified">Verified</span>' : ''}</h1>
            <p class="cp-hero-desc">${esc(creatorBioText(creator))}</p>
            ${page.storedDescription(creator) ? '' : '<p class="cp-hero-desc">This channel has not added a description yet.</p>'}
            <div class="cp-hero-actions">
              ${creator.channel_url ? `<a href="${esc(creator.channel_url)}" rel="noopener" class="btn btn-accent" data-frfc-link="channel" data-frfc-creator="${esc(canonicalSlug)}" data-frfc-club="${esc(creator.team || '')}">Watch on YouTube</a>` : ''}
              ${clubCta}
            </div>
          </div>
        </div>
      </div>
    </div>
    ${stats.length ? `<div class="cp-stats-bar"><div class="container"><div class="cp-stat-cards">${stats.join('')}</div></div></div>` : ''}
    <div class="container cp-body">
      <div class="cp-main">
        ${extras.peerHtml}
        ${extras.viewsGraphHtml}
        ${extras.trackedHtml}
        ${extras.battleHtml}
        ${extras.matchdayHtml}
        ${creator.claimed_by ? '' : page.claimPromptHtml(creator, { esc })}
        ${creatorVideosHtml(creator)}
        ${similar.length ? `
        <div class="cp-section-card">
          <div class="cp-section-head">
            <span class="cp-section-label">More ${esc(creator.team)} Creators</span>
            <a href="${clubPath(creator.team)}" class="cp-section-link">${creator.team && creator.team !== 'Multi-Club / Other' ? `best ${esc(creator.team)} fan YouTubers` : 'View all &rarr;'}</a>
          </div>
          <ul class="seo-list">
            ${similar.map(s => `<li><a href="/creators/${esc(s.slug || slugify(s.name))}">${esc(s.name)}</a>${s.subscriber_count ? ` · ${formatNum(s.subscriber_count)} subscribers` : ''} — <a href="${clubPath(s.team)}">${esc(s.team)}</a></li>`).join('')}
          </ul>
        </div>` : ''}
        <p class="seo-more-links"><a href="/rankings">Best football fan YouTubers ranked</a> · <a href="/discover">Discover creators</a></p>
      </div>
    </div>
    ${ssrFooter(extraClubs.concat(['Arsenal','Man United','Liverpool','Chelsea','Tottenham']))}`;

  const entityType = isOrg ? 'Organization' : 'Person';
  const entity = {
    '@type': entityType,
    '@id': url + '#entity',
    name: creator.name,
    url,
  };
  if (creator.channel_url) entity.sameAs = [creator.channel_url];
  if (creator.team && creator.team !== 'Multi-Club / Other') {
    entity.affiliation = {
      '@type': 'SportsTeam',
      name: creator.team,
      sport: 'Soccer',
      url: SITE_URL + clubPath(creator.team),
    };
  }
  if (creator.subscriber_count) {
    entity.interactionStatistic = {
      '@type': 'InteractionCounter',
      interactionType: 'https://schema.org/SubscribeAction',
      userInteractionCount: Number(creator.subscriber_count),
    };
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': siteGraph().concat([
      {
        '@type': 'ProfilePage',
        '@id': url,
        url,
        name: title,
        description,
        dateModified: creator.last_youtube_sync || creator.updated_at || undefined,
        isPartOf: { '@id': SITE_URL + '/#website' },
        mainEntity: { '@id': url + '#entity' },
      },
      entity,
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL + '/' },
          { '@type': 'ListItem', position: 2, name: 'Discover', item: SITE_URL + '/discover' },
          creator.team ? { '@type': 'ListItem', position: 3, name: creator.team, item: SITE_URL + clubPath(creator.team) } : null,
          { '@type': 'ListItem', position: creator.team ? 4 : 3, name: creator.name, item: url },
        ].filter(Boolean),
      },
    ]),
  };

  return htmlResponse(200, applyPage(html, { title, description, url, image, bodyHtml, jsonLd }));
};
