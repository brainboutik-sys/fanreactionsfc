/* Stream Builder Studio promotion on /become-a-creator. Used by app.js and
   netlify/functions/become-a-creator.js so both copies stay identical.
   Only claim what stream-builder.co.uk/studio states (checked Dec 2026). */

const STUDIO_PROMO_URL = 'https://www.stream-builder.co.uk/studio?referral=FanReactionsFC';

function studioPromoHTML() {
  return `
      <aside class="studio-promo" aria-labelledby="studio-promo-title">
        <div class="studio-promo-label">Advertisement · partner link</div>
        <h2 id="studio-promo-title">Paying for StreamYard? Level up with Stream Builder Studio</h2>
        <p>If your monthly subscription goes on a browser studio for your football watchalongs, look at Stream Builder Studio before you renew. It covers the studio essentials and adds graphics built for matchday.</p>
        <img src="/img/promo/stream-builder-studio-c269163c9aa6.webp" width="1200" height="619" alt="Stream Builder Studio running a watchalong with a scoreboard, lineups, league table and news ticker">
        <ul>
          <li>Guests join with a link, with no account and nothing to install</li>
          <li>Bring several guests on stage and keep others waiting backstage</li>
          <li>Share your screen and drop in sponsor logos, graphics or slides</li>
          <li>Schedule, go live and record to YouTube from one place</li>
          <li>With the overlay, a premium upgrade: scoreboard, lineups, league table and live chat that react as you run the show</li>
        </ul>
        <p class="studio-promo-check"><strong>Check before you switch:</strong> Stream Builder's Studio page describes streaming to YouTube. If you stream to several platforms at once, or rely on other StreamYard features such as local recording, confirm them with Stream Builder first. Pricing is on request.</p>
        <a class="btn btn-primary btn-pill" href="${STUDIO_PROMO_URL}" target="_blank" rel="sponsored noopener" data-frfc-promo="become_creator_studio">Ask about Stream Builder Studio</a>
        <p class="studio-promo-note">StreamYard is a trademark of its owner and is not connected with this offer.</p>
      </aside>`;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { studioPromoHTML, STUDIO_PROMO_URL };
}
