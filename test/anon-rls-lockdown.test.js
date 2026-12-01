const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const migrationPath = path.join(root, 'supabase/migrations/20261201101314_lock_down_anon_reads.sql');
const rollbackPath = path.join(root, 'supabase/migrations/20261201101314_lock_down_anon_reads.rollback.sql');
const migration = fs.readFileSync(migrationPath, 'utf8');
const rollback = fs.readFileSync(rollbackPath, 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const adminJs = fs.readFileSync(path.join(root, 'js/admin.js'), 'utf8');
const articleCover = fs.readFileSync(path.join(root, 'netlify/functions/article-cover.js'), 'utf8');

function between(sql, start, end) {
  const from = sql.indexOf(start);
  assert.notEqual(from, -1, start);
  const to = end ? sql.indexOf(end, from) : sql.length;
  assert.notEqual(to, -1, end);
  return sql.slice(from, to);
}

function sqlOnly(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '');
}

test('submission reads are staff-only and the public insert stays', () => {
  assert.match(migration, /drop policy if exists "anon_read_submissions" on public\.frfc_submissions/i);
  assert.match(migration, /create policy "staff read submissions"/i);
  const policy = between(migration, 'create policy "staff read submissions"', 'create policy "article_covers_staff_read"');
  assert.match(policy, /for select/i);
  assert.match(policy, /to authenticated/i);
  assert.match(policy, /frfc_is_admin\(\)/);
  assert.doesNotMatch(policy, /using\s*\(\s*true\s*\)/i);
  assert.doesNotMatch(migration, /drop policy[^;]*anon_insert_submissions/i);
  assert.match(migration, /grant insert on table public\.%I to anon, authenticated/);
  assert.match(migration, /'frfc_submissions'/);
  assert.match(migration, /revoke select, update, delete on table public\.%I from anon/);
});

test('article-covers can no longer be listed and the bucket stays public', () => {
  assert.match(migration, /drop policy if exists "article_covers_public_read" on storage\.objects/i);
  const policy = between(migration, 'create policy "article_covers_staff_read"', 'frfc_user_profiles');
  assert.match(policy, /for select/i);
  assert.match(policy, /to authenticated/i);
  assert.match(policy, /bucket_id = 'article-covers'/);
  assert.match(policy, /frfc_is_admin\(\)/);
  const statements = sqlOnly(migration);
  assert.doesNotMatch(statements, /storage\.buckets/);
  assert.doesNotMatch(statements, /set\s+public\s*=\s*false/i);
  assert.doesNotMatch(statements, /(?:update|delete from|rename)\s+storage\.objects/i);
  assert.match(articleCover, /\/storage\/v1\/object\/public\/article-covers\//);
});

test('profiles are own-row plus staff, and voter RPCs ignore the passed id', () => {
  assert.match(migration, /drop policy if exists "anon_read_profiles" on public\.frfc_user_profiles/i);
  const own = between(migration, 'create policy "users read own profile"', 'create policy "staff read profiles"');
  assert.match(own, /for select/i);
  assert.match(own, /to authenticated/i);
  assert.match(own, /auth\.uid\(\)\) = user_id/);
  const staff = between(migration, 'create policy "staff read profiles"', 'Table grants');
  assert.match(staff, /to authenticated/i);
  assert.match(staff, /frfc_is_admin\(\)/);

  const stats = between(migration, 'create function public.get_voter_stats', 'revoke all on function public.get_voter_stats');
  assert.match(stats, /security definer/i);
  assert.match(stats, /b\.voter_id = \(select auth\.uid\(\)\)/);
  assert.doesNotMatch(stats, /voter_id = uid/);
  assert.match(migration, /revoke all on function public\.get_voter_stats\(uuid\) from public, anon/i);
  assert.match(migration, /grant execute on function public\.get_voter_stats\(uuid\) to authenticated, service_role/i);

  const preferred = between(
    migration,
    'create function public.get_voter_preferred_creators',
    'revoke all on function public.get_voter_preferred_creators'
  );
  assert.match(preferred, /security definer/i);
  assert.match(preferred, /b\.voter_id = \(select auth\.uid\(\)\)/);
  assert.match(preferred, /creator_id/);
  assert.match(preferred, /vote_count/);
  assert.doesNotMatch(preferred, /voter_id = uid/);
  assert.match(migration, /revoke all on function public\.get_voter_preferred_creators\(uuid, integer\) from public, anon/i);
  assert.match(migration, /grant execute on function public\.get_voter_preferred_creators\(uuid, integer\) to authenticated, service_role/i);

  const permission = between(migration, 'create or replace function public.frfc_has_permission', 'revoke all on function public.frfc_has_permission');
  assert.match(permission, /p_user_id is distinct from \(select auth\.uid\(\)\)/);
  assert.match(permission, /then false/);
  assert.match(migration, /revoke all on function public\.frfc_has_permission\(uuid, text\) from public, anon/i);
  assert.match(migration, /grant execute on function public\.frfc_has_permission\(uuid, text\) to authenticated, service_role/i);
  assert.match(migration, /alter function %s security definer/);
  assert.match(migration, /proname = 'get_top_voters'/);
});

test('anon write grants are narrowed and truncate is revoked', () => {
  for (const table of [
    'frfc_articles',
    'frfc_fixtures',
    'frfc_streamers',
    'frfc_subscriber_history',
    'frfc_battles',
    'frfc_feature_requests',
    'frfc_admin_roles',
  ]) {
    assert.match(migration, new RegExp(`'${table}'`));
  }
  assert.match(migration, /revoke truncate on table public\.%I from anon, authenticated/);
  assert.match(migration, /revoke insert, update, delete on table public\.%I from anon/);
  assert.match(migration, /revoke select, insert, update, delete, truncate on table public\.frfc_user_profiles from anon/);
  const kept = between(migration, 'insert_only text[]', 'truncate_targets');
  for (const table of ['frfc_submissions', 'frfc_contact_messages', 'frfc_consent_log', 'frfc_creator_reports']) {
    assert.match(kept, new RegExp(`'${table}'`));
  }
});

test('the public submission form does not read frfc_submissions back', () => {
  assert.equal(appJs.includes("sb.from('frfc_submissions')"), false);
  assert.equal(appJs.includes('.from("frfc_submissions")'), false);
  const submit = between(appJs, 'async function submitCreator()', 'function renderContact()');
  assert.match(submit, /\/rest\/v1\/frfc_submissions/);
  assert.match(submit, /method:\s*'POST'/);
  assert.match(submit, /Prefer':\s*'return=minimal'/);
  assert.doesNotMatch(submit, /method:\s*'GET'/);
  assert.match(adminJs, /sb\.from\('frfc_submissions'\)\.select\('\*'\)/);
});

test('signed-in profile reads and writes use the session token', () => {
  const load = between(appJs, 'async function loadUserProfile', 'async function renderAccount()');
  assert.match(load, /sb\.auth\.getSession\(\)/);
  assert.match(load, /Authorization: `Bearer \$\{token\}`/);
  assert.doesNotMatch(load, /Authorization: `Bearer \$\{SUPABASE_KEY\}`/);
  assert.match(load, /frfc_user_profiles/);
  const upsert = between(appJs, 'async function upsertProfile', 'async function saveAccount()');
  assert.match(upsert, /if \(!token\) return new Response\('Sign in required'/);
  assert.match(upsert, /apikey: SUPABASE_KEY/);
  assert.match(upsert, /Authorization: `Bearer \$\{token\}`/);
  assert.doesNotMatch(upsert, /access_token \|\| SUPABASE_KEY/);
  assert.match(appJs, /sb\.rpc\('get_voter_stats', \{ uid: currentUser\.id \}\)/);
  assert.match(appJs, /sb\.rpc\('get_voter_preferred_creators', \{ uid: currentUser\.id, lim: 5 \}\)/);
  assert.match(appJs, /sb\.rpc\('get_top_voters', \{ lim: 50 \}\)/);
});

test('rollback restores the previous policies without touching objects', () => {
  assert.match(rollback, /create policy "anon_read_submissions"/i);
  assert.match(rollback, /using \(true\)/i);
  assert.match(rollback, /drop policy if exists "staff read submissions"/i);
  assert.match(rollback, /create policy "article_covers_public_read"/i);
  assert.match(rollback, /bucket_id = 'article-covers'/);
  assert.match(rollback, /drop policy if exists "article_covers_staff_read"/i);
  assert.match(rollback, /create policy "anon_read_profiles"/i);
  assert.match(rollback, /grant select, insert, update, delete on table public\.frfc_user_profiles to anon/);
  assert.match(rollback, /where b\.voter_id = uid/);
  assert.match(rollback, /grant execute on function public\.frfc_has_permission\(uuid, text\) to public, anon, authenticated, service_role/);
  assert.match(rollback, /alter function %s security invoker/);
  const statements = sqlOnly(rollback);
  assert.doesNotMatch(statements, /set\s+public\s*=\s*false/i);
  assert.doesNotMatch(statements, /storage\.buckets/);
  assert.doesNotMatch(statements, /(?:update|delete from|rename)\s+storage\.objects/i);
});
