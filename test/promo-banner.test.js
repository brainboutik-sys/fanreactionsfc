const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { promoStatus, pickPromo, promoSafeHref, promoSlotHTML } = require('../js/lib/promo.js');

const now = Date.parse('2026-12-16T12:00:00Z');
const row = (extra) => Object.assign({ is_active: true, priority: 0, created_at: '2026-12-01T00:00:00Z', image_url: 'https://x.test/a.png', alt_text: 'A' }, extra);

test('only running banners are picked, by priority then newest', () => {
  assert.equal(promoStatus(row({ is_active: false }), now), 'off');
  assert.equal(promoStatus(row({ starts_at: '2026-12-17T00:00:00Z' }), now), 'scheduled');
  assert.equal(promoStatus(row({ ends_at: '2026-12-16T12:00:00Z' }), now), 'ended');
  const picked = pickPromo([
    row({ id: 'off', is_active: false, priority: 9 }),
    row({ id: 'old', priority: 1 }),
    row({ id: 'new', priority: 1, created_at: '2026-12-10T00:00:00Z' }),
    row({ id: 'low' }),
  ], now);
  assert.equal(picked.id, 'new');
  assert.equal(pickPromo([], now), null);
});

test('only http(s) and site paths are linked', () => {
  for (const bad of ['javascript:alert(1)', '//evil.test', '/\\evil.test', 'data:text/html,x', '']) assert.equal(promoSafeHref(bad), '', bad);
  assert.equal(promoSafeHref('/contact'), '/contact');
  assert.equal(promoSafeHref('https://a.test/'), 'https://a.test/');
});

test('a banner is labelled and escaped; no banner shows the placeholder', () => {
  const html = promoSlotHTML(row({ alt_text: '"><script>', link_url: 'https://a.test/' }));
  assert.match(html, /Advertisement/);
  assert.match(html, /rel="sponsored noopener"/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /data-frfc-promo="home_banner"/);
  assert.match(promoSlotHTML(null), /Advertise here/);
  assert.doesNotMatch(promoSlotHTML(null), /data-frfc-promo/);
});

test('index.html loads the helper before app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('/js/lib/promo.js') > 0 && html.indexOf('/js/lib/promo.js') < html.indexOf('/js/app.js'));
});
