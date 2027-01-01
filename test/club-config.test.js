const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const clubs = require('../js/lib/club-slugs.js');

function loadTeams() {
  const src = fs.readFileSync(path.join(ROOT, 'js/data/teams.js'), 'utf8');
  const context = {};
  vm.createContext(context);
  vm.runInContext(src + '\nthis.TEAM_CRESTS = TEAM_CRESTS; this.TEAM_TO_LEAGUE = TEAM_TO_LEAGUE; this.TEAM_COLORS = TEAM_COLORS;', context);
  return context;
}

test('missing TEAM_COLORS entries now use the clubs real colours', () => {
  const { TEAM_COLORS } = loadTeams();
  assert.equal(JSON.stringify(TEAM_COLORS['Athletic Bilbao']), JSON.stringify(['#EE2523', '#FFFFFF']));
  assert.equal(JSON.stringify(TEAM_COLORS['Valencia']), JSON.stringify(['#FFFFFF', '#EE3524']));
  assert.equal(JSON.stringify(TEAM_COLORS['Celta Vigo']), JSON.stringify(['#6CACE4', '#FFFFFF']));
  assert.equal(JSON.stringify(TEAM_COLORS['Stuttgart']), JSON.stringify(['#E32219', '#FFFFFF']));
  assert.equal(JSON.stringify(TEAM_COLORS['Borussia Monchengladbach']), JSON.stringify(['#000000', '#FFFFFF']));
  assert.equal(JSON.stringify(TEAM_COLORS['Werder Bremen']), JSON.stringify(['#009655', '#FFFFFF']));
});

test('Koln, Hamburg and Schalke are listed wherever the club config expects a club', () => {
  const { TEAM_CRESTS, TEAM_TO_LEAGUE, TEAM_COLORS } = loadTeams();
  const added = ['1. FC Köln', 'Hamburger SV', 'Schalke 04'];
  for (const name of added) {
    assert.equal(TEAM_TO_LEAGUE[name], 'Bundesliga', name);
    assert.ok(TEAM_COLORS[name], name + ' colours');
    assert.ok(clubs.CLUB_DISPLAY_NAMES.includes(name), name + ' display name');
    assert.equal(clubs.resolveClub(name), name);
    // Crest files are not in img/crests. Do not invent a remote hotlink.
    if (TEAM_CRESTS[name]) {
      assert.match(TEAM_CRESTS[name], /^\/img\/crests\//);
      assert.equal(fs.existsSync(path.join(ROOT, TEAM_CRESTS[name].replace(/^\//, ''))), true);
    }
  }
  assert.equal(clubs.CLUB_DISPLAY_NAMES.includes('1. FC Koln'), false);
  assert.equal(TEAM_TO_LEAGUE['1. FC Koln'], undefined);
  assert.equal(clubs.clubSlug('1. FC Köln'), '1-fc-k-ln');
  assert.equal(clubs.clubPath('1. FC Köln'), '/clubs/1-fc-k-ln');
  assert.equal(clubs.clubSlug('Hamburger SV'), 'hamburger-sv');
  assert.equal(clubs.clubSlug('Schalke 04'), 'schalke-04');
  assert.equal(clubs.resolveClub('1-fc-k-ln'), '1. FC Köln');
  assert.equal(clubs.resolveClub('1-fc-koln'), '1. FC Köln');
  assert.equal(clubs.resolveClub('koln'), '1. FC Köln');
  assert.equal(clubs.resolveClub('cologne'), '1. FC Köln');
  assert.equal(clubs.resolveClub('fc-koln'), '1. FC Köln');
  assert.equal(clubs.resolveClub('schalke'), 'Schalke 04');
  assert.equal(clubs.resolveClub('hsv'), 'Hamburger SV');

  const submit = fs.readFileSync(path.join(ROOT, 'netlify/functions/submit.js'), 'utf8');
  const seo = fs.readFileSync(path.join(ROOT, 'js/lib/seo-copy.js'), 'utf8');
  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  for (const name of added) {
    assert.match(submit, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(seo, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(toml, /from = "\/clubs\/1-fc-koln"\s+to = "\/clubs\/1-fc-k-ln"\s+status = 301/);
});

test('rankings and Manchester United hub titles stay frozen', () => {
  const rankings = fs.readFileSync(path.join(ROOT, 'netlify/functions/rankings.js'), 'utf8');
  assert.match(rankings, /Best Football YouTubers \(\$\{new Date\(\)\.getUTCFullYear\(\)\}\) – Ranked \| FanReactionsFC/);
  assert.match(rankings, /The best football YouTubers, ranked by subscribers\. Watchalongs, match reactions and fan TV from independent fan channels on FanReactionsFC\./);
  const seo = require('../js/lib/seo-copy.js');
  assert.equal(seo.hubTitle('Man United', new Date('2026-12-15T12:00:00Z')), 'Manchester United YouTubers (2027) – Ranked | FanReactionsFC');
});

test('admin health reports official YouTube units rather than weighted quota_used', () => {
  const admin = fs.readFileSync(path.join(ROOT, 'js/admin.js'), 'utf8');
  assert.match(admin, /quota_units_official/);
  assert.match(admin, /reportedQuota\(r\)/);
  assert.match(admin, /Quota units/);
});
