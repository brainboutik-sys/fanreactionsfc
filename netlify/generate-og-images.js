#!/usr/bin/env node
// Build-time link-preview images for club hubs and /rankings.
// A failed public data fetch or a missing rasteriser must not fail the
// deploy: the manifest stays empty and pages keep the default card.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  clubFullName,
  clubOgAlt,
  leagueOgAlt,
  rankingsOgAlt,
  leagueSlug,
  loadTeamColors,
  clubCreatorCount,
  rankedCreators,
} = require('../js/lib/og-preview.js');
const { CLUB_DISPLAY_NAMES, clubSlug } = require('../js/lib/club-slugs.js');
const { LEAGUES } = require('../js/data/teams.js');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'img', 'og');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');
const BROWSER_SNAPSHOT_PATH = path.join(ROOT, 'data', 'creators-directory.json');
const DIRECTORY_SNAPSHOT_PATH = path.join(__dirname, 'functions', '_shared', 'creator-directory.json');
const BROWSER_DIRECTORY_SELECT = 'id,name,slug,team,league,channel_url,live_url,avatar_url,description,verified,is_verified,verified_until,content_types,subscriber_count,featured,total_view_count,video_count,channel_created_at,latest_video_id,latest_video_title,latest_video_date,latest_video_views,latest_video_thumbnail,upload_frequency,channel_country,subscriber_count_prev,claimed_by,avatar_custom,featured_video_id,social_x,social_twitch,social_discord,social_tiktok,social_instagram,youtube_channel_id,last_youtube_sync';
const RANK_FALLBACK_SELECT = 'id,name,slug,team,league,subscriber_count,total_view_count,video_count,content_types,channel_url';
const RENDERER = path.join(__dirname, 'og-preview', 'render_club_preview.py');
const DEFAULT_SUPABASE_URL = 'https://dsxijgrpxsfywxuffbmt.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_iq6Dv3b9IYfNktis7WeZ-g_y7_DV0gm';

function emptyManifest(reason) {
  return {
    generatedAt: new Date().toISOString(),
    ok: false,
    reason: reason || 'unavailable',
    clubs: {},
    rankings: null,
    leagues: {},
  };
}

function writeManifest(manifest) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
}

function stripLiveFields(row) {
  const out = Object.assign({}, row);
  delete out.is_live;
  delete out.live_video_id;
  delete out.upcoming_video_id;
  delete out.upcoming_video_title;
  delete out.upcoming_video_thumbnail;
  delete out.upcoming_video_scheduled_at;
  return out;
}

function writeBrowserDirectorySnapshot(rows) {
  const snapshot = {
    generatedAt: new Date().toISOString(),
    creators: (rows || []).map(stripLiveFields),
  };
  fs.mkdirSync(path.dirname(BROWSER_SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(BROWSER_SNAPSHOT_PATH, JSON.stringify(snapshot) + '\n');
  return snapshot;
}

function writeDirectorySnapshot(rows) {
  const { slimRow, sortDirectory } = require('./functions/_shared/creator-directory.js');
  const snapshot = {
    generatedAt: new Date().toISOString(),
    rows: sortDirectory((rows || []).map(slimRow).filter(Boolean)),
  };
  fs.mkdirSync(path.dirname(DIRECTORY_SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(DIRECTORY_SNAPSHOT_PATH, JSON.stringify(snapshot) + '\n');
  return snapshot;
}

function pythonBin() {
  return process.env.PYTHON || 'python3';
}

function pillowAvailable() {
  const r = spawnSync(pythonBin(), ['-c', 'from PIL import Image, ImageDraw, ImageFont'], {
    encoding: 'utf8',
  });
  return r.status === 0;
}

function ensurePillow() {
  if (pillowAvailable()) return true;
  const attempts = [
    ['-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', 'pillow'],
    ['-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', '--user', 'pillow'],
    ['-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', '--break-system-packages', 'pillow'],
  ];
  for (let i = 0; i < attempts.length; i++) {
    spawnSync(pythonBin(), attempts[i], { encoding: 'utf8', stdio: 'ignore' });
    if (pillowAvailable()) return true;
  }
  return false;
}

async function fetchPublicStreamers() {
  if (process.env.OG_PREVIEW_FETCH === 'fail') {
    throw new Error('forced fetch failure');
  }
  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || SUPABASE_ANON_KEY;
  const base = supabaseUrl.replace(/\/$/, '') + '/rest/v1/frfc_streamers?select=';
  const order = '&order=subscriber_count.desc.nullslast&limit=1000';
  const headers = { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' };
  // One fetch feeds the OG cards, the server rank snapshot, and the browser directory.
  let res = await fetch(base + BROWSER_DIRECTORY_SELECT + order, { headers });
  if (!res.ok) {
    res = await fetch(base + RANK_FALLBACK_SELECT + order, { headers });
  }
  if (!res.ok) throw new Error('streamers fetch HTTP ' + res.status);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('streamers fetch returned non-array');
  return rows;
}

function renderBatch(jobs) {
  const r = spawnSync(pythonBin(), [RENDERER, 'batch'], {
    encoding: 'utf8',
    input: JSON.stringify(jobs),
    maxBuffer: 10 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error((r.stderr || r.stdout || 'renderer failed').trim());
  }
  return JSON.parse(r.stdout);
}

function shouldRunFromCli() {
  if (process.env.OG_PREVIEW === '1' || process.env.OG_PREVIEW_FORCE === '1') return true;
  const ctx = process.env.CONTEXT || '';
  return process.env.NETLIFY === 'true' && ctx && ctx !== 'dev';
}

async function generateOgImages(opts) {
  const options = opts || {};
  const started = Date.now();
  fs.mkdirSync(path.join(OUT_DIR, 'clubs'), { recursive: true });
  fs.mkdirSync(path.join(OUT_DIR, 'leagues'), { recursive: true });

  let rows;
  try {
    rows = options.rows || await fetchPublicStreamers();
    writeDirectorySnapshot(rows);
    writeBrowserDirectorySnapshot(rows);
  } catch (err) {
    const man = emptyManifest('fetch-failed: ' + (err && err.message ? err.message : err));
    writeManifest(man);
    return { manifest: man, ms: Date.now() - started };
  }

  if (!ensurePillow()) {
    const man = emptyManifest('pillow-unavailable');
    writeManifest(man);
    return { manifest: man, ms: Date.now() - started };
  }

  const colors = loadTeamColors(ROOT);
  const jobs = [];
  const clubs = {};
  const leagues = {};

  CLUB_DISPLAY_NAMES.forEach(function (team) {
    if (!team || team === 'Multi-Club / Other') return;
    const pair = colors[team];
    if (!pair || !pair[0] || !pair[1]) return;
    const slug = clubSlug(team);
    const count = clubCreatorCount(rows, team);
    const name = clubFullName(team);
    const rel = '/img/og/clubs/' + slug + '.png';
    const out = path.join(ROOT, rel.slice(1));
    jobs.push({
      kind: 'club',
      name: name,
      count: count,
      primary: pair[0],
      secondary: pair[1],
      out: out,
      slug: slug,
      team: team,
      rel: rel,
    });
  });

  const rankedAll = rankedCreators(rows);
  jobs.push({
    kind: 'rankings',
    count: rankedAll.length,
    out: path.join(ROOT, 'img/og/rankings.png'),
    rel: '/img/og/rankings.png',
  });

  (LEAGUES || []).forEach(function (league) {
    const name = league && league.name;
    if (!name) return;
    const slug = leagueSlug(name);
    const count = rankedCreators(rows, name).length;
    const rel = '/img/og/leagues/' + slug + '.png';
    jobs.push({
      kind: 'rankings',
      league: name,
      count: count,
      out: path.join(ROOT, rel.slice(1)),
      rel: rel,
      slug: slug,
    });
  });

  let rendered;
  try {
    rendered = renderBatch(jobs.map(function (job) {
      if (job.kind === 'club') {
        return {
          kind: 'club',
          name: job.name,
          count: job.count,
          primary: job.primary,
          secondary: job.secondary,
          out: job.out,
        };
      }
      return {
        kind: 'rankings',
        count: job.count,
        league: job.league || null,
        out: job.out,
      };
    }));
  } catch (err) {
    const man = emptyManifest('render-failed: ' + (err && err.message ? err.message : err));
    writeManifest(man);
    return { manifest: man, ms: Date.now() - started };
  }

  jobs.forEach(function (job, i) {
    const result = rendered[i] || {};
    if (!fs.existsSync(job.out)) return;
    if (job.kind === 'club') {
      clubs[job.slug] = {
        path: job.rel,
        count: job.count,
        name: job.name,
        team: job.team,
        alt: clubOgAlt(job.team, job.count),
        bg: result.bg,
        accent: result.accent,
      };
    } else if (job.league) {
      leagues[job.slug] = {
        path: job.rel,
        count: job.count,
        league: job.league,
        alt: leagueOgAlt(job.league, job.count),
      };
    }
  });

  const rankingsOut = path.join(ROOT, 'img/og/rankings.png');
  const manifest = {
    generatedAt: new Date().toISOString(),
    ok: true,
    clubs: clubs,
    rankings: fs.existsSync(rankingsOut) ? {
      path: '/img/og/rankings.png',
      count: rankedAll.length,
      alt: rankingsOgAlt(),
    } : null,
    leagues: leagues,
  };
  writeManifest(manifest);
  return { manifest: manifest, ms: Date.now() - started, rendered: rendered.length };
}

async function main() {
  try {
    const result = await generateOgImages();
    const clubs = Object.keys(result.manifest.clubs || {}).length;
    const leagues = Object.keys(result.manifest.leagues || {}).length;
    console.log(
      'generate-og-images: ' +
      (result.manifest.ok ? 'ok' : 'fallback') +
      ' clubs=' + clubs +
      ' leagues=' + leagues +
      ' rankings=' + (result.manifest.rankings ? result.manifest.rankings.count : 'none') +
      ' ms=' + result.ms +
      (result.manifest.reason ? ' reason=' + result.manifest.reason : '')
    );
  } catch (err) {
    try { writeManifest(emptyManifest('unexpected: ' + (err && err.message ? err.message : err))); } catch {}
    console.log('generate-og-images: fallback after unexpected error');
  }
}

if (require.main === module) {
  if (!shouldRunFromCli()) {
    console.log('generate-og-images: skipped (not a Netlify publish build). Set OG_PREVIEW=1 to run locally.');
    process.exit(0);
  }
  main();
}

module.exports = {
  generateOgImages,
  fetchPublicStreamers,
  emptyManifest,
  shouldRunFromCli,
  writeBrowserDirectorySnapshot,
  writeDirectorySnapshot,
  BROWSER_SNAPSHOT_PATH,
  DIRECTORY_SNAPSHOT_PATH,
  BROWSER_DIRECTORY_SELECT,
};
