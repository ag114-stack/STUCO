-- Imported from STUCO P1 database design, Part 5a ("supabase/seed.sql (migration 0015)" in the design docs). Reference data for all environments.
-- ============================================================
-- 0015 · Seed data (all environments). Production-specific values marked ⚠️.
-- ============================================================

-- ---------- Reserved slugs (routes on stuco.app) ----------
insert into public.reserved_slugs (slug) values
  ('business'), ('admin'), ('partner'), ('o'), ('r'), ('help'), ('legal'), ('login'), ('signup'),
  ('account'), ('api'), ('brands'), ('for-business'), ('how-it-works'), ('waitlist'), ('suggest'),
  ('app'), ('download'), ('about'), ('contact'), ('privacy'), ('terms'), ('cookies'), ('stuco'),
  ('support'), ('status'), ('blog'), ('careers'), ('press'), ('static'), ('_next'), ('well-known')
on conflict do nothing;

-- ---------- City: Bath ----------
-- ⚠️ Verify centre coordinates; set launch_at once Freshers 2027 dates are confirmed;
-- set student_population from HESA data (null → guarantee target falls back to 2,000).
insert into public.cities (slug, name, country_code, currency, timezone, status, launch_at,
                           student_population, founding_partner_places, partner_budget_pct, centre)
values ('bath', 'Bath', 'GB', 'GBP', 'Europe/London', 'pre_launch', null,
        null, 50, 30, 'SRID=4326;POINT(-2.3590 51.3811)'::extensions.geography)
on conflict (slug) do nothing;

-- ---------- Universities and domains ----------
-- ⚠️ Verify both domains with each university (student vs staff addresses,
--    and any separate student subdomain).
insert into public.universities (name, short_name, city_id, country_code, status)
select x.name, x.short_name, c.id, 'GB', 'active'
from (values ('University of Bath', 'Bath'), ('Bath Spa University', 'Bath Spa')) as x(name, short_name)
cross join public.cities c where c.slug = 'bath'
on conflict (name, country_code) do nothing;

insert into public.university_domains (domain, university_id, is_student)
select d.domain, u.id, true
from (values ('bath.ac.uk', 'University of Bath'), ('bathspa.ac.uk', 'Bath Spa University')) as d(domain, uni)
join public.universities u on u.name = d.uni and u.country_code = 'GB'
on conflict (domain) do nothing;

-- ---------- Campuses (⚠️ approximate coordinates: verify on a map) ----------
insert into public.campuses (university_id, name, location, radius_m)
select u.id, c.name, ('SRID=4326;POINT(' || c.lng || ' ' || c.lat || ')')::extensions.geography, c.radius
from (values
  ('University of Bath',  'Claverton Down', 51.3780, -2.3263, 900),   -- ⚠️ verify
  ('Bath Spa University', 'Newton Park',    51.3725, -2.4405, 800),   -- ⚠️ verify
  ('Bath Spa University', 'Locksbrook',     51.3876, -2.3853, 300),   -- ⚠️ verify
  ('Bath Spa University', 'Sion Hill',      51.3925, -2.3770, 300)    -- ⚠️ verify
) as c(uni, name, lat, lng, radius)
join public.universities u on u.name = c.uni
where not exists (select 1 from public.campuses x where x.university_id = u.id and x.name = c.name);

-- ---------- Categories ----------
insert into public.categories (slug, name, icon, sort_order) values
  ('cafe',          'Cafés & coffee',        'coffee',      10),
  ('restaurant',    'Restaurants',           'utensils',    20),
  ('takeaway',      'Takeaways',             'bag',         30),
  ('pub-bar',       'Pubs & bars',           'beer',        40),
  ('dessert',       'Bubble tea & desserts', 'ice-cream',   50),
  ('groceries',     'Groceries',             'basket',      60),
  ('hair-barber',   'Hair & barbers',        'scissors',    70),
  ('beauty',        'Beauty',                'sparkles',    80),
  ('fitness',       'Gyms & fitness',        'dumbbell',    90),
  ('fashion',       'Fashion',               'shirt',      100),
  ('retail',        'Shops',                 'store',      110),
  ('books',         'Books & stationery',    'book',       120),
  ('tech',          'Tech & phones',         'phone',      130),
  ('entertainment', 'Entertainment',         'ticket',     140),
  ('services',      'Services',              'wrench',     150)
on conflict (slug) do nothing;

-- ---------- Quick Create templates (F36) ----------
-- fields drive the 1–2 inputs in step 2; defaults fill "More options".
insert into public.quick_create_templates (key, name, title_pattern, terms_pattern, fields, defaults, sort_order) values
  ('percent_off', '% off', '{amount}% off {item}',
   'Show STUCO at the till before paying. Cannot be combined with other offers.',
   '[{"key":"amount","type":"int","label":"How much?","min":5,"max":100,"suffix":"%"},
     {"key":"item","type":"text","label":"On what?","placeholder":"hot drinks","max":30}]',
   '{"frequency":"daily","audience":"students_only"}', 10),
  ('amount_off', '£ off', '£{amount} off {item}',
   'Show STUCO at the till before paying. Cannot be combined with other offers.',
   '[{"key":"amount","type":"money","label":"How much off?","min":0.5,"max":100},
     {"key":"item","type":"text","label":"On what?","placeholder":"any meal","max":30}]',
   '{"frequency":"daily","audience":"students_only"}', 20),
  ('free_item', 'Free item with purchase', 'Free {free_item} with any {purchase}',
   'One free item per purchase. While stocks last.',
   '[{"key":"free_item","type":"text","label":"What do they get free?","placeholder":"cookie","max":25},
     {"key":"purchase","type":"text","label":"When they buy…","placeholder":"hot drink","max":25}]',
   '{"frequency":"daily","audience":"students_only"}', 30),
  ('buy_x_get_y', 'Buy X get Y', 'Buy {x} {item}, get {y} free',
   'Cheapest item free. Cannot be combined with other offers.',
   '[{"key":"x","type":"int","label":"Buy how many?","min":1,"max":10},
     {"key":"y","type":"int","label":"Get how many free?","min":1,"max":5},
     {"key":"item","type":"text","label":"Of what?","placeholder":"doughnuts","max":25}]',
   '{"frequency":"daily","audience":"students_only"}', 40),
  ('first_visit', 'First visit', '{reward} on your first visit',
   'One per person. New STUCO customers at this business only.',
   '[{"key":"reward","type":"text","label":"What do first-timers get?","placeholder":"Free coffee","max":40}]',
   '{"frequency":"first_visit","audience":"students_only"}', 50),
  ('limited', 'Limited quantity', '{reward}: first {quantity} only',
   'Limited to the first {quantity} redemptions in store. No reservations.',
   '[{"key":"reward","type":"text","label":"What''s the offer?","placeholder":"Free bubble tea","max":40},
     {"key":"quantity","type":"int","label":"How many?","min":1,"max":10000}]',
   '{"frequency":"first_visit","audience":"students_only","quantity_mode":"shared"}', 60),
  ('punch_card', 'Punch card', 'Buy {stamps}, get the next free',
   'One stamp per qualifying purchase. Stamps added by staff only.',
   '[{"key":"stamps","type":"int","label":"Stamps needed","min":5,"max":20},
     {"key":"reward","type":"text","label":"Reward","placeholder":"Free coffee","max":40}]',
   '{"audience":"everyone"}', 70),
  ('other', 'Something else', '{title}', '{terms}',
   '[{"key":"title","type":"text","label":"Offer title","max":60},
     {"key":"terms","type":"textarea","label":"Terms","max":1000}]',
   '{"frequency":"daily","audience":"students_only"}', 80)
on conflict (key) do nothing;

-- ---------- Settings (D01–D62 + D38a + operational keys) ----------
-- client_visible = true → returned by get_client_settings() to the apps.
insert into public.settings (key, value, decision_ref, client_visible, description) values
  -- Students and accounts
  ('account.min_age',                       '16',    'D01', true,  'Minimum age to create an account'),
  ('verify.validity_months',                '12',    'D02', true,  'Months a student verification lasts'),
  ('verify.uk_methods',                     '["uni_email"]', 'D03', true, 'Verification methods at UK launch'),
  ('verify.max_attempts',                   '5',     'D02', false, 'Wrong code attempts per verification'),
  ('scan.show_photo',                       'false', 'D04', false, 'Staff never see the student photo'),
  ('account.deletion_grace_days',           '7',     'D05', true,  'Days to cancel an account deletion'),
  ('account.deletion_final_days',           '30',    'D05', false, 'Days by which all data is deleted'),
  ('devices.new_accounts_per_install',      '2',     'D06', false, 'New student accounts per phone'),
  ('devices.new_accounts_window_days',      '30',    'D06', false, 'Window for the per-phone limit'),
  ('device.install_hash_retention_days',    '31',    'D06', false, 'Salted sign-up installation hash purged after'),
  ('devices.verified_max',                  '2',     'D07', true,  'Active devices for a verified account'),
  ('devices.member_max',                    '5',     'D07', false, 'Soft device cap for members'),
  ('auth.student_methods',                  '["apple","google","email_otp"]', 'D08', true, 'Student login methods'),
  ('auth.business_methods',                 '["google","apple","email_password"]', 'D08', true, 'Business login methods'),
  ('account.non_student_hide_student_offers','true', 'D09', true,  'Hide student-only offers for non-students by default'),
  -- Redemption and stamps
  ('qr.window_seconds',                     '30',    'D10', true,  'Personal QR rotation'),
  ('qr.window_tolerance',                   '1',     'D10', false, 'Accepted windows either side'),
  ('qr.device_link_seconds',                '60',    'D10', true,  'Staff device link QR lifetime'),
  ('qr.backup_window_seconds',              '60',    'D10', false, 'Backup code window'),
  ('redeem.default_check_method',           '"swipe"', 'D11', true, 'Default check method for new businesses'),
  ('redeem.swipe_radius_default_m',         '15',    'D12', true,  'Default branch radius'),
  ('redeem.swipe_radius_min_m',             '10',    'D12', false, 'Minimum branch radius'),
  ('redeem.swipe_radius_max_m',             '50',    'D12', false, 'Maximum branch radius'),
  ('redeem.accuracy_max_m',                 '50',    'D12', true,  'Max GPS accuracy for a confirmed swipe'),
  ('redeem.allowance_cap_m',                '20',    'D12', false, 'Accuracy allowance added to the radius'),
  ('redeem.unconfirmed_cap_m',              '200',   'D13', false, 'Max allowance for unconfirmed swipes'),
  ('redeem.allow_unconfirmed_default',      'true',  'D13', false, 'Businesses allow unconfirmed location by default'),
  ('stamps.max_per_scan_default',           '3',     'D14', false, 'Default stamps per scan'),
  ('stamps.max_per_scan_limit',             '10',    'D14', false, 'Upper limit owners can set'),
  ('stamps.gap_minutes_default',            '0',     'D15', false, 'Default time between stamps'),
  ('stamps.gap_minutes_limit',              '240',   'D15', false, 'Upper limit owners can set'),
  ('stamps.undo_minutes_default',           '2',     'D16', false, 'Default undo window'),
  ('stamps.undo_minutes_limit',             '30',    'D16', false, 'Upper limit owners can set'),
  ('rewards.staff_scan_only',               'true',  'D17', false, 'Rewards claimed by staff scan only'),
  ('offers.min_cooldown_minutes',           '5',     'D18', true,  'Minimum gap between uses'),
  -- Offers
  ('offers.audiences',                      '["students_only","everyone"]', 'D19', true, 'Audience options'),
  ('offers.min_quantity',                   '1',     'D20', false, 'Smallest limited quantity'),
  ('offers.frequencies',                    '["first_visit","daily","weekly","unlimited"]', 'D21', true, 'Frequency options'),
  ('offers.branch_limits_enabled',          'true',  'D22', false, 'Per-branch limits'),
  ('launch.schedule_enabled',               'true',  'D23', false, 'Admin launch schedule'),
  ('offers.running_low_pct',                '20',    'D24', true,  '"Running low" threshold'),
  ('city.launch_target',                    '{"businesses":30,"with_limited":15,"limited_items":300,"first_visit_all":true}', 'D25', false, 'City launch target'),
  -- Plans and billing
  ('plan.launch_plans',                     '["free","founding_partner"]', 'D26', false, 'Plans sold at launch'),
  ('plan.free_live_offers',                 '1',     'D27', false, 'Free plan live offers'),
  ('plan.free_locations',                   '1',     'D27', false, 'Free plan locations'),
  ('plan.free_staff_devices',               '1',     'D27', false, 'Free plan staff devices'),
  ('plan.free_upcoming_events',             '1',     'D27', false, 'Free plan upcoming events (P1b)'),
  ('plan.fp_first_location_minor',          '9900',  'D28', false, 'Founding Partner first location (pence)'),
  ('plan.fp_extra_location_minor',          '4900',  'D28', false, 'Founding Partner extra location (pence)'),
  ('city.fp_places_default',                '50',    'D28', false, 'Founding Partner places per city'),
  ('fp.launch_delay_refund_days',           '60',    'D28', false, 'Launch delay past the date published at payment that entitles a full pre-launch refund'),
  ('guarantee.students',                    '2000',  'D29', false, 'Student Guarantee target'),
  ('guarantee.pct',                         '8',     'D29', false, 'Or this % of city students, if lower'),
  ('guarantee.months',                      '6',     'D29', false, 'Months after launch'),
  ('guarantee.free_months',                 '6',     'D29', false, 'Free months if missed'),
  ('plan.pro_first_location_minor',         '12900', 'D30', false, 'Pro first location (pence/yr)'),
  ('plan.pro_extra_location_minor',         '7900',  'D30', false, 'Pro extra location (pence/yr)'),
  ('plan.loyalty_minor',                    '7000',  'D30', false, 'Loyalty add-on (pence/yr)'),
  ('plan.fp_lifetime_discount_pct',         '30',    'D30', false, 'Founding Partner lifetime discount'),
  ('billing.renewal_reminder_days',         '[30,7]', 'D30', false, 'Renewal reminder days'),
  ('loyalty.freeze_restore_months',         '12',    'D31', false, 'Frozen stamps restorable for'),
  ('loyalty.reward_honour_days',            '30',    'D31', true,  'Days a "Reward ready" card stays redeemable after Loyalty is switched off'),
  ('plan.downgrade_pause_not_delete',       'true',  'D32', false, 'Content over limits is paused'),
  ('billing.retry_days',                    '14',    'D33', false, 'Failed payment retries'),
  ('billing.dunning_email_days',            '[0,3,7,14]', 'D33', false, 'Failed payment emails'),
  ('billing.trials_enabled',                'false', 'D34', false, 'Trials (P2)'),
  ('billing.monthly_enabled',               'false', 'D34', false, 'Monthly billing (P2)'),
  ('team.owner_approval_default',           'false', 'D35', false, 'Owner approval of manager content'),
  -- Partners
  ('partner.rate_minor',                    '10',    'D36', false, 'Per verified student, total (pence)'),
  ('partner.min_age',                       '18',    'D36', false, 'Minimum age for all Partner accounts (cash and non-cash)'),
  ('partner.bonus_100_minor',               '500',   'D37', false, 'Bonus at 100 verified'),
  ('partner.bonus_500_minor',               '2000',  'D37', false, 'Bonus at 500 verified'),
  ('partner.hold_days',                     '14',    'D38', false, 'Hold before release'),
  ('partner.payout_min_minor',              '1000',  'D38', false, 'Minimum payout'),
  ('partner.decouple_max_months',           '12',    'D38a', false, 'Referral user link cleared at the latest this many months after sign-up; no second 5p after it'),
  ('partner.budget_pct',                    '30',    'D39', false, 'Share of city revenue for partners'),
  ('partner.founder_topup_minor',           '0',     'D39', false, 'Founder top-up per city'),
  ('partner.budget_queue_max_months',       '12',    'D39', false, 'Budget-queued cash earnings expire to non-cash eligibility this many months after hold_until'),
  -- Notifications (built, off)
  ('notifications.kill_switch',             'false', 'D40', false, 'Stops everything except essential'),
  ('notifications.push_enabled',            'false', 'D40', false, 'Push (P2)'),
  ('notifications.marketing_enabled',       'false', 'D40', false, 'Marketing messages (P2)'),
  ('notifications.limits',                  '{"per_day":1,"per_week":3,"min_gap_hours":4,"per_business_per_week":1,"quiet_from":"22:00","quiet_to":"08:00"}', 'D41', false, 'Student limits when switched on'),
  ('notifications.business_eligibility',    '{"plans":["pro","founding_partner"],"min_live_days":30,"standing":"good","no_upheld_days":30,"ownership_verified":true,"monthly":{"pro":2,"pro_loyalty":4},"min_audience":50,"manual_first":3,"send_from":"10:00","send_to":"20:00"}', 'D42', false, 'Business messaging rules (P2)'),
  ('notifications.optout_pause_pct',        '1',     'D43', false, 'Auto-pause threshold'),
  ('ads.sponsored',                         '{"one_in":6,"per_row":1,"never_first":true}', 'D44', false, 'Sponsored placement limits (P2)'),
  ('email.weekly',                          '{"day":"thu","time":"17:00","max_deals":8,"max_sponsored":2,"min_value_score":60}', 'D45', false, 'Weekly email (P2)'),
  ('boost',                                 '{"min_daily_minor":200,"radius_km":[1,5],"days":[3,14]}', 'D46', false, 'Boost limits (P2)'),
  -- Quality, support, data
  ('strikes.window_days',                   '30',    'D47', false, 'Strike counting window'),
  ('strikes.pause_threshold',               '3',     'D47', false, 'Upheld reports that pause an offer'),
  ('strikes.review_window_days',            '90',    'D47', false, 'Auto-pause counting window'),
  ('strikes.review_threshold',              '2',     'D47', false, 'Auto-pauses that trigger review'),
  ('strikes.expiry_days',                   '90',    'D47', false, 'Strike lifetime'),
  ('appeals.window_days',                   '14',    'D47', true,  'Days to appeal an upheld report, strike, auto-pause, held/rejected earning or suspension (D38, D47)'),
  ('appeals.reply_working_days',            '10',    'D47', false, 'Working days for a reasoned written reply to an appeal (D38, D47)'),
  ('moderation.review_hours',               '24',    'D48', false, 'Content review target'),
  ('cases.high_priority_hours',             '4',     'D48', false, '"Store refused" reply target'),
  ('cases.normal_reply_hours',              '48',    'D48', false, 'Other reports reply target'),
  ('cases.business_reply_hours',            '48',    'D48', false, 'Business reply deadline'),
  ('support.reply_hours',                   '{"business":24,"student":48}', 'D49', false, 'Support reply targets'),
  ('support.whatsapp_hours',                '{"days":"mon-fri","from":"09:00","to":"18:00","tz":"Europe/London"}', 'D49', true, 'WhatsApp support hours'),
  ('retention.closed_cases_months',         '24',    'D50', false, 'Closed cases kept'),
  ('retention.redemptions_anonymise_months','36',    'D50', false, 'Redemptions anonymised after'),
  ('retention.rejected_id_days',            '30',    'D50', false, 'Rejected ID photos deleted after'),
  ('retention.location_hours',              '24',    'D50', false, 'Raw coordinates kept'),
  ('retention.inactive_months',             '24',    'D50', false, 'Inactive account threshold'),
  ('retention.inactive_grace_days',         '30',    'D50', false, 'Warning before deletion'),
  ('retention.audit_months',                '24',    'D50', false, 'Audit and message logs kept (proposed)'),
  ('retention.inbox_months',                '12',    'D50', false, 'In-app inbox kept'),
  ('retention.privacy_complaints_months',   '24',    'D50', false, 'Privacy complaints kept after closure'),
  ('waitlist.min_offers',                   '5',     'D51', true,  'Show waitlist below this many offers'),
  ('waitlist.radius_km',                    '10',    'D51', true,  'Waitlist check radius'),
  ('holidays.uk',                           '[{"from":"12-15","to":"01-07"},{"easter_days":10},{"from":"06-15","to":"09-15"}]', 'D52', false, 'UK holiday periods (P2 hometown offers)'),
  ('i18n.languages',                        '{"GB":["en"],"IN":["en","hi"],"CH":["en","de","fr"]}', 'D53', false, 'Languages per market'),
  ('quality.targets',                       '{"feed_ms":2000,"scan_ms":1000,"wcag":"2.2 AA"}', 'D54', false, 'Quality targets'),
  ('ops.recovery',                          '{"rpo_hours":24,"rto_hours":4}', 'D55', false, 'Recovery targets'),
  ('legal.notice_days',                     '30',    'D56', false, 'Advance notice for material or adverse terms changes'),
  ('cookies.reprompt_months',               '12',    'D57', true,  'Cookie consent re-prompt interval'),
  ('privacy_complaints.ack_days',           '30',    'D58', false, 'Days to acknowledge a privacy complaint'),
  ('privacy_complaints.alert_day',          '21',    'D58', false, 'Day on which an unacknowledged complaint alerts admins'),
  ('acting_owner.reminder_days',            '60',    'D62', false, 'Owner-invite reminder for acting owners'),
  -- Operational keys used by RPCs and jobs
  ('scan.session_minutes',                  '2',     null,  false, 'Scan session lifetime'),
  ('scan.max_actions',                      '10',    null,  false, 'Actions per scan session'),
  ('feed.here_accuracy_max_m',              '100',   null,  false, '"You''re here" accuracy limit'),
  ('map.cluster_threshold',                 '2000',  null,  false, 'Pins before server clustering'),
  ('fraud.stamps_per_device_hour',          '60',    null,  false, 'Fraud flag: stamps per device per hour'),
  ('fraud.partner_signups_hour',            '50',    null,  false, 'Fraud flag: referrals per partner per hour')
on conflict (key) do nothing;

-- ---------- Notification types (marketing, business, sponsored: OFF) ----------
insert into public.notification_types
  (key, category, enabled, flag_key, channels_allowed, default_on, counts_toward_limits, priority, legal_basis, user_controllable, description)
values
  ('auth.code',                  'essential',     true,  null, '{email}',       true, false, 1, 'contract', false, 'Login code (sent by Supabase Auth, logged only)'),
  ('verify.code',                'essential',     true,  null, '{email}',       true, false, 1, 'contract', false, 'University email code'),
  ('verify.result',              'essential',     true,  null, '{inbox,email}', true, false, 1, 'contract', false, 'Verified / expired'),
  ('verify.reminder',            'transactional', true,  'verify_reminders', '{inbox,email}', true, false, 2, 'contract', false, 'Verification expiring (P1b)'),
  ('account.device_revoked',     'essential',     true,  null, '{inbox,email}', true, false, 1, 'contract', false, 'Device signed out by limit'),
  ('account.deletion',           'essential',     true,  null, '{email}',       true, false, 1, 'contract', false, 'Deletion requested / completed'),
  ('account.inactive_warning',   'essential',     true,  null, '{email}',       true, false, 1, 'legitimate_interest', false, 'Inactive account warning (D50)'),
  ('case.update',                'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Report update'),
  ('case.business_new',          'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'New report for business'),
  ('case.business_reminder',     'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Reply deadline reminder'),
  ('wallet.reward_ready',        'transactional', true,  null, '{inbox}',       true, false, 2, 'contract', false, 'Punch card full'),
  ('content.status_changed',     'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Offer approved / changes requested'),
  ('content.edited_by_stuco',    'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'STUCO edited content (major or digest)'),
  ('billing.receipt',            'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Payment receipt'),
  ('billing.renewal_reminder',   'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Renewal in 30 / 7 days'),
  ('billing.payment_failed',     'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Payment failed'),
  ('billing.guarantee_extended', 'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Student Guarantee free months'),
  ('partner.statement',          'transactional', true,  null, '{email}',       true, false, 2, 'contract', false, 'Monthly partner statement'),
  ('appeal.received',            'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Appeal received (D38, D47)'),
  ('appeal.decided',             'transactional', true,  null, '{inbox,email}', true, false, 2, 'contract', false, 'Appeal outcome with written reply (D38, D47)'),
  ('privacy_complaint.acknowledged','essential',  true,  null, '{email}',       true, false, 1, 'legitimate_interest', false, 'Privacy complaint acknowledged (D58)'),
  ('privacy_complaint.outcome',  'essential',     true,  null, '{email}',       true, false, 1, 'legitimate_interest', false, 'Privacy complaint written outcome (D58)'),
  ('legal.terms_change',         'essential',     true,  null, '{inbox,email}', true, false, 1, 'contract', false, 'Terms change notice, 30 days ahead (D56)'),
  ('marketing.stuco_announcement','marketing',    false, 'ntf_marketing', '{inbox,push,email}', false, true, 4, 'consent', true, 'STUCO news (P2)'),
  ('business.offer_message',     'business',      false, 'ntf_business',  '{push,inbox}', true, true, 5, 'consent', true, 'Business messages (P2)'),
  ('followed.new_offer',         'marketing',     false, 'ntf_followed',  '{push,inbox}', true, true, 3, 'consent', true, 'Followed business posts (P2)'),
  ('event.today',                'marketing',     false, 'ntf_events',    '{push,inbox}', true, true, 3, 'consent', true, 'Event today (P2)'),
  ('digest.weekly',              'marketing',     false, 'ntf_weekly_email', '{email}',  false, true, 4, 'consent', true, 'Weekly deals email (P2)'),
  ('sponsored.push',             'sponsored',     false, 'ntf_sponsored', '{push}',      false, true, 6, 'consent', true, 'Sponsored (P2)')
on conflict (key) do nothing;

-- ---------- Server-side feature flags (all P1b/P2 features off) ----------
insert into public.feature_flags (key, enabled, description) values
  ('events_tab',            false, 'Events tab live (P1b); P1 shows "Coming soon"'),
  ('verify_reminders',      false, 'Yearly re-check reminders (P1b)'),
  ('partner_dashboard',     false, 'Partner portal dashboard (P1b)'),
  ('owner_approval',        false, 'Owner approval of manager content (P1b)'),
  ('id_photo_verification', false, 'Student ID photo verification (P2 UK, P3 India)'),
  ('ntf_push_prompt',       false, 'Push permission prompt (P2)'),
  ('ntf_marketing',         false, 'Marketing notifications (P2)'),
  ('ntf_business',          false, 'Business messaging (P2)'),
  ('ntf_followed',          false, 'Followed business alerts (P2)'),
  ('ntf_events',            false, 'Event reminders (P2)'),
  ('ntf_weekly_email',      false, 'Weekly deals email (P2)'),
  ('ntf_sponsored',         false, 'Sponsored notifications (P2)'),
  ('boost',                 false, 'Boost (P2)'),
  ('brand_console',         false, 'Brand console (P2)')
on conflict (key) do nothing;

-- ---------- Remote app config (forced update / maintenance) ----------
insert into public.app_config (app, min_supported_version, recommended_version) values
  ('student', '1.0.0', '1.0.0'), ('business', '1.0.0', '1.0.0'), ('web', '1.0.0', '1.0.0')
on conflict (app) do nothing;
