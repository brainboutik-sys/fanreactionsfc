// Server-renders /terms. The route used to rewrite to index.html, so
// crawlers received the homepage title, canonical, and "Loading..." shell.
// The SPA still hydrates #app via renderTermsOfService() in js/app.js.
// Keep the body in sync with that function. Legal wording is for Vincent
// to review before it is treated as final.

const fs = require('fs');
const path = require('path');

const SITE_URL = 'https://fanreactionsfc.com';
const LAST_UPDATED = 'November 13, 2026';

let indexHtmlCache = null;
function readIndexHtml() {
  if (indexHtmlCache) return indexHtmlCache;
  const candidates = [
    path.join(process.cwd(), 'index.html'),
    path.join(__dirname, '..', '..', 'index.html'),
    path.join(__dirname, '..', '..', '..', 'index.html'),
  ];
  for (const p of candidates) {
    try {
      indexHtmlCache = fs.readFileSync(p, 'utf8');
      return indexHtmlCache;
    } catch {}
  }
  return null;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function eventPathname(event) {
  if (event && event.rawUrl) {
    try { return new URL(event.rawUrl).pathname; } catch {}
  }
  return (event && event.path) || '';
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/[<\u2028\u2029]/g, function (ch) {
    if (ch === '<') return '\\u003c';
    if (ch === '\u2028') return '\\u2028';
    return '\\u2029';
  });
}

function applyPage(html, { title, description, url, bodyHtml, jsonLd }) {
  let out = html;
  out = out.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`);
  out = out.replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(description)}">`);
  out = out.replace(/<meta property="og:title"[^>]*>/, () => `<meta property="og:title" content="${esc(title)}">`);
  out = out.replace(/<meta name="twitter:title"[^>]*>/, () => `<meta name="twitter:title" content="${esc(title)}">`);
  out = out.replace(/<meta property="og:description"[^>]*>/, () => `<meta property="og:description" content="${esc(description)}">`);
  out = out.replace(/<meta property="og:url"[^>]*>/, () => `<meta property="og:url" content="${esc(url)}">`);
  out = out.replace(/<link rel="canonical"[^>]*>/, () => `<link rel="canonical" id="canonicalLink" href="${esc(url)}">`);
  out = out.replace(/<main id="app">[\s\S]*?<\/main>/, () => `<main id="app">${bodyHtml}</main>`);
  if (jsonLd) {
    out = out.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, () => `<script type="application/ld+json">${jsonForScript(jsonLd)}</script>`);
  }
  return out;
}

function ssrFooter() {
  return `
    <footer class="site-footer">
      <div class="container">
        <div class="footer-grid">
          <div class="footer-col">
            <h4>Browse</h4>
            <a href="/discover">Discover Creators</a>
            <a href="/rankings">Rankings</a>
            <a href="/news">News</a>
          </div>
          <div class="footer-col">
            <h4>Legal</h4>
            <a href="/privacy">Privacy Policy</a>
            <a href="/cookies">Cookie Policy</a>
            <a href="/contact">Contact</a>
          </div>
        </div>
      </div>
    </footer>`;
}

const BODY = `
    <p>These terms govern your use of fanreactionsfc.com. By using the site, you agree to them.</p>

    <h2>1. What FanReactionsFC is</h2>
    <p>FanReactionsFC is a community-curated directory of football YouTube creators. We aggregate publicly available information (channel names, subscriber counts, video links) and let users rate, favourite, and discover creators. We are not affiliated with YouTube, Google, or the clubs/leagues referenced on the site.</p>

    <h2>2. Accounts</h2>
    <p>You may sign in with Google to unlock features like favourites, Streamwall, and Creator Battle voting. You're responsible for keeping your account secure and for activity under it.</p>

    <h2>3. Acceptable use</h2>
    <p>You agree not to: submit false or defamatory creator reports/claims; attempt to manipulate rankings, votes, or battle results; scrape or bulk-extract site data; upload unlawful, infringing, or abusive content via forms; or interfere with the site's operation.</p>

    <h2>4. Creator claims and content</h2>
    <p>Creators may claim their own profile. We may verify claims and remove or edit listings at our discretion, including in response to a valid report. Video content embedded on the site remains the property of its original creator/YouTube and is not hosted by us.</p>

    <h2>5. Disclaimers</h2>
    <p>The site is provided "as is". Live status, rankings, and fixture-based alerts are best-effort and may be inaccurate or delayed (e.g. due to third-party API or YouTube API limits). We don't guarantee uninterrupted availability.</p>

    <h2>6. Limitation of liability</h2>
    <p>To the extent permitted by law, FanReactionsFC is not liable for indirect or consequential damages arising from your use of the site.</p>

    <h2>7. Verified creator tier</h2>
    <p>Verified is an optional paid subscription for creators, currently CHF 4 per month. Verified creators are pinned on their club page, listed first on Streamwall when they are live, and get a shareable monthly stats card.</p>
    <p>Payment is taken by Stripe on its own checkout page. The subscription renews every month until you cancel, and we switch on Verified status automatically when Stripe confirms your payment.</p>
    <p>You can cancel at any time from Manage subscription on your account settings page, which opens the Stripe customer portal. If you need help, email <a href="mailto:admin@fanreactionsfc.com">admin@fanreactionsfc.com</a>. Cancelling stops future renewals, and Verified status stays on until the end of the period you have already paid for. Payments are not refunded, except where the law requires otherwise.</p>
    <p>Verified is a paid listing feature, not an endorsement of a creator's content. We may remove Verified status, and cancel the subscription, if a profile is claimed falsely or the site is misused.</p>

    <h2>8. Changes</h2>
    <p>We may update these terms as the site evolves; the "Last updated" date above reflects the current version.</p>

    <h2>9. Contact</h2>
    <p><a href="mailto:admin@fanreactionsfc.com">admin@fanreactionsfc.com</a></p>

    <p class="legal-disclaimer">This page is provided for transparency and is not a substitute for legal advice.</p>
`;

exports.handler = async (event) => {
  const html = readIndexHtml();
  if (!html) {
    return { statusCode: 500, headers: { 'Content-Type': 'text/plain' }, body: 'index.html not available' };
  }

  const reqPath = eventPathname(event);
  if (reqPath === '/terms/') {
    return {
      statusCode: 301,
      headers: { Location: SITE_URL + '/terms', 'Cache-Control': 'public, max-age=86400' },
      body: '',
    };
  }

  const title = 'Terms of Service | FanReactionsFC';
  const description = 'The terms that govern your use of FanReactionsFC.';
  const url = SITE_URL + '/terms';
  const bodyHtml = `
    <div class="page-hero">
      <div class="container">
        <div class="page-hero-inner">
          <div class="page-hero-text">
            <div class="page-hero-eyebrow">Legal</div>
            <h1 class="page-hero-title">Terms of Service</h1>
            <p class="page-hero-subtitle">Last updated ${LAST_UPDATED}</p>
          </div>
        </div>
      </div>
    </div>
    <div class="container section">
      <div class="legal-content">${BODY}</div>
    </div>
    ${ssrFooter()}`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: title,
        description,
        isPartOf: { '@id': SITE_URL + '/#website' },
      },
    ],
  };

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
      'Netlify-CDN-Cache-Control': 'public, s-maxage=300',
    },
    body: applyPage(html, { title, description, url, bodyHtml, jsonLd }),
  };
};
