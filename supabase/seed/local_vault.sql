-- LOCAL AND PREVIEW ONLY. Never run against staging or production.
-- Dummy Vault secrets so the pgTAP tests (deletion ledger, QR tokens, partner details) can run
-- on a fresh local project. Real values are created per environment by hand:
-- see docs/runbooks/environment-setup.md.
select vault.create_secret('local-dummy-qr-master-key-not-secret',        'qr_master_key');
select vault.create_secret('local-dummy-verification-pepper-not-secret',  'verification_pepper');
select vault.create_secret('local-dummy-partner-details-key-not-secret',  'partner_details_key');
select vault.create_secret('local-dummy-view-salt-not-secret',            'view_salt');
select vault.create_secret('local-dummy-cron-shared-secret-not-secret',   'cron_shared_secret');
select vault.create_secret('http://127.0.0.1:54321/functions/v1',         'edge_base_url');
