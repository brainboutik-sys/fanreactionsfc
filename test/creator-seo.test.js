const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const seo = require('../js/lib/creator-seo.js');

function withCwd(fn) {
  const prev = process.cwd();
  process.chdir(path.join(__dirname, '..'));
  return Promise.resolve().then(fn).finally(() => process.chdir(prev));
}

test('creator title and description name the channel, club, and football YouTuber', () => {
  const title = seo.creatorSeoTitle('Harry Mansell', 'Wolves');
  const description = seo.creatorSeoDescription({
    name: 'Harry Mansell',
    team: 'Wolves',
    subscriber_count: 120000,
    description: '',
  });
  assert.equal(title, 'Harry Mansell – Wolves football YouTuber | FanReactionsFC');
  assert.ok(title.length <= seo.CREATOR_TITLE_MAX, title + ' ' + title.length);
  assert.match(title, /Harry Mansell/);
  assert.match(title, /Wolves/);
  assert.match(title, /football YouTuber/);
  assert.match(description, /Harry Mansell is a Wolves football YouTuber with 120\.0K subscribers/);
  assert.ok(description.length <= seo.CREATOR_META_MAX, description + ' ' + description.length);
  assert.match(description, /\.$/);

  const arsenal = seo.creatorSeoDescription({
    name: 'AFTVmedia',
    team: 'Arsenal',
    subscriber_count: 1850000,
    description: 'Arsenal fan channel.',
  });
  assert.match(arsenal, /^AFTVmedia is an Arsenal football YouTuber with 1\.9M subscribers\. Arsenal fan channel\.$/);
  assert.ok(arsenal.length <= 155, arsenal.length);

  const longName = seo.creatorSeoTitle('Hashimi Atletico Universe', 'Atletico Madrid');
  assert.match(longName, /^Hashimi Atletico Universe/);
  assert.match(longName, /football YouTuber/);
  assert.match(longName, /Atletico Madrid/);
});

test('Atletico Universe profile uses the review title and description only', () => {
  const title = seo.creatorSeoTitle('Hashimi - Atletico Universe', 'Atletico Madrid', 'hashimi-atletico-universe');
  const description = seo.creatorSeoDescription({
    name: 'Hashimi - Atletico Universe',
    slug: 'hashimi-atletico-universe',
    team: 'Atletico Madrid',
    subscriber_count: 1110,
    description: 'Hashimi - Atletico Universe is a YouTube channel covering Atlético Madrid.',
  });
  assert.equal(title, 'Atletico Universe: Atletico Madrid YouTuber | FanReactionsFC');
  assert.equal(title.length, 60);
  assert.equal(description, "Watch Atletico Universe, Hashimi's Atletico Madrid fan YouTube channel: subscribers, recent videos and club rank on FanReactionsFC.");
  assert.equal(description.length, 131);

  const otherTitle = seo.creatorSeoTitle('Hashimi - Atletico Universe', 'Atletico Madrid', 'some-other-atletico-channel');
  assert.equal(otherTitle, 'Hashimi - Atletico Universe – Atletico Madrid football YouTuber');
  const otherDescription = seo.creatorSeoDescription({
    name: 'Harry Mansell',
    slug: 'harry-mansell',
    team: 'Wolves',
    subscriber_count: 120000,
    description: '',
  });
  assert.match(otherDescription, /Harry Mansell is a Wolves football YouTuber with 120\.0K subscribers/);
});

test('a missing bio, club, or subscriber count degrades without an empty sentence', () => {
  const bare = seo.creatorBioText({ name: 'Thumbaldinho', team: '', description: '   ', subscriber_count: 0 });
  assert.equal(bare, 'Thumbaldinho is a football YouTuber on FanReactionsFC.');
  assert.doesNotMatch(bare, /null|undefined|  YouTuber/);
  const meta = seo.creatorSeoDescription({ name: 'Thumbaldinho', team: null, description: null, subscriber_count: null });
  assert.equal(meta, bare);
  assert.ok(meta.length <= 155);
  assert.equal(seo.creatorClubName('Multi-Club / Other'), '');
  assert.equal(seo.creatorClubName(''), '');
  assert.equal(seo.creatorVideoId('not-an-id'), '');
  assert.equal(seo.creatorVideoId('P0ysolYevp8'), 'P0ysolYevp8');

  const bio = seo.creatorBioText({ name: 'Thogden', team: 'Liverpool', description: 'Liverpool watchalongs.', subscriber_count: 10 });
  assert.equal(bio, 'Liverpool watchalongs.');
});

test('creator prerender is indexable and shows bio, subs, video, and club hub', async () => {
  const { handler } = require('../netlify/functions/creator-og.js');
  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('team=eq')) return { ok: true, json: async () => [] };
    if (u.includes('frfc_streamers')) {
      return {
        ok: true,
        json: async () => [{
          name: 'Harry Mansell',
          slug: 'harry-mansell',
          team: 'Wolves',
          description: null,
          subscriber_count: 50000,
          channel_url: 'https://www.youtube.com/@harrymansell',
          latest_video_id: 'abcdefghijk',
          latest_video_title: 'Wolves watchalong',
          latest_video_views: 1200,
          latest_video_thumbnail: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg',
          featured_video_id: 'zzzzzzzzzzz',
        }],
      };
    }
    return { ok: true, json: async () => [] };
  };
  try {
    await withCwd(async () => {
      const res = await handler({ path: '/creators/harry-mansell' });
      assert.equal(res.statusCode, 200);
      assert.match(res.body, /<title>Harry Mansell – Wolves football YouTuber \| FanReactionsFC<\/title>/);
      assert.match(res.body, /<meta name="description" content="Harry Mansell is a Wolves football YouTuber with 50\.0K subscribers\. Watchalongs, match reactions and fan TV on FanReactionsFC\.">/);
      const desc = res.body.match(/<meta name="description" content="([^"]*)">/);
      assert.ok(desc);
      assert.ok(desc[1].length <= 155, desc[1].length);
      assert.match(res.body, /<h1 class="cp-hero-name">Harry Mansell/);
      assert.match(res.body, /Harry Mansell is a Wolves football YouTuber with 50\.0K subscribers\./);
      assert.match(res.body, /<div class="cp-stat-num">50\.0K/);
      assert.match(res.body, /href="\/clubs\/wolves"/);
      assert.match(res.body, /Best Wolves fan YouTubers/);
      assert.match(res.body, /Wolves watchalong/);
      assert.match(res.body, /watch\?v=abcdefghijk/);
      assert.match(res.body, /watch\?v=zzzzzzzzzzz/);
      assert.match(res.body, /canonical" id="canonicalLink" href="https:\/\/fanreactionsfc\.com\/creators\/harry-mansell"/);
      assert.doesNotMatch(res.body, /noindex/);
      assert.doesNotMatch(res.body, /null|undefined/);
      assert.doesNotMatch(res.body, /Atletico Universe: Atletico Madrid YouTuber/);
    });
  } finally {
    global.fetch = origFetch;
    if (prev === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('Atletico Universe prerender uses the review snippet and keeps the channel H1', async () => {
  const { handler } = require('../netlify/functions/creator-og.js');
  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('team=eq')) return { ok: true, json: async () => [] };
    if (u.includes('frfc_streamers')) {
      return {
        ok: true,
        json: async () => [{
          name: 'Hashimi - Atletico Universe',
          slug: 'hashimi-atletico-universe',
          team: 'Atletico Madrid',
          description: 'Hashimi - Atletico Universe is a YouTube channel covering Atlético Madrid.',
          subscriber_count: 1110,
          channel_url: 'https://www.youtube.com/@atletiuniverse',
        }],
      };
    }
    return { ok: true, json: async () => [] };
  };
  try {
    await withCwd(async () => {
      const res = await handler({ path: '/creators/hashimi-atletico-universe' });
      assert.equal(res.statusCode, 200);
      assert.match(res.body, /<title>Atletico Universe: Atletico Madrid YouTuber \| FanReactionsFC<\/title>/);
      assert.match(res.body, /<meta name="description" content="Watch Atletico Universe, Hashimi&#39;s Atletico Madrid fan YouTube channel: subscribers, recent videos and club rank on FanReactionsFC\.">/);
      assert.match(res.body, /<h1 class="cp-hero-name">Hashimi - Atletico Universe/);
      assert.match(res.body, /canonical" id="canonicalLink" href="https:\/\/fanreactionsfc\.com\/creators\/hashimi-atletico-universe"/);
    });
  } finally {
    global.fetch = origFetch;
    if (prev === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('a creator with no bio, club, or video still renders a sentence', async () => {
  const { handler } = require('../netlify/functions/creator-og.js');
  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (!u.includes('frfc_streamers')) return { ok: true, json: async () => [] };
    return {
      ok: true,
      json: async () => [{
        name: 'GjustJuve',
        slug: 'gjustjuve',
        team: null,
        description: '',
        subscriber_count: 0,
        latest_video_id: null,
      }],
    };
  };
  try {
    await withCwd(async () => {
      const res = await handler({ path: '/creators/gjustjuve' });
      assert.equal(res.statusCode, 200);
      assert.match(res.body, /<title>GjustJuve \| football YouTuber \| FanReactionsFC<\/title>/);
      assert.match(res.body, /GjustJuve is a football YouTuber on FanReactionsFC\./);
      assert.doesNotMatch(res.body, /Best  fan YouTubers|href="\/clubs\/null"|cp-stat-num/);
      assert.doesNotMatch(res.body, /noindex/);
    });
  } finally {
    global.fetch = origFetch;
    if (prev === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('a long bio is shortened onto the lead instead of being dropped', () => {
  const bio = 'Wolves watchalongs and match reactions from Molineux, with transfer talk and post-match analysis every week of the season and beyond.';
  const creator = {
    name: 'Harry Mansell',
    team: 'Wolves',
    subscriber_count: 120000,
    description: bio,
  };
  const lead = 'Harry Mansell is a Wolves football YouTuber with 120.0K subscribers.';
  const description = seo.creatorSeoDescription(creator);
  assert.ok((lead + ' ' + bio).length > seo.CREATOR_META_MAX);
  assert.ok(description.startsWith(lead + ' '), description);
  assert.notEqual(description, lead);
  assert.ok(description.endsWith('…'), description);
  assert.ok(description.length <= seo.CREATOR_META_MAX, description.length + ' ' + description);
  const snippet = description.slice(lead.length + 1, -1);
  assert.ok(snippet.length >= 20, snippet);
  assert.equal(bio.startsWith(snippet), true);
  const boundary = bio[snippet.length];
  assert.ok(boundary === undefined || /[\s.,;:–-]/.test(boundary), boundary);

  const same = seo.creatorSeoDescription({ ...creator, bio: creator.description, description: undefined });
  assert.equal(same, description);
});

test('the bio is left off only when the lead leaves no room for a snippet', () => {
  const name = 'X'.repeat(100);
  const bio = 'A long biography that would otherwise be worth showing on the profile.';
  const description = seo.creatorSeoDescription({
    name,
    team: 'Borussia Dortmund',
    subscriber_count: 1500000,
    description: bio,
  });
  assert.ok(description.length <= seo.CREATOR_META_MAX, description.length + ' ' + description);
  assert.equal(description.includes(bio.slice(0, 12)), false);
  assert.match(description, new RegExp('^' + name));
  assert.doesNotMatch(description, /…$/);
});

test('creator-og meta uses the shortened bio', async () => {
  const { handler } = require('../netlify/functions/creator-og.js');
  const prev = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  const bio = 'Wolves watchalongs and match reactions from Molineux, with transfer talk and post-match analysis every week of the season and beyond.';
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('team=eq')) return { ok: true, json: async () => [] };
    if (u.includes('frfc_streamers')) {
      return {
        ok: true,
        json: async () => [{
          name: 'Harry Mansell',
          slug: 'harry-mansell',
          team: 'Wolves',
          description: bio,
          subscriber_count: 120000,
        }],
      };
    }
    return { ok: true, json: async () => [] };
  };
  try {
    await withCwd(async () => {
      const res = await handler({ path: '/creators/harry-mansell' });
      const expected = seo.creatorSeoDescription({
        name: 'Harry Mansell',
        team: 'Wolves',
        subscriber_count: 120000,
        description: bio,
      });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.includes('<meta name="description" content="' + expected + '">'), true);
      assert.equal(res.body.includes('<meta property="og:description" content="' + expected + '">'), true);
      assert.match(res.body, /<p class="cp-hero-desc">[^<]*Molineux/);
      assert.ok(expected.length <= 155, expected.length);
      assert.notEqual(expected, 'Harry Mansell is a Wolves football YouTuber with 120.0K subscribers.');
    });
  } finally {
    global.fetch = origFetch;
    if (prev === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prev;
  }
});

test('app.js and creator-og.js both call creatorSeoDescription', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const og = fs.readFileSync(path.join(__dirname, '..', 'netlify', 'functions', 'creator-og.js'), 'utf8');
  assert.match(app, /creatorSeoDescription\(c\)/);
  assert.match(og, /creatorSeoDescription\((creator\)|Object\.assign\(\{\}, creator,)/);
});

test('the profile script is loaded before app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const seoAt = html.indexOf('/js/lib/creator-seo.js');
  const appAt = html.indexOf('/js/app.js');
  assert.ok(seoAt > 0 && appAt > seoAt);
});
