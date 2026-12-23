const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { studioPromoHTML } = require('../js/lib/studio-promo.js');
const root = path.join(__dirname, '..');

test('the studio promotion is disclosed, sponsored and its image exists', () => {
  const html = studioPromoHTML();
  assert.match(html, /Advertisement · partner link/);
  assert.match(html, /rel="sponsored noopener"/);
  assert.match(html, /referral=FanReactionsFC/);
  assert.match(html, /data-frfc-promo="become_creator_studio"/);
  assert.ok(fs.existsSync(path.join(root, html.match(/<img src="\/([^"]+)"/)[1])));
});

test('both copies of /become-a-creator include it', () => {
  for (const file of ['js/app.js', 'netlify/functions/become-a-creator.js']) {
    assert.ok(fs.readFileSync(path.join(root, file), 'utf8').includes('${studioPromoHTML()}'), file);
  }
});

test('it sits between the channel-growth tips and the FAQ', () => {
  for (const file of ['js/app.js', 'netlify/functions/become-a-creator.js']) {
    const page = fs.readFileSync(path.join(root, file), 'utf8');
    const at = page.indexOf('${studioPromoHTML()}');
    assert.ok(page.indexOf('id="tut-tips">') < at && at < page.indexOf('id="tut-faq">'), file);
  }
});
