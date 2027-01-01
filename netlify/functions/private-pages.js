// /account and /admin are signed-in SPA screens. Auth lives in the
// browser (Supabase session in localStorage). A document GET never
// carries that session, and this site does not set an auth cookie, so
// the function cannot tell a signed-in visitor from an anonymous one.
// Every GET therefore returns 401 with the same noindex SPA shell the
// client already boots. Browsers still run the scripts: a signed-in
// visitor's session is read from localStorage and renderAccount() /
// renderAdmin() replace #app exactly as before. Anonymous visitors get
// HTTP 401, and the shell opens the existing sign-in modal. No
// WWW-Authenticate header, so browsers do not show a native login prompt.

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

// Public index.html does not load the admin YouTube sync patch. /admin
// and /account do, ahead of app.js, so a full page load has the helpers
// before the SPA boots. Fingerprinted app.js is /assets/js/app.<hash>.js.
function injectAdminSyncPatch(html) {
  if (html.includes('admin-sync-patch.js')) return html;
  const tag = '  <script src="/js/lib/admin-sync-patch.js" defer></script>\n';
  const re = /<script\s+src="[^"]*\/app(?:\.[a-f0-9]{12})?\.js"[^>]*>\s*<\/script>/;
  if (!re.test(html)) return html;
  return html.replace(re, (match) => tag + match);
}

function applyPage(html, { title, description, url, bodyHtml }) {
  let out = html;
  out = out.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`);
  out = out.replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(description)}">`);
  out = out.replace(/<meta property="og:title"[^>]*>/, () => `<meta property="og:title" content="${esc(title)}">`);
  out = out.replace(/<meta name="twitter:title"[^>]*>/, () => `<meta name="twitter:title" content="${esc(title)}">`);
  out = out.replace(/<meta property="og:description"[^>]*>/, () => `<meta property="og:description" content="${esc(description)}">`);
  out = out.replace(/<meta property="og:url"[^>]*>/, () => `<meta property="og:url" content="${esc(url)}">`);
  if (!out.includes('name="robots"')) {
    out = out.replace('<head>', '<head>\n  <meta name="robots" content="noindex, nofollow">');
  }
  out = out.replace(/<link rel="canonical"[^>]*>/, () => `<link rel="canonical" id="canonicalLink" href="${esc(url)}">`);
  out = out.replace(/<main id="app">[\s\S]*?<\/main>/, () => `<main id="app">${bodyHtml}</main>`);
  return out;
}

exports.handler = async (event) => {
  const html = readIndexHtml();
  if (!html) {
    return { statusCode: 500, headers: { 'Content-Type': 'text/plain' }, body: 'index.html not available' };
  }

  const reqPath = eventPathname(event);
  if (reqPath === '/account/' || reqPath === '/admin/') {
    const bare = reqPath === '/account/' ? '/account' : '/admin';
    return {
      statusCode: 301,
      headers: { Location: SITE_URL + bare, 'Cache-Control': 'public, max-age=86400' },
      body: '',
    };
  }

  const isAdmin = reqPath === '/admin' || reqPath.startsWith('/admin/');
  const isAccount = reqPath === '/account';
  if (!isAdmin && !isAccount) {
    return { statusCode: 404, headers: { 'Content-Type': 'text/plain' }, body: 'Not found' };
  }

  const title = isAdmin ? 'Admin | FanReactionsFC' : 'Account | FanReactionsFC';
  const description = isAdmin
    ? 'FanReactionsFC admin panel. Sign in required.'
    : 'Manage your FanReactionsFC account. Sign in required.';
  const url = SITE_URL + (isAdmin ? '/admin' : '/account');
  const heading = isAdmin ? 'Admin' : 'Account';
  const bodyHtml = `
    <div class="page-hero">
      <div class="container">
        <div class="page-hero-inner">
          <div class="page-hero-text">
            <div class="page-hero-eyebrow">Account</div>
            <h1 class="page-hero-title">${heading}</h1>
            <p class="page-hero-subtitle">Sign in required.</p>
          </div>
        </div>
      </div>
    </div>
    <div class="container section-message">
      <div class="empty-state">
        <div class="es-title">Sign in required</div>
        <p style="color:var(--text-dim)">This page is only for signed-in visitors. The app loads your ${isAdmin ? 'admin panel' : 'account'} once your session is available.</p>
      </div>
    </div>`;

  return {
    statusCode: 401,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
    body: injectAdminSyncPatch(applyPage(html, { title, description, url, bodyHtml })),
  };
};
