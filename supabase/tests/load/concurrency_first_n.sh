#!/usr/bin/env bash
# scripts/concurrency_first_n.sh — run against LOCAL Supabase only.
set -euo pipefail
DB="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"

# 1. Fixture (committed, in its own schema so it is easy to drop).
psql "$DB" -v ON_ERROR_STOP=1 <<'SQL'
select tests.make_world();
select tests.make_offer('race', p_qty => 50);
select tests.make_student('race_' || g) from generate_series(1, 300) g;
SQL
OFFER=$(psql "$DB" -Atc "select tests.id('race')")
BRANCH=$(psql "$DB" -Atc "select tests.id('branch_a')")

# 2. 300 calls, 50 at a time. Failures (sold_out) are expected.
seq 1 300 | xargs -P 50 -I{} psql "$DB" -qAtc \
  "select public.redeem_offer(tests.id('race_{}'), '$OFFER', '$BRANCH', 'swipe',
                              gen_random_uuid()::text, 'confirmed', 5, 10)" >/dev/null 2>&1 || true

# 3. Assertions.
psql "$DB" -v ON_ERROR_STOP=1 <<SQL
do \$\$
declare n int; c int; s text;
begin
  select count(*) into n from public.redemptions where offer_id = '$OFFER' and reversed_at is null;
  select redeemed_count, status into c, s from public.offers where id = '$OFFER';
  if n <> 50 or c <> 50 or s <> 'sold_out' then
    raise exception 'FAIL: redemptions=%, counter=%, status=%', n, c, s;
  end if;
  raise notice 'PASS: exactly 50 redemptions, counter 50, sold_out';
end \$\$;
SQL

# 4. Clean up: reset the local DB afterwards.
echo "Run 'supabase db reset' to remove the race fixtures."
