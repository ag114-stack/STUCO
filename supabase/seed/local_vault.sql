-- LOCAL AND PREVIEW ONLY. Never run against staging or production.
-- Dummy Vault secrets so the pgTAP tests (deletion ledger, QR tokens, partner details) can run
-- on a fresh local project. Real values are created per environment by hand:
-- see docs/runbooks/environment-setup.md.
select vault.create_secret('local-dummy-qr-master-key-not-secret',        'qr_master_key');
select vault.create_secret('local-dummy-verification-pepper-not-secret',  'verification_pepper');
select vault.create_secret('local-dummy-partner-details-key-not-secret',  'partner_details_key');
select vault.create_secret('local-dummy-view-salt-not-secret',            'view_salt');
select vault.create_secret('local-dummy-cron-shared-secret-not-secret',   'cron_shared_secret');
-- edge_base_url is read by pg_net INSIDE the database container, where 127.0.0.1 is the
-- container itself, not the API gateway. The CLI's Docker network resolves the gateway as
-- supabase_kong_<project_id> on port 8000 (project_id "stuco" in config.jsonc), so pg_cron →
-- private.call_edge → cron-dispatch / notify works locally (OQ-GAP-103).
select vault.create_secret('http://supabase_kong_stuco:8000/functions/v1', 'edge_base_url');
