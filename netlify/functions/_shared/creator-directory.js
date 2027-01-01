// Shared creator directory for server renders that need the ranked list.
// Prefer the build-time snapshot written by generate-og-images.js so each
// creator-og / creator-stats render does not download all ~560 rows.
// Live status is never stored here: is_live stays a separate short query.
//
// A warm function instance keeps the parsed rows in memory and coalesces
// concurrent loads so a burst of crawler hits shares one read.

const fs = require('fs');
const path = require('path');
const { fetchAllRows } = require('./supabase-page.js');

const SNAPSHOT_REL = 'netlify/functions/_shared/creator-directory.json';
const SITE_RANK_SELECT = 'id,name,slug,team,league,subscriber_count,total_view_count,video_count,content_types,channel_url';
const SITE_RANK_ORDER = 'team.asc,name.asc,id.asc';
const PEER_SELECT = 'id,team,subscriber_count';

let memoryRows = null;
let inflight = null;

function snapshotCandidates() {
  const extra = process.env.CREATOR_DIRECTORY_SNAPSHOT;
  return [
    extra,
    path.join(process.cwd(), SNAPSHOT_REL),
    path.join(__dirname, 'creator-directory.json'),
    path.join(__dirname, '..', '..', '..', SNAPSHOT_REL),
  ].filter(Boolean);
}

function slimRow(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id || null,
    name: row.name || '',
    slug: row.slug || '',
    team: row.team || '',
    league: row.league || '',
    subscriber_count: row.subscriber_count || 0,
    total_view_count: row.total_view_count || 0,
    video_count: row.video_count || 0,
    content_types: Array.isArray(row.content_types) ? row.content_types : [],
    channel_url: row.channel_url || '',
  };
}

function sortDirectory(rows) {
  return (rows || []).slice().sort((a, b) => {
    const team = String(a.team || '').localeCompare(String(b.team || ''));
    if (team) return team;
    const name = String(a.name || '').localeCompare(String(b.name || ''));
    if (name) return name;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

function readSnapshot() {
  const candidates = snapshotCandidates();
  for (let i = 0; i < candidates.length; i++) {
    try {
      const raw = fs.readFileSync(candidates[i], 'utf8');
      const parsed = JSON.parse(raw);
      const rows = Array.isArray(parsed) ? parsed : (parsed && parsed.rows);
      if (!Array.isArray(rows) || !rows.length) continue;
      return sortDirectory(rows.map(slimRow).filter(Boolean));
    } catch {
      /* try the next path */
    }
  }
  return null;
}

function resetCreatorDirectoryCache() {
  memoryRows = null;
  inflight = null;
}

async function fetchDirectoryFromNetwork(supabaseUrl, sbKey, fetchImpl) {
  const headers = { apikey: sbKey, Authorization: 'Bearer ' + sbKey, Accept: 'application/json' };
  const url = `${supabaseUrl}/rest/v1/frfc_streamers?select=${SITE_RANK_SELECT}&order=${SITE_RANK_ORDER}`;
  const rows = await fetchAllRows(url, { headers, fetchImpl: fetchImpl || fetch });
  return sortDirectory((rows || []).map(slimRow).filter(Boolean));
}

async function loadCreatorDirectory(options) {
  const opts = options || {};
  // node:test runs many handlers in one process with different fetch mocks.
  if (process.env.NODE_TEST_CONTEXT) resetCreatorDirectoryCache();
  if (memoryRows) return memoryRows;
  if (inflight) return inflight;
  inflight = (async () => {
    const snap = readSnapshot();
    if (snap && snap.length) {
      memoryRows = snap;
      return memoryRows;
    }
    if (!opts.supabaseUrl || !opts.sbKey) {
      memoryRows = [];
      return memoryRows;
    }
    memoryRows = await fetchDirectoryFromNetwork(opts.supabaseUrl, opts.sbKey, opts.fetch);
    return memoryRows;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

function peerDirectoryRows(rows) {
  return (rows || []).map((row) => ({
    id: row.id,
    team: row.team,
    subscriber_count: row.subscriber_count,
  }));
}

module.exports = {
  SNAPSHOT_REL,
  SITE_RANK_SELECT,
  SITE_RANK_ORDER,
  PEER_SELECT,
  slimRow,
  sortDirectory,
  readSnapshot,
  loadCreatorDirectory,
  peerDirectoryRows,
  resetCreatorDirectoryCache,
};
