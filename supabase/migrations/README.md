# Migrations

Deploy and CI do not apply these files. Vincent runs a migration in the Supabase SQL editor after it merges.

## New tables must revoke TRUNCATE

Every migration that creates a table must revoke `TRUNCATE` from `anon` and `authenticated` on that table:

```sql
REVOKE TRUNCATE ON <table> FROM anon, authenticated;
```

`supabase_admin` default privileges still grant `TRUNCATE` to those roles on new tables. `TRUNCATE` ignores row level security. Changing `supabase_admin` default privileges from a migration fails with `42501` (`insufficient_privilege`), so the revoke has to be in the migration that creates the table. `SELECT`, `INSERT`, `UPDATE`, and `DELETE` are unchanged by this statement.

`test/migration-truncate-revoke.test.js` checks static `CREATE TABLE` statements in migrations whose version is after `20261201144959`. Older files are not in that check. Rollback files (`*.rollback.sql`) are not in it either. A `TEMPORARY` table is skipped. `ALTER DEFAULT PRIVILEGES ... REVOKE TRUNCATE ON TABLES` does not satisfy the check, because that statement cannot remove the `supabase_admin` default.
