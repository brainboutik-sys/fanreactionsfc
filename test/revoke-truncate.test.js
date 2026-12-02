const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const migrationsDir = path.join(root, 'supabase/migrations');
const forwardName = '20261201144959_revoke_truncate_anon_authenticated.sql';
const rollbackName = '20261201144959_revoke_truncate_anon_authenticated.rollback.sql';
const lockdownName = '20261201101314_lock_down_anon_reads.sql';
const forward = fs.readFileSync(path.join(migrationsDir, forwardName), 'utf8');
const rollback = fs.readFileSync(path.join(migrationsDir, rollbackName), 'utf8');

function sqlOnly(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '');
}

function quotedNames(body) {
  return [...body.matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((m) => m[1]);
}

function arrayBody(sql, marker) {
  const start = sql.indexOf(marker);
  assert.notEqual(start, -1, marker);
  const open = sql.indexOf('[', start);
  const close = sql.indexOf('];', open);
  assert.ok(open > 0 && close > open);
  return sql.slice(open, close);
}

// Tables created by repo migrations that still grant TRUNCATE to anon or
// authenticated after 20261201101314. Default privileges grant ALL, which
// includes TRUNCATE. REVOKE ALL removes it. The lockdown's truncate_targets
// array removes it. Rollback files are not applied.
function tablesStillGrantingTruncate() {
  const created = new Set();
  const cleared = new Set();
  const files = fs.readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql') && !name.endsWith('.rollback.sql') && name !== forwardName)
    .sort();

  for (const name of files) {
    const sql = sqlOnly(fs.readFileSync(path.join(migrationsDir, name), 'utf8'));
    for (const match of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:only\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi)) {
      created.add(match[1]);
    }
    for (const match of sql.matchAll(/revoke\s+all\s+on\s+table\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+from\s+([^;]+)/gi)) {
      if (/\banon\b/.test(match[2]) && /\bauthenticated\b/.test(match[2])) cleared.add(match[1]);
    }
    if (sql.includes('truncate_targets text[]')) {
      for (const table of quotedNames(arrayBody(sql, 'truncate_targets text[]'))) cleared.add(table);
    }
    for (const match of sql.matchAll(/revoke\s+truncate\s+on\s+table\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+from\s+([^;]+)/gi)) {
      if (/\banon\b/.test(match[2]) && /\bauthenticated\b/.test(match[2])) cleared.add(match[1]);
    }
  }

  return [...created].filter((table) => !cleared.has(table)).sort();
}

test('the lockdown migration keeps its SQL and uses the production version', () => {
  assert.equal(fs.existsSync(path.join(migrationsDir, '20261201102000_lock_down_anon_reads.sql')), false);
  assert.equal(fs.existsSync(path.join(migrationsDir, '20261201102000_lock_down_anon_reads.rollback.sql')), false);
  const lockdown = fs.readFileSync(path.join(migrationsDir, lockdownName), 'utf8');
  const lockdownRollback = fs.readFileSync(path.join(migrationsDir, '20261201101314_lock_down_anon_reads.rollback.sql'), 'utf8');
  assert.match(lockdownRollback, /Undo supabase\/migrations\/20261201101314_lock_down_anon_reads\.sql/);
  assert.equal(lockdown.includes('20261201102000'), false);
  assert.equal(lockdownRollback.includes('20261201102000'), false);
  assert.match(lockdown, /revoke truncate on table public\.%I from anon, authenticated/);
  assert.match(lockdown, /'frfc_streamers'/);
  assert.doesNotMatch(sqlOnly(lockdown), /'frfc_club_sponsorships'/);
});

test('explicit TRUNCATE revokes match the migration sweep and the catalog loop covers the rest', () => {
  const expected = tablesStillGrantingTruncate();
  assert.deepEqual(expected, [
    'curated_tweets',
    'frfc_club_sponsorships',
    'managed_account_tracked_accounts',
    'managed_accounts',
    'pillars',
    'tracked_accounts',
    'workspace_members',
    'workspaces',
  ]);

  const listed = quotedNames(arrayBody(forward, 'explicit text[] := array[')).sort();
  assert.deepEqual(listed, expected);
  assert.match(forward, /revoke truncate on table public\.%I from anon, authenticated/);
  assert.match(forward, /information_schema\.role_table_grants/);
  assert.match(forward, /aclexplode\(c\.relacl\)/);
  assert.match(forward, /c\.relkind in \('r', 'p'\)/);
  assert.match(forward, /n\.nspname = 'public'/);
  assert.match(forward, /g\.privilege_type = 'TRUNCATE'/);
  assert.match(forward, /g\.grantee in \('anon', 'authenticated'\)/);
  assert.match(forward, /r\.rolname in \('anon', 'authenticated'\)/);
  assert.match(forward, /revoke truncate on table %I\.%I from anon, authenticated/);
  assert.match(forward, /to_regclass\('public\.' \|\| rel\) is not null/);

  const statements = sqlOnly(forward);
  assert.match(statements, /alter default privileges in schema public\s+revoke truncate on tables from anon, authenticated/i);
  assert.match(statements, /alter default privileges for role postgres in schema public\s+revoke truncate on tables from anon, authenticated/i);
  assert.doesNotMatch(statements, /supabase_admin/);
  assert.doesNotMatch(forward, /\$defaults\$/);
  assert.equal(fs.existsSync(path.join(migrationsDir, '20261201120000_revoke_truncate_anon_authenticated.sql')), false);
  assert.equal(fs.existsSync(path.join(migrationsDir, '20261201120000_revoke_truncate_anon_authenticated.rollback.sql')), false);
  assert.doesNotMatch(statements, /grant\s+truncate/i);
  assert.doesNotMatch(statements, /revoke\s+(?:select|insert|update|delete)\b/i);
  assert.match(forward, /Idempotent/);
});

test('rollback restores TRUNCATE only on frfc_club_sponsorships', () => {
  const statements = sqlOnly(rollback);
  assert.match(statements, /grant truncate on table public\.frfc_club_sponsorships to anon, authenticated/i);
  assert.equal(statements.match(/grant\s+truncate/gi).length, 1);
  assert.doesNotMatch(statements, /grant\s+truncate[\s\S]*workspaces/i);
  assert.doesNotMatch(statements, /alter\s+default\s+privileges/i);
  assert.match(rollback, /Restores TRUNCATE on public\.frfc_club_sponsorships/);
  assert.match(rollback, /nothing else/i);
  assert.match(rollback, /ALTER DEFAULT PRIVILEGES stays revoked/);
  assert.match(rollback, /to_regclass\('public\.frfc_club_sponsorships'\) is not null/);
});
