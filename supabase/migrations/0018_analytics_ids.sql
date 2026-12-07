-- Imported from STUCO Analytics Event Dictionary v1.0, "Small database addition" (A1).
-- A1: random analytics ids (no link to auth ids outside the database)
alter table public.profiles       add column if not exists analytics_id uuid not null default gen_random_uuid() unique;
alter table public.business_users add column if not exists analytics_id uuid not null default gen_random_uuid() unique;
alter table public.partner_users  add column if not exists analytics_id uuid not null default gen_random_uuid();
-- Staff devices use 'staff_' || staff_devices.id (device, not a person).
-- Apps read their own analytics_id through existing RLS (own row). Edge Functions look it up with the service role.
