// Server-renders /contact so the sitemap URL is a real contact page, not
// the homepage shell. /contact used to rewrite to index.html, whose title,
// H1, and canonical are the homepage. Semrush then counted that sitemap
// URL as an incorrect page (same content as /). The SPA still hydrates
// #app via renderContact() in js/app.js. Keep the form fields in sync
// with that function.

const fs = require('fs');
const path = require('path');

const SITE_URL = 'https://fanreactionsfc.com';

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
          <div>
            <div class="footer-brand"><picture><source srcset="/img/logo-wide.6b09d9e11706.webp" type="image/webp"><img src="/img/logo-wide.93482c78bb94.png" alt="FanReactionsFC" class="footer-logo"></picture></div>
            <div class="footer-desc">The definitive database of football YouTubers across Europe's top leagues.</div>
          </div>
          <div class="footer-col">
            <h4>Browse</h4>
            <a href="/discover">Discover Creators</a>
            <a href="/rankings">Rankings</a>
            <a href="/news">News</a>
            <a href="/become-a-creator">Become a Creator</a>
          </div>
        </div>
      </div>
    </footer>`;
}

function siteGraph() {
  return [
    {
      '@type': 'Organization',
      '@id': SITE_URL + '/#organization',
      name: 'FanReactionsFC',
      url: SITE_URL,
      logo: SITE_URL + '/img/logo-wide.93482c78bb94.png',
      sameAs: [
        'https://www.youtube.com/@fanreactionsfc',
        'https://x.com/fanreactionsfc',
        'https://www.instagram.com/fanreactionsfc/',
      ],
    },
    {
      '@type': 'WebSite',
      '@id': SITE_URL + '/#website',
      name: 'FanReactionsFC',
      url: SITE_URL,
      publisher: { '@id': SITE_URL + '/#organization' },
    },
  ];
}

exports.handler = async (event) => {
  const html = readIndexHtml();
  if (!html) {
    return { statusCode: 500, headers: { 'Content-Type': 'text/plain' }, body: 'index.html not available' };
  }

  const reqPath = eventPathname(event);
  if (reqPath === '/contact/') {
    return {
      statusCode: 301,
      headers: { Location: SITE_URL + '/contact', 'Cache-Control': 'public, max-age=86400' },
      body: '',
    };
  }

  const title = 'Contact Us | FanReactionsFC';
  const description = 'Get in touch with the FanReactionsFC team — questions, feedback, or partnership inquiries.';
  const url = SITE_URL + '/contact';

  const bodyHtml = `
    <div class="page-hero">
      <div class="container">
        <div class="page-hero-inner">
          <div class="page-hero-text">
            <div class="page-hero-eyebrow">Get in touch</div>
            <h1 class="page-hero-title">Contact Us</h1>
            <p class="page-hero-subtitle">Questions, feedback, partnership inquiries — we read every message.</p>
          </div>
        </div>
      </div>
    </div>
    <div class="container container-narrow section">
      <div id="contactForm">
        <div class="sc-card" style="margin-bottom:0">
          <div class="sc-head"><div class="sc-head-title">Send a message</div></div>
          <div class="sc-body">
            <div style="margin-bottom:14px">
              <label class="field-label" for="ct_name">Your Name</label>
              <input type="text" id="ct_name" class="admin-form-input" placeholder="Jane Smith">
            </div>
            <div style="margin-bottom:14px">
              <label class="field-label" for="ct_email">Your Email</label>
              <input type="email" id="ct_email" class="admin-form-input" placeholder="jane@example.com">
            </div>
            <div style="margin-bottom:14px">
              <label class="field-label" for="ct_subject">Subject</label>
              <input type="text" id="ct_subject" class="admin-form-input" placeholder="What's this about?">
            </div>
            <div style="margin-bottom:14px">
              <label class="field-label" for="ct_message">Message</label>
              <textarea id="ct_message" class="admin-form-input" rows="6" placeholder="Tell us more..." style="resize:vertical"></textarea>
            </div>
            <button class="btn btn-primary btn-block btn-lg" type="button" onclick="submitContact()">Send Message</button>
            <div style="text-align:center;margin-top:10px;font-size:var(--fs-xs);color:var(--text-muted)">We'll only use this to reply to you — see our <a href="/privacy">Privacy Policy</a>.</div>
            <div id="contactMsg" style="text-align:center;margin-top:12px;font-size:var(--fs-base)"></div>
          </div>
        </div>
      </div>
    </div>
    ${ssrFooter()}`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': siteGraph().concat([
      {
        '@type': 'ContactPage',
        '@id': url,
        url,
        name: title,
        description,
        isPartOf: { '@id': SITE_URL + '/#website' },
      },
    ]),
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
