const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('privacy discloses click records and their 90-day retention in both copies', () => {
  for (const file of ['js/app.js', 'netlify/functions/privacy.js']) {
    const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(text.includes('Click records: the creator'), file);
    assert.ok(text.includes('Click records: the creator, the kind of link (such as channel, watch live or a promotional banner), the club, the site page and the time. They hold no IP address, device details, cookie or account ID'), file);
    assert.ok(text.includes('When you click a link to a creator or a promotional banner'), file);
    assert.ok(text.includes('To see which creators, banners and pages get clicked'), file);
    assert.ok(text.includes('Click records are deleted after 90 days.'), file);
  }
});
