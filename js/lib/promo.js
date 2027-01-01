/* Homepage banner slot. Shared by the homepage (app.js) and the admin page. */

// The table policy also lets a banner manager read switched-off rows, so the
// homepage must apply the running window itself.
function promoStatus(row, now) {
  const t = typeof now === 'number' ? now : Date.now();
  if (!row.is_active) return 'off';
  if (row.starts_at && Date.parse(row.starts_at) > t) return 'scheduled';
  if (row.ends_at && Date.parse(row.ends_at) <= t) return 'ended';
  return 'running';
}

// Highest priority wins; the newest one breaks a tie.
function pickPromo(rows, now) {
  return (rows || [])
    .filter(r => promoStatus(r, now) === 'running')
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
}

// http(s) or a path on this site. Anything else is dropped.
function promoSafeHref(url) {
  const u = String(url || '').trim();
  return /^https?:\/\//i.test(u) || /^\/(?![\/\\])/.test(u) ? u : '';
}

function promoEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// null shows the placeholder that invites advertisers.
function firstPartyPromoUrl(url) {
  const raw = String(url || '');
  const m = raw.match(/\/storage\/v1\/object\/public\/promos\/([a-zA-Z0-9._-]+)/);
  return m ? '/promo-images/' + m[1] : raw;
}

function promoSlotHTML(promo) {
  if (!promo) {
    return '<a href="/contact" class="promo-frame promo-placeholder" onclick="event.preventDefault();navigate(\'/contact\')">' +
      '<strong>Advertise here</strong><span>Reach football fans on FanReactionsFC. Get in touch.</span></a>';
  }
  const href = promoSafeHref(promo.link_url);
  const external = /^https?:/i.test(href);
  const picture = '<picture>' +
    (promo.mobile_image_url ? '<source media="(max-width:600px)" srcset="' + promoEsc(firstPartyPromoUrl(promo.mobile_image_url)) + '">' : '') +
    '<img src="' + promoEsc(firstPartyPromoUrl(promo.image_url)) + '" alt="' + promoEsc(promo.alt_text) + '"></picture>';
  const cls = 'promo-frame' + (promo.mobile_image_url ? ' promo-has-mobile' : '');
  const bannerId = typeof promo.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(promo.id)
    ? promo.id
    : '';
  const track = ' data-frfc-promo="home_banner"' + (bannerId ? ' data-frfc-promo-id="' + promoEsc(bannerId) + '"' : '');
  const frame = href
    ? '<a href="' + promoEsc(href) + '" class="' + cls + '"' + track + (external ? ' target="_blank" rel="sponsored noopener"' : '') + '>' + picture + '</a>'
    : '<div class="' + cls + '">' + picture + '</div>';
  return '<div class="promo-label">Advertisement</div>' + frame;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { promoStatus, pickPromo, promoSafeHref, promoSlotHTML, firstPartyPromoUrl };
}
