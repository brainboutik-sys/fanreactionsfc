/* Creator profile titles, descriptions, and the bio fallback.
   The profile page and netlify/functions/creator-og.js both use this.

   Columns on frfc_streamers:
   - bio: description
   - club link: team (display name; empty and "Multi-Club / Other" are not a club hub name)
   - subscriber count: subscriber_count
   - latest video: latest_video_id, latest_video_title, latest_video_date,
     latest_video_thumbnail, latest_video_views
   - pinned video: featured_video_id
   frfc_videos has no title, so the profile does not read it. */

const CREATOR_TITLE_MAX = 60;
const CREATOR_META_MAX = 155;

// Review snippet for /creators/hashimi-atletico-universe only.
// Other creator titles and descriptions stay on the shared template.
const ATLETICO_UNIVERSE_SLUG = 'hashimi-atletico-universe';
const ATLETICO_UNIVERSE_TITLE = 'Atletico Universe: Atletico Madrid YouTuber | FanReactionsFC';
const ATLETICO_UNIVERSE_DESCRIPTION = "Watch Atletico Universe, Hashimi's Atletico Madrid fan YouTube channel: subscribers, recent videos and club rank on FanReactionsFC.";

function creatorSeoSlug(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function isAtleticoUniverseProfile(slug) {
  return creatorSeoSlug(slug) === ATLETICO_UNIVERSE_SLUG;
}

function creatorClubName(team) {
  const club = String(team || '').replace(/\s+/g, ' ').trim();
  if (!club || club === 'Multi-Club / Other') return '';
  return club;
}

function creatorClip(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, Math.max(0, max));
  const sp = cut.lastIndexOf(' ');
  const out = (sp > 40 ? cut.slice(0, sp) : cut).replace(/[.,;:–\-]+$/, '').trim();
  return out || t.slice(0, max).trim();
}

function creatorFormatCount(n) {
  n = Number(n) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function creatorSubsLabel(creator) {
  if (!creator) return '';
  const raw = creator.subscriber_count != null ? creator.subscriber_count : creator.subscriberCount;
  const n = Number(raw) || 0;
  return n > 0 ? creatorFormatCount(n) : '';
}

function creatorSeoTitle(name, team, slug) {
  if (isAtleticoUniverseProfile(slug)) return ATLETICO_UNIVERSE_TITLE;
  const who = String(name || '').replace(/\s+/g, ' ').trim() || 'Football YouTuber';
  const club = creatorClubName(team);
  const branded = club
    ? who + ' – ' + club + ' football YouTuber | FanReactionsFC'
    : who + ' | football YouTuber | FanReactionsFC';
  if (branded.length <= CREATOR_TITLE_MAX) return branded;
  // Keep the name, club, and "football YouTuber" together. Drop the brand
  // before any of those, even when a long channel name passes 60.
  return club
    ? who + ' – ' + club + ' football YouTuber'
    : who + ' | football YouTuber';
}

function creatorArticle(word) {
  return /^[aeiou]/i.test(String(word || '')) ? 'an' : 'a';
}

function creatorLead(creator) {
  const name = String((creator && creator.name) || 'This channel').replace(/\s+/g, ' ').trim();
  const club = creatorClubName(creator && (creator.team || creator.club));
  const subs = creatorSubsLabel(creator);
  if (club) {
    return name + ' is ' + creatorArticle(club) + ' ' + club + ' football YouTuber' + (subs ? ' with ' + subs + ' subscribers' : '') + '.';
  }
  return name + ' is a football YouTuber' + (subs ? ' with ' + subs + ' subscribers' : '') + ' on FanReactionsFC.';
}

// A snippet shorter than this is not worth appending. Fall back to the lead.
const CREATOR_BIO_SNIPPET_MIN = 20;

function creatorShortenBio(bio, room) {
  if (bio.length <= room) return bio;
  const ellipsis = '…';
  if (room < CREATOR_BIO_SNIPPET_MIN + ellipsis.length) return '';
  const cut = bio.slice(0, room - ellipsis.length);
  const sp = cut.lastIndexOf(' ');
  if (sp < CREATOR_BIO_SNIPPET_MIN) return '';
  const out = cut.slice(0, sp).replace(/[.,;:–\-]+$/, '').trim();
  if (out.length < CREATOR_BIO_SNIPPET_MIN) return '';
  return out + ellipsis;
}

function creatorSeoDescription(creator) {
  if (isAtleticoUniverseProfile(creator && creator.slug)) return ATLETICO_UNIVERSE_DESCRIPTION;
  const lead = creatorLead(creator);
  const club = creatorClubName(creator && (creator.team || creator.club));
  const bio = String((creator && (creator.description || creator.bio)) || '').replace(/\s+/g, ' ').trim();
  if (!bio) {
    const tail = club ? ' Watchalongs, match reactions and fan TV on FanReactionsFC.' : '';
    return creatorClip(lead + tail, CREATOR_META_MAX);
  }
  const combo = lead + ' ' + bio;
  if (combo.length <= CREATOR_META_MAX) return combo;
  const room = CREATOR_META_MAX - lead.length - 1;
  const snippet = room > 0 ? creatorShortenBio(bio, room) : '';
  if (snippet) return lead + ' ' + snippet;
  if (lead.length <= CREATOR_META_MAX) return lead;
  return creatorClip(lead, CREATOR_META_MAX);
}

function creatorBioText(creator) {
  const bio = String((creator && (creator.description || creator.bio)) || '').replace(/\s+/g, ' ').trim();
  if (bio) return bio;
  return creatorLead(creator);
}

function creatorVideoId(id) {
  const v = String(id || '').trim();
  return /^[A-Za-z0-9_-]{11}$/.test(v) ? v : '';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CREATOR_TITLE_MAX: CREATOR_TITLE_MAX,
    CREATOR_META_MAX: CREATOR_META_MAX,
    ATLETICO_UNIVERSE_SLUG: ATLETICO_UNIVERSE_SLUG,
    ATLETICO_UNIVERSE_TITLE: ATLETICO_UNIVERSE_TITLE,
    ATLETICO_UNIVERSE_DESCRIPTION: ATLETICO_UNIVERSE_DESCRIPTION,
    creatorClubName: creatorClubName,
    creatorClip: creatorClip,
    creatorSeoTitle: creatorSeoTitle,
    creatorSeoDescription: creatorSeoDescription,
    creatorBioText: creatorBioText,
    creatorVideoId: creatorVideoId,
    creatorSubsLabel: creatorSubsLabel,
  };
}
