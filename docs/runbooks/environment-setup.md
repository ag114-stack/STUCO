# One-off setup per environment

> Source: STUCO P1 database design, Part 5a of 6 — "One-off setup per environment" and "What the developer needs to know".

Run these steps once for each Supabase project (staging and production separately). See
[architecture §11.1 Environments](../architecture/devops-observability.md#111-environments)
for what each environment is for.

Migration numbers below use the repo's file names: the design docs' `0014_cron.sql` is
`supabase/migrations/0015_cron.sql`, and the design docs' seed ("`supabase/seed.sql` (migration 0015)")
is `supabase/migrations/0019_seed_reference.sql`.

## Order

1. Enable `pg_cron` and `pg_net` in the Supabase dashboard.
2. Create the Vault secrets (below).
3. Apply the cron migration (`0015_cron.sql`).
4. Run the seed (`0019_seed_reference.sql`).
5. Create the first super admin (below), once that person has signed up and set up TOTP MFA.

## Vault secrets and first super admin

**Warning: never commit real values to Git.** The snippet below contains placeholders only.
Generate real values at setup time and enter them directly in each project's SQL editor.

```sql
-- Run in the SQL editor of each project (staging and production separately).
-- Generate values with: openssl rand -base64 48
select vault.create_secret('<random>',                                    'qr_master_key');
select vault.create_secret('<random>',                                    'verification_pepper');
select vault.create_secret('<random>',                                    'partner_details_key');
select vault.create_secret('<random>',                                    'view_salt');
select vault.create_secret('<random>',                                    'cron_shared_secret');
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'edge_base_url');

-- First super admin, after that person has signed up and set up TOTP MFA:
insert into public.admin_users (user_id, role) values ('<auth user uuid>', 'super_admin');
```

⚠️ Set the same `cron_shared_secret` as an Edge Function secret (for example `CRON_SHARED_SECRET`),
so `cron-dispatch` and `notify` can check the header.

## Staging

The same jobs run on staging. Point staging's `edge_base_url` at the staging project so staging
never touches live Stripe. Production data **never** goes into staging
([§11.1](../architecture/devops-observability.md#111-environments)).

## Related

- [Environments, DevOps and observability](../architecture/devops-observability.md) — §11.1 environments, §12.3 alerts (job heartbeats)
- [`supabase/CLAUDE.md`](../../supabase/CLAUDE.md) — database and Edge Function guardrails
