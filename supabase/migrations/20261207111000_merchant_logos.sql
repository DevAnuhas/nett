-- Reviewed public merchant identity and Nett's own raster copies. These tables never refer to a
-- transaction, bank descriptor, workspace, or customer. Only published copies can be served.
create table nett.merchant_logo_sources (
  merchant_key text primary key check (char_length(merchant_key) between 1 and 160),
  source jsonb not null check (jsonb_typeof(source) = 'object' and octet_length(source::text) <= 4096),
  revision uuid not null default gen_random_uuid(),
  last_app_store_failure text check (last_app_store_failure in (
    'permission_missing', 'lookup_unavailable', 'ambiguous_match', 'unverified_identity', 'artwork_unavailable'
  )),
  checked_at timestamptz
);

create table nett.merchant_logo_assets (
  id uuid primary key default gen_random_uuid(),
  merchant_key text not null references nett.merchant_logo_sources (merchant_key) on delete cascade,
  revision uuid not null,
  origin text not null check (origin in ('app_store', 'site_icon', 'favicon')),
  source_url text not null check (char_length(source_url) <= 2048 and source_url like 'https://%'),
  png bytea not null check (octet_length(png) between 8 and 262144 and
    substring(png from 1 for 8) = decode('89504e470d0a1a0a', 'hex')),
  png_hash bytea generated always as (sha256(png)) stored,
  width integer not null check (width between 16 and 256),
  height integer not null check (height between 16 and 256),
  status text not null default 'review' check (status in ('review', 'approved', 'rejected', 'superseded')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  unique (merchant_key, revision, source_url, origin, png_hash)
);
create unique index merchant_logo_approved_idx on nett.merchant_logo_assets (merchant_key) where status = 'approved';

alter table nett.merchant_logo_sources enable row level security;
alter table nett.merchant_logo_sources force row level security;
alter table nett.merchant_logo_assets enable row level security;
alter table nett.merchant_logo_assets force row level security;
revoke all on nett.merchant_logo_sources, nett.merchant_logo_assets from public, anon, authenticated;
grant select, insert, update on nett.merchant_logo_sources, nett.merchant_logo_assets to authenticated;
create policy logo_source_admin on nett.merchant_logo_sources to authenticated
  using ((select nett.is_admin())) with check ((select nett.is_admin()));
create policy logo_asset_admin on nett.merchant_logo_assets to authenticated
  using ((select nett.is_admin())) with check ((select nett.is_admin()));

-- Pixel data is read from this narrow projection. Review assets remain available only to admins.
create function nett.published_merchant_logo(p_id uuid) returns bytea
language sql stable security definer set search_path = '' as $$
  select a.png from nett.merchant_logo_assets a
  join nett.merchant_logo_sources m on (m.merchant_key, m.revision) = (a.merchant_key, a.revision)
  where a.id = p_id and a.status = 'approved'
$$;
create function nett.published_merchant_logos(p_keys text[]) returns table(merchant_key text, logo_id uuid)
language sql stable security definer set search_path = '' as $$
  select a.merchant_key, a.id from nett.merchant_logo_assets a
  join nett.merchant_logo_sources m on (m.merchant_key, m.revision) = (a.merchant_key, a.revision)
  where cardinality(p_keys) <= 100 and a.merchant_key = any(p_keys) and a.status = 'approved'
$$;
revoke all on function nett.published_merchant_logo(uuid), nett.published_merchant_logos(text[]) from public, anon;
grant execute on function nett.published_merchant_logo(uuid) to nett_app, service_role;
grant execute on function nett.published_merchant_logos(text[]) to authenticated;

-- Claim one reviewed public source per hourly tick. The claim commits before any fetch.
create function nett.claim_merchant_logo_check(p_now timestamptz)
returns table(merchant_key text, source jsonb, revision uuid)
language sql volatile security definer set search_path = '' as $$
  with due as (
    select m.merchant_key from nett.merchant_logo_sources m
    where m.checked_at is null or m.checked_at < p_now - interval '7 days'
    order by m.checked_at nulls first, m.merchant_key limit 1 for update skip locked
  )
  update nett.merchant_logo_sources m set checked_at = p_now
  from due where m.merchant_key = due.merchant_key
  returning m.merchant_key, m.source, m.revision
$$;

create function nett.save_scheduled_merchant_logo(
  p_key text, p_revision uuid, p_origin text, p_url text, p_png bytea, p_width int, p_height int,
  p_app_store_failure text
) returns void language sql volatile security definer set search_path = '' as $$
  with source as (
    update nett.merchant_logo_sources m set last_app_store_failure = p_app_store_failure
    where m.merchant_key = p_key and m.revision = p_revision returning m.merchant_key, m.revision
  )
  insert into nett.merchant_logo_assets (merchant_key, revision, origin, source_url, png, width, height)
  select s.merchant_key, s.revision, p_origin, p_url, p_png, p_width, p_height
  from source s where p_png is not null
  on conflict (merchant_key, revision, source_url, origin, png_hash) do nothing
$$;
revoke all on function nett.claim_merchant_logo_check(timestamptz),
  nett.save_scheduled_merchant_logo(text, uuid, text, text, bytea, int, int, text) from public, anon, authenticated;
grant execute on function nett.claim_merchant_logo_check(timestamptz),
  nett.save_scheduled_merchant_logo(text, uuid, text, text, bytea, int, int, text) to nett_app, service_role;
