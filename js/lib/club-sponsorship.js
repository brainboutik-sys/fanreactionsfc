/* FanReactionsFC — sponsored featured creator on a club hub.
   Loaded before app.js. Netlify prerenders cannot require this file;
   the same functions are duplicated in netlify/functions/club-og.js.
   Keep the copies in sync.

   FEATURED_SLOT_ENABLED defaults off. app.js and club-og.js both check
   featuredSlotEnabled() before any sponsorship fetch or slot/CTA markup.
   A club has zero or one row. The card is shown only while the window
   is active: starts_at is null or <= now, and ends_at is null or > now.
   The slot never carries a rank and never removes or reorders anyone.
   The paid creator stays in the organic list at the same index.
   Fulfilment is manual. There is no Stripe webhook. */

// Off until this constant is set true in this file and in club-og.js.
const FEATURED_SLOT_ENABLED = false;

// The only price string. The buy CTA interpolates this constant.
const FEATURED_SLOT_PRICE = 'CHF 5 / week';

// Not a Payment Link. Replace both copies with the https URL Vincent
// creates, or set env FEATURED_SLOT_PAYMENT_LINK to that URL. The CTA
// stays hidden while the value is empty or still this placeholder.
const FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER = 'TODO_REPLACE_WITH_FEATURED_SLOT_PAYMENT_LINK';
const FEATURED_SLOT_PAYMENT_LINK = FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER;

function isSponsorshipActive(row, now) {
  if (!row || !row.creator_id) return false;
  const t = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (Number.isNaN(t)) return false;
  if (row.starts_at) {
    const start = new Date(row.starts_at).getTime();
    if (Number.isNaN(start) || start > t) return false;
  }
  if (row.ends_at) {
    const end = new Date(row.ends_at).getTime();
    if (Number.isNaN(end) || end <= t) return false;
  }
  return true;
}

function sponsorshipEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sponsorshipSlug(name, slug) {
  const ready = String(slug || '').trim();
  if (ready) return ready;
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function sponsorshipBlurb(description) {
  const text = String(description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const sentenceMatch = text.match(/^.*?[.!?](\s|$)/);
  const sentence = (sentenceMatch ? sentenceMatch[0] : text).trim();
  if (sentence.length <= 180) return sentence;
  const clipped = sentence.slice(0, 177);
  const lastSpace = clipped.lastIndexOf(' ');
  return ((lastSpace > 80 ? clipped.slice(0, lastSpace) : clipped).trim()) + '…';
}

function sponsorshipSubs(n) {
  n = Number(n) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function sponsorshipHttpUrl(url) {
  const value = String(url || '').trim();
  if (!/^https?:\/\//i.test(value)) return '';
  return value;
}

function sponsorshipInitials(name) {
  return (String(name || '?').trim().split(/\s+/).map(w => w[0]).join('').substring(0, 2) || '?').toUpperCase();
}

// Unset env follows the constant (off). 1/true/on turns the slot on.
// 0/false/off forces it off. The browser calls this with no env.
function featuredSlotEnabled(env) {
  const source = env || {};
  if (source.FEATURED_SLOT_ENABLED != null && String(source.FEATURED_SLOT_ENABLED).trim() !== '') {
    const value = String(source.FEATURED_SLOT_ENABLED).trim().toLowerCase();
    if (value === '0' || value === 'false' || value === 'off' || value === 'no') return false;
    if (value === '1' || value === 'true' || value === 'on' || value === 'yes') return true;
  }
  return FEATURED_SLOT_ENABLED;
}

// Env wins when it is set. A blank env falls through to the constant.
// Empty, non-http, and the placeholder all hide the buy CTA.
function featuredPaymentHref(source) {
  const env = source && typeof source === 'object' ? source : {};
  const fromEnv = env.FEATURED_SLOT_PAYMENT_LINK != null ? String(env.FEATURED_SLOT_PAYMENT_LINK).trim() : '';
  const value = fromEnv || String(FEATURED_SLOT_PAYMENT_LINK || '').trim();
  if (!value || value === FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER) return '';
  if (!/^https?:\/\//i.test(value)) return '';
  return value;
}

// `sponsored` is accepted and ignored. The paid row must not drop or reorder anyone.
function organicCreators(sorted, sponsored) {
  if (sponsored && !Array.isArray(sorted)) return [];
  return Array.isArray(sorted) ? sorted.slice() : [];
}

function featuredBuyCtaHtml(clubName, source) {
  const href = featuredPaymentHref(source);
  if (!clubName || !href) return '';
  return `<p class="featured-buy"><a class="featured-buy-link" href="${sponsorshipEscape(href)}" data-frfc-link="featured_buy" data-frfc-club="${sponsorshipEscape(clubName)}">Feature your channel here</a> <span class="featured-buy-price">${sponsorshipEscape(FEATURED_SLOT_PRICE)}</span></p>`;
}

// Visible "Sponsored" and "Featured" labels. No rank, no vote, no rating.
// Every anchor uses rel="sponsored noopener" and data-frfc-link="featured".
// Not an h2 — the organic list owns the ranking.
function sponsoredSlotHtml(clubName, creator, liveCta) {
  const name = creator && creator.name ? String(creator.name) : '';
  if (!clubName || !name) return '';
  const subs = creator.subscriberCount != null ? creator.subscriberCount : creator.subscriber_count;
  const slug = sponsorshipSlug(name, creator.slug);
  const profile = slug ? '/creators/' + encodeURIComponent(slug).replace(/%2F/gi, '') : '';
  const channel = sponsorshipHttpUrl(creator.channel || creator.channel_url);
  const useLive = !!(liveCta && liveCta.linkType === 'live_hub' && sponsorshipHttpUrl(liveCta.href));
  const youtube = useLive ? sponsorshipHttpUrl(liveCta.href) : channel;
  const youtubeLabel = useLive ? 'Watch live' : 'Watch on YouTube';
  const avatar = sponsorshipHttpUrl(creator.avatar || creator.avatar_url);
  const blurb = sponsorshipBlurb(creator.description);
  const alt = name + ' – ' + clubName + ' fan YouTuber';
  const portrait = avatar
    ? `<img class="sponsored-slot-avatar" src="${sponsorshipEscape(avatar)}" alt="${sponsorshipEscape(alt)}" loading="lazy">`
    : `<div class="sponsored-slot-fallback" aria-hidden="true">${sponsorshipEscape(sponsorshipInitials(name))}</div>`;
  const subsLine = Number(subs) > 0
    ? `<p class="sponsored-slot-subs">${sponsorshipEscape(sponsorshipSubs(subs))} subscribers</p>`
    : '';
  const blurbLine = blurb ? `<p class="sponsored-slot-blurb">${sponsorshipEscape(blurb)}</p>` : '';
  const track = slug
    ? ` data-frfc-link="featured" data-frfc-creator="${sponsorshipEscape(slug)}" data-frfc-club="${sponsorshipEscape(clubName)}"`
    : '';
  const youtubeLink = youtube
    ? `<a class="sponsored-slot-yt" href="${sponsorshipEscape(youtube)}" target="_blank" rel="sponsored noopener"${track}>${youtubeLabel}</a>`
    : '';
  return `<section class="sponsored-slot" aria-label="Sponsored">
  <div class="sponsored-slot-labels">
    <span class="sponsored-badge">Sponsored</span>
    <span class="sponsored-badge sponsored-badge-featured">Featured</span>
  </div>
  <p class="sponsored-slot-heading">Sponsored: Featured ${sponsorshipEscape(clubName)} creator</p>
  <div class="sponsored-slot-body">
    ${portrait}
    <div class="sponsored-slot-copy">
      ${profile ? `<a class="sponsored-slot-name" href="${sponsorshipEscape(profile)}" rel="sponsored noopener"${track}>${sponsorshipEscape(name)}</a>` : `<span class="sponsored-slot-name">${sponsorshipEscape(name)}</span>`}
      ${subsLine}
      ${blurbLine}
      ${youtubeLink}
    </div>
  </div>
</section>`;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isSponsorshipActive,
    sponsoredSlotHtml,
    featuredSlotEnabled,
    featuredPaymentHref,
    featuredBuyCtaHtml,
    organicCreators,
    FEATURED_SLOT_ENABLED,
    FEATURED_SLOT_PRICE,
    FEATURED_SLOT_PAYMENT_LINK,
    FEATURED_SLOT_PAYMENT_LINK_PLACEHOLDER,
  };
}
