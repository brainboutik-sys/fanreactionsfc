const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// supabase_admin default privileges still grant TRUNCATE to anon and
// authenticated. A migration cannot change that role's defaults (42501),
// so each new CREATE TABLE has to revoke it itself. Files at or before
// this version are already applied and are outside the check.
const CUTOFF = '20261201144959';
const migrationsDir = path.join(__dirname, '..', 'supabase', 'migrations');

function stripSqlComments(sql) {
  return String(sql)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

function tableIdent(token) {
  const parts = String(token).trim().split('.');
  const last = parts[parts.length - 1].trim();
  return last.replace(/"/g, '').toLowerCase();
}

function createdTables(sql) {
  const src = stripSqlComments(sql);
  const out = [];
  const re = /\bcreate\s+((?:(?:temp|temporary|unlogged|global|local)\s+|or\s+replace\s+)*)table\s+(?:if\s+not\s+exists\s+)?((?:"[^"]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$]*))?)/gi;
  let m;
  while ((m = re.exec(src))) {
    const qual = (m[1] || '').toLowerCase();
    if (/\b(?:temp|temporary)\b/.test(qual)) continue;
    const name = tableIdent(m[2]);
    if (name) out.push(name);
  }
  return out;
}

function revokedTruncateTables(sql) {
  const src = stripSqlComments(sql);
  const covered = new Set();
  const re = /\brevoke\s+truncate\s+on\s+(?:table\s+)?([\s\S]*?)\s+from\s+([^;]+)/gi;
  let m;
  while ((m = re.exec(src))) {
    const roles = m[2].toLowerCase();
    if (!/\banon\b/.test(roles) || !/\bauthenticated\b/.test(roles)) continue;
    for (const part of m[1].split(',')) {
      const name = tableIdent(part.replace(/^\s*only\s+/i, ''));
      if (!name || name === 'tables') continue;
      covered.add(name);
    }
  }
  return covered;
}

function missingTruncateRevokes(sql) {
  const covered = revokedTruncateTables(sql);
  const missing = [];
  for (const table of createdTables(sql)) {
    if (!covered.has(table) && !missing.includes(table)) missing.push(table);
  }
  return missing;
}

function inScope(name) {
  if (!name || name.endsWith('.rollback.sql')) return false;
  const m = name.match(/^(\d{14})_.*\.sql$/);
  if (!m) return false;
  return m[1] > CUTOFF;
}

function scanMigrations(dir) {
  const offenders = [];
  for (const name of fs.readdirSync(dir)) {
    if (!inScope(name)) continue;
    const missing = missingTruncateRevokes(fs.readFileSync(path.join(dir, name), 'utf8'));
    if (missing.length) offenders.push({ file: name, tables: missing });
  }
  return offenders;
}

test('a new CREATE TABLE is missing TRUNCATE revoke until it names the table', () => {
  const bare = 'CREATE TABLE public.frfc_example (id bigint primary key);';
  assert.deepEqual(missingTruncateRevokes(bare), ['frfc_example']);
  const revoked = bare + '\nREVOKE TRUNCATE ON public.frfc_example FROM anon, authenticated;\n';
  assert.deepEqual(missingTruncateRevokes(revoked), []);
  const repoStyle = bare + '\nrevoke truncate on table public.frfc_example from anon, authenticated;\n';
  assert.deepEqual(missingTruncateRevokes(repoStyle), []);
  const revokeAll = bare + '\nrevoke all on table public.frfc_example from anon, authenticated;\n';
  assert.deepEqual(missingTruncateRevokes(revokeAll), ['frfc_example']);
  const defaultsOnly = bare + '\nalter default privileges in schema public revoke truncate on tables from anon, authenticated;\n';
  assert.deepEqual(missingTruncateRevokes(defaultsOnly), ['frfc_example']);
});

test('one revoke can name several tables, and a temporary table is skipped', () => {
  const sql = `
    create table if not exists public.frfc_one (id int);
    CREATE UNLOGGED TABLE frfc_two (id int);
    CREATE TEMP TABLE frfc_skip (id int);
    REVOKE TRUNCATE ON public.frfc_one, frfc_two FROM authenticated, anon;
  `;
  assert.deepEqual(missingTruncateRevokes(sql), []);
  const half = `
    create table public.frfc_one (id int);
    create table public.frfc_two (id int);
    revoke truncate on frfc_one from anon, authenticated;
  `;
  assert.deepEqual(missingTruncateRevokes(half), ['frfc_two']);
});

test('the truncate check starts after 20261201144959 and the current migrations pass', () => {
  assert.equal(inScope('20261201144959_create_example.sql'), false);
  assert.equal(inScope('20261201120000_revoke_truncate_anon_authenticated.sql'), false);
  assert.equal(inScope('20261201145000_create_example.sql'), true);
  assert.equal(inScope('20261201145000_create_example.rollback.sql'), false);

  const reviews = fs.readFileSync(path.join(migrationsDir, '20260409095200_create_reviews_table.sql'), 'utf8');
  assert.deepEqual(missingTruncateRevokes(reviews), ['frfc_reviews']);
  assert.equal(inScope('20260409095200_create_reviews_table.sql'), false);

  assert.deepEqual(scanMigrations(migrationsDir), []);
});
