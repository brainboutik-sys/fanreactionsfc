#!/usr/bin/env node
// Content-address the remaining public images that were still served
// max-age=0: club/league/rankings preview cards, crests, league logos,
// the creator-battle icon, and promo webp files.
//
// Each file is copied to /assets/img/<same path>.<12-char sha256>.<ext>
// and references in published HTML/JS/CSS/JSON are rewritten. /assets/*
// is already immutable for a year. Original unhashed URLs stay in place
// so crawlers and X cards that cached them still get a 200. Those
// originals keep the default must-revalidate cache, because preview-card
// bytes change when creator counts change.
//
// Runs after generate-og-images.js and before fingerprint-assets.js, so
// the hashed JS copies pick up the new image URLs. Skipped when
// CONTEXT=dev so local `netlify dev` does not dirty the tree.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif']);
const REWRITE_EXT = new Set(['.html', '.js', '.css', '.json']);
const SKIP_REWRITE = new Set([
  'netlify/fingerprint-images.js',
  'netlify/fingerprint-assets.js',
  'netlify/generate-og-images.js',
]);

function sha12(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
}

function toPosix(rel) {
  return String(rel).split(path.sep).join('/');
}

function hashedUrl(urlPath, hash) {
  const ext = path.posix.extname(urlPath);
  const base = urlPath.slice(0, -ext.length);
  return '/assets' + base + '.' + hash + ext;
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

function collectImageUrls(root) {
  const urls = [];
  const dirs = [
    path.join(root, 'img', 'og', 'clubs'),
    path.join(root, 'img', 'og', 'leagues'),
    path.join(root, 'img', 'crests'),
    path.join(root, 'img', 'leagues'),
  ];
  for (const dir of dirs) {
    for (const file of listFiles(dir)) {
      if (!IMAGE_EXT.has(path.extname(file).toLowerCase())) continue;
      urls.push('/' + toPosix(path.relative(root, file)));
    }
  }
  const singles = [
    path.join(root, 'img', 'og', 'rankings.png'),
    path.join(root, 'img', 'icons', 'creator-battle.png'),
  ];
  for (const file of singles) {
    if (fs.existsSync(file)) urls.push('/' + toPosix(path.relative(root, file)));
  }
  const promoDir = path.join(root, 'img', 'promo');
  if (fs.existsSync(promoDir)) {
    for (const file of listFiles(promoDir)) {
      if (path.extname(file).toLowerCase() === '.webp') {
        urls.push('/' + toPosix(path.relative(root, file)));
      }
    }
  }
  return urls.sort();
}

function walkRewriteTargets(root) {
  const out = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'test') continue;
      const full = path.join(dir, entry.name);
      const rel = toPosix(path.relative(root, full));
      if (entry.isDirectory()) {
        if (rel === 'assets') continue;
        walk(full);
      } else if (REWRITE_EXT.has(path.extname(entry.name).toLowerCase()) && !SKIP_REWRITE.has(rel)) {
        out.push(full);
      }
    }
  }
  walk(root);
  return out;
}

function fingerprintImages(root) {
  const urls = collectImageUrls(root);
  const map = {};
  for (const urlPath of urls) {
    const disk = path.join(root, urlPath.slice(1));
    const buf = fs.readFileSync(disk);
    const hash = sha12(buf);
    const next = hashedUrl(urlPath, hash);
    const dest = path.join(root, next.slice(1));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    map[urlPath] = next;
  }

  const ordered = Object.keys(map).sort((a, b) => b.length - a.length);
  let rewrittenFiles = 0;
  for (const file of walkRewriteTargets(root)) {
    const before = fs.readFileSync(file, 'utf8');
    let next = before;
    for (const urlPath of ordered) {
      if (next.includes(urlPath)) next = next.split(urlPath).join(map[urlPath]);
    }
    if (next !== before) {
      fs.writeFileSync(file, next);
      rewrittenFiles += 1;
    }
  }
  return { urls: map, rewrittenFiles: rewrittenFiles };
}

function shouldRunFromCli() {
  if (process.env.FINGERPRINT_IMAGES === '1') return true;
  const ctx = process.env.CONTEXT || '';
  return process.env.NETLIFY === 'true' && ctx && ctx !== 'dev';
}

if (require.main === module) {
  if (!shouldRunFromCli()) {
    console.log('fingerprint-images: skipped (not a Netlify publish build). Set FINGERPRINT_IMAGES=1 to run locally.');
    process.exit(0);
  }
  const result = fingerprintImages(path.join(__dirname, '..'));
  console.log('fingerprint-images: wrote ' + Object.keys(result.urls).length + ' files');
}

module.exports = { fingerprintImages, collectImageUrls, hashedUrl, sha12 };
