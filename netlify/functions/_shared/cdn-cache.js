// Shared CDN cache headers for public HTML/JSON/image responses that do
// not carry live-now state. Live badges stay client-side (see js/app.js).

const HTML_BROWSER = 'public, max-age=60, stale-while-revalidate=300';
const HTML_CDN = 'public, durable, s-maxage=3600, stale-while-revalidate=86400';
const IMAGE_BROWSER = 'public, max-age=86400, stale-while-revalidate=86400';
const IMAGE_CDN = 'public, durable, s-maxage=86400, stale-while-revalidate=86400';
const SHORT_BROWSER = 'public, max-age=0, must-revalidate';
const SHORT_CDN = 'public, s-maxage=60, must-revalidate';

function htmlCacheHeaders(statusCode) {
  if (statusCode === 200) {
    return {
      'Cache-Control': HTML_BROWSER,
      'Netlify-CDN-Cache-Control': HTML_CDN,
      // Ignore cache-busting query strings such as ?v=2. The HTML body
      // does not change with those params, and X still receives the meta.
      'Netlify-Vary': 'query=',
    };
  }
  return {
    'Cache-Control': SHORT_BROWSER,
    'Netlify-CDN-Cache-Control': SHORT_CDN,
  };
}

function imageCacheHeaders() {
  return {
    'Cache-Control': IMAGE_BROWSER,
    'Netlify-CDN-Cache-Control': IMAGE_CDN,
  };
}

function jsonCacheHeaders(varyQuery) {
  const headers = {
    'Cache-Control': HTML_BROWSER,
    'Netlify-CDN-Cache-Control': HTML_CDN,
  };
  if (varyQuery) headers['Netlify-Vary'] = 'query=' + varyQuery;
  else headers['Netlify-Vary'] = 'query=';
  return headers;
}

module.exports = {
  HTML_BROWSER,
  HTML_CDN,
  IMAGE_BROWSER,
  IMAGE_CDN,
  htmlCacheHeaders,
  imageCacheHeaders,
  jsonCacheHeaders,
};
