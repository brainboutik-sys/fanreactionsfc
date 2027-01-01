/* Per-page link-preview helpers for club hubs and /rankings.
   Images are generated at build time into img/og/. Functions only read
   the manifest written by that build. Missing files fall back to the
   site-wide default card. */

const fs = require('fs');
const path = require('path');

const SITE_URL = 'https://fanreactionsfc.com';
const DEFAULT_OG_IMAGE = SITE_URL + '/img/og-social-card.009231bf8bde.jpg';
const DEFAULT_OG_TYPE = 'image/jpeg';
const OG_WIDTH = 1200;
const OG_HEIGHT = 630;
const MANIFEST_REL = 'img/og/manifest.json';

const WHITE = '#FFFFFF';
const FRFC_YELLOW = '#F6BE06';
const MIN_WHITE_CONTRAST = 4.4;
const MIN_ACCENT_CONTRAST = 1.6;

// Coventry and Hull City are missing from TEAM_COLORS. Generator-only.
const EXTRA_CLUB_COLORS = {
  Coventry: ['#059DD9', '#FFFFFF'],
  'Hull City': ['#F18A01', '#000000'],
};

// Longest headline alias already mapped in js/lib/seo-copy.js
// SEO_HEADLINE_ALIASES. Clubs with no longer alias keep the stored name.
const SEO_FULL_NAMES = {
  'Man City': 'Manchester City',
  'Man United': 'Manchester United',
  'Nottm Forest': 'Nottingham Forest',
  PSG: 'Paris Saint-Germain',
  Newcastle: 'Newcastle United',
  'West Ham': 'West Ham United',
  Wolves: 'Wolverhampton',
};

const FAN_RANK_TYPES = ['Reactions', 'Watchalong', 'Match Review', 'Banter', 'Fan Cam', 'Compilation'];
const NON_FAN_SLUGS = new Set(['live-djmariio', 'bydiegox10']);

function hex2rgb(h) {
  const s = String(h || '').replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

function rgb2hex(c) {
  return '#' + c.map(function (v) {
    return Math.round(v).toString(16).padStart(2, '0');
  }).join('').toUpperCase();
}

function luminance(h) {
  const c = hex2rgb(h).map(function (v) {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function contrast(a, b) {
  const pair = [luminance(a), luminance(b)].sort(function (x, y) { return y - x; });
  return (pair[0] + 0.05) / (pair[1] + 0.05);
}

function scale(h, f) {
  return rgb2hex(hex2rgb(h).map(function (v) { return v * f; }));
}

function mix(a, b, t) {
  const ca = hex2rgb(a);
  const cb = hex2rgb(b);
  return rgb2hex(ca.map(function (v, i) { return v * (1 - t) + cb[i] * t; }));
}

function resolveColours(primary, secondary) {
  let bg;
  let accent;
  let rule;
  if (contrast(primary, WHITE) >= MIN_WHITE_CONTRAST) {
    bg = primary;
    accent = secondary;
    rule = 'A';
  } else if (contrast(secondary, WHITE) >= MIN_WHITE_CONTRAST) {
    bg = secondary;
    accent = primary;
    rule = 'B';
  } else {
    let f = 1.0;
    bg = primary;
    while (contrast(bg, WHITE) < MIN_WHITE_CONTRAST && f > 0) {
      f -= 0.01;
      bg = scale(primary, f);
    }
    accent = secondary;
    rule = 'C:' + f.toFixed(2);
  }
  if (contrast(accent, bg) < MIN_ACCENT_CONTRAST) {
    accent = contrast(FRFC_YELLOW, bg) >= MIN_ACCENT_CONTRAST ? FRFC_YELLOW : WHITE;
    rule += ';accent-replaced';
  }
  return {
    bg: bg,
    bg_top: mix(bg, WHITE, 0.06),
    bg_bottom: mix(bg, '#000000', 0.30),
    accent: accent,
    rule: rule,
  };
}

function clubFullName(team) {
  const name = String(team || '');
  return SEO_FULL_NAMES[name] || name;
}

function clubOgAlt(team, count) {
  return 'Top ' + count + ' ' + clubFullName(team) + ' fan YouTubers, ranked on FanReactionsFC';
}

function leagueOgAlt(league, count) {
  return 'Top ' + count + ' ' + league + ' fan YouTubers, ranked on FanReactionsFC';
}

function rankingsOgAlt() {
  return 'The ultimate football YouTuber rankings on FanReactionsFC';
}

function leagueSlug(league) {
  return String(league || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function loadTeamColors(root) {
  const src = fs.readFileSync(path.join(root, 'js/data/teams.js'), 'utf8');
  const match = src.match(/const TEAM_COLORS = \{[\s\S]*?\n\};/);
  if (!match) throw new Error('TEAM_COLORS not found in js/data/teams.js');
  const colors = Function('"use strict"; return (' + match[0].replace('const TEAM_COLORS = ', '').replace(/;$/, '') + ');')();
  return Object.assign({}, colors, EXTRA_CLUB_COLORS);
}

function isFanRankingsChannel(c) {
  const slug = String(c.slug || '').toLowerCase();
  if (slug && NON_FAN_SLUGS.has(slug)) return false;
  const team = c.team || '';
  if (team && team !== 'Multi-Club / Other') return true;
  const types = c.content_types || c.contentTypes || [];
  return types.some(function (t) { return FAN_RANK_TYPES.includes(t); });
}

function rankingIdentity(c) {
  const slug = String(c.slug || '').trim().toLowerCase();
  if (slug) return 'slug:' + slug;
  const url = String(c.channel_url || c.channel || '').trim().toLowerCase();
  if (url) return 'url:' + url;
  const name = String(c.name || '').trim().toLowerCase();
  if (name) return 'name:' + name;
  return '';
}

function dedupeRankedCreators(list) {
  const seen = new Set();
  const out = [];
  for (const c of list || []) {
    const key = rankingIdentity(c);
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(c);
  }
  return out;
}

function clubCreatorCount(rows, team) {
  return (rows || []).filter(function (r) { return r && r.team === team; }).length;
}

function rankedCreators(rows, league) {
  let ranked = (rows || []).filter(function (c) {
    return (c.subscriber_count || 0) > 0 && isFanRankingsChannel(c);
  });
  if (league) ranked = ranked.filter(function (c) { return (c.league || '') === league; });
  return dedupeRankedCreators(ranked);
}

function manifestCandidates() {
  const extra = process.env.OG_PREVIEW_MANIFEST;
  return [
    extra,
    path.join(process.cwd(), MANIFEST_REL),
    path.join(__dirname, '..', '..', MANIFEST_REL),
  ].filter(Boolean);
}

let manifestCache = null;
let manifestCachePath = null;

function readManifest() {
  const candidates = manifestCandidates();
  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i];
    try {
      if (manifestCache && manifestCachePath === p) return manifestCache;
      const raw = fs.readFileSync(p, 'utf8');
      manifestCache = JSON.parse(raw);
      manifestCachePath = p;
      return manifestCache;
    } catch {
      /* try next path */
    }
  }
  return null;
}

function resetManifestCache() {
  manifestCache = null;
  manifestCachePath = null;
}

function imageFromEntry(entry) {
  if (!entry || !entry.path) return null;
  const count = entry.count != null ? String(entry.count) : '';
  const url = SITE_URL + entry.path + (count !== '' ? '?v=' + encodeURIComponent(count) : '');
  return {
    url: url,
    type: 'image/png',
    width: OG_WIDTH,
    height: OG_HEIGHT,
    alt: entry.alt || '',
  };
}

function clubOgImage(slug) {
  const man = readManifest();
  if (!man || !man.clubs) return null;
  return imageFromEntry(man.clubs[slug]);
}

function rankingsOgImage(league) {
  const man = readManifest();
  if (!man) return null;
  if (league) {
    const slug = leagueSlug(league);
    return imageFromEntry(man.leagues && man.leagues[slug]);
  }
  return imageFromEntry(man.rankings);
}

function applyOgImage(html, image, esc) {
  const escape = typeof esc === 'function' ? esc : function (s) { return String(s); };
  if (!image || !image.url) return html;
  let out = html;
  const url = escape(image.url);
  const type = escape(image.type || 'image/png');
  const alt = escape(image.alt || '');
  out = out.replace(/<meta property="og:image"[^>]*>/, function () {
    return '<meta property="og:image" content="' + url + '">';
  });
  out = out.replace(/<meta property="og:image:secure_url"[^>]*>/, function () {
    return '<meta property="og:image:secure_url" content="' + url + '">';
  });
  out = out.replace(/<meta property="og:image:type"[^>]*>/, function () {
    return '<meta property="og:image:type" content="' + type + '">';
  });
  out = out.replace(/<meta property="og:image:width"[^>]*>/, function () {
    return '<meta property="og:image:width" content="' + OG_WIDTH + '">';
  });
  out = out.replace(/<meta property="og:image:height"[^>]*>/, function () {
    return '<meta property="og:image:height" content="' + OG_HEIGHT + '">';
  });
  out = out.replace(/<meta name="twitter:image"[^>]*>/, function () {
    return '<meta name="twitter:image" content="' + url + '">';
  });
  if (/property="og:image:alt"/.test(out)) {
    out = out.replace(/<meta property="og:image:alt"[^>]*>/, function () {
      return '<meta property="og:image:alt" content="' + alt + '">';
    });
  } else {
    out = out.replace(/<meta property="og:image:height"[^>]*>/, function (tag) {
      return tag + '\n  <meta property="og:image:alt" content="' + alt + '">';
    });
  }
  if (/name="twitter:image:alt"/.test(out)) {
    out = out.replace(/<meta name="twitter:image:alt"[^>]*>/, function () {
      return '<meta name="twitter:image:alt" content="' + alt + '">';
    });
  } else {
    out = out.replace(/<meta name="twitter:image"[^>]*>/, function (tag) {
      return tag + '\n  <meta name="twitter:image:alt" content="' + alt + '">';
    });
  }
  return out;
}

module.exports = {
  SITE_URL: SITE_URL,
  DEFAULT_OG_IMAGE: DEFAULT_OG_IMAGE,
  DEFAULT_OG_TYPE: DEFAULT_OG_TYPE,
  EXTRA_CLUB_COLORS: EXTRA_CLUB_COLORS,
  SEO_FULL_NAMES: SEO_FULL_NAMES,
  resolveColours: resolveColours,
  contrast: contrast,
  clubFullName: clubFullName,
  clubOgAlt: clubOgAlt,
  leagueOgAlt: leagueOgAlt,
  rankingsOgAlt: rankingsOgAlt,
  leagueSlug: leagueSlug,
  loadTeamColors: loadTeamColors,
  clubCreatorCount: clubCreatorCount,
  rankedCreators: rankedCreators,
  isFanRankingsChannel: isFanRankingsChannel,
  dedupeRankedCreators: dedupeRankedCreators,
  readManifest: readManifest,
  resetManifestCache: resetManifestCache,
  clubOgImage: clubOgImage,
  rankingsOgImage: rankingsOgImage,
  applyOgImage: applyOgImage,
};
