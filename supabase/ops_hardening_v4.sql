-- ============================================================================
-- 운영 보강 v4 (2026-12) — 개발자 점검 R1·R2·E1·E2·E5·E7
-- Supabase SQL Editor 에서 통째로 실행. 여러 번 실행해도 안전(멱등).
-- 선행: sales_weekly_v3.sql (can_write_sales, sales_ingest_log)
--
--   ① R1  popup_contacts        업체 연락처(개인정보) — 저장소 JSON 대체
--   ② R2  월별 이력 원자적 교체   staging → swap_hist_from_staging (연도 단위)
--   ③ E1  app_datasets          정적 JSON 데이터셋을 업로드로 갱신(배포 불필요)
--   ④ E7  app_error_log         서버 오류 기록 (관리자 화면에서 확인)
-- ============================================================================

-- ── ① R1 업체 연락처 ─────────────────────────────────────────────────────────
-- 휴대폰·이메일이 들어 있어 RLS 켜고 정책 없음 = 클라이언트(anon/authenticated) 직접 접근 차단.
-- 읽기는 서버가 승인 사용자 확인 후 service_role 로만.
-- no(컨텍판 인하우스 번호)는 원본에 중복이 있어(예: 437, 543~545) 기본키가 아닌 일반 컬럼.
create table if not exists public.popup_contacts (
  id            bigint generated always as identity primary key,
  no            integer not null,
  industry      text,
  company       text,
  brand         text not null,
  is_first_page boolean not null default false,
  manager       text,
  field         text,
  grade         text,
  contact_name  text,
  phone         text,
  email         text,
  stage         text,
  reference     text,
  hope_store    text,
  hope_loc      text,
  progress_at   text,
  new_manager   text,
  source        text,
  imported_at   timestamptz not null default now()
);
create index if not exists idx_popup_contacts_no on public.popup_contacts (no);
alter table public.popup_contacts enable row level security;
-- 혹시 예전에 열어 둔 정책이 있으면 제거 (정책 없음 유지)
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'popup_contacts' loop
    execute format('drop policy %I on public.popup_contacts', p.policyname);
  end loop;
end $$;

-- ── ② R2 월별 이력(sales_offline_monthly_hist) 원자적 교체 ──────────────────
-- 예전: 서버가 연도 delete → 500행씩 insert (중간 실패 시 그 연도가 비어 버림).
-- 지금: staging 에 다 올린 뒤 함수 1회(트랜잭션)로 "staging 에 있는 연도만" 교체.
create table if not exists public.sales_offline_monthly_hist_staging (
  division  text not null,
  cat       text not null,
  brand     text not null,
  store     text not null,
  year      text not null,
  ym        text not null,
  sales     bigint not null default 0,
  gp        bigint not null default 0,
  area_raw  numeric not null default 0,
  store_cnt bigint not null default 0
);
create table if not exists public.sales_offline_monthly_hist_backup
  (like public.sales_offline_monthly_hist_staging including defaults);
-- 직전 교체가 건드린 연도 (백업에 행이 없던 신규 연도도 롤백 때 지우기 위해)
create table if not exists public.sales_offline_monthly_hist_backup_years (year text primary key);
alter table public.sales_offline_monthly_hist_staging      enable row level security;
alter table public.sales_offline_monthly_hist_backup       enable row level security;
alter table public.sales_offline_monthly_hist_backup_years enable row level security;

create or replace function public.clear_hist_staging()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.can_write_sales() then
    raise exception 'only owner/admin can modify sales data';
  end if;
  truncate public.sales_offline_monthly_hist_staging;
end;
$$;

create or replace function public.swap_hist_from_staging()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count bigint;
  v_years text[];
begin
  if not public.can_write_sales() then
    raise exception 'only owner/admin can replace sales data';
  end if;
  select count(*) into v_count from public.sales_offline_monthly_hist_staging;
  if v_count = 0 then
    raise exception 'staging is empty — refusing to replace sales_offline_monthly_hist';
  end if;
  select array_agg(distinct year) into v_years from public.sales_offline_monthly_hist_staging;

  -- 1) 직전 데이터 백업 (교체 대상 연도만)
  truncate public.sales_offline_monthly_hist_backup;
  truncate public.sales_offline_monthly_hist_backup_years;
  insert into public.sales_offline_monthly_hist_backup
    (division, cat, brand, store, year, ym, sales, gp, area_raw, store_cnt)
  select division, cat, brand, store, year, ym, sales, gp, area_raw, store_cnt
  from public.sales_offline_monthly_hist where year = any(v_years);
  insert into public.sales_offline_monthly_hist_backup_years (year) select unnest(v_years);

  -- 2) 원자적 교체 — 파일에 담긴 연도만, 그 외 과거 연도는 보존
  delete from public.sales_offline_monthly_hist where year = any(v_years);
  insert into public.sales_offline_monthly_hist
    (division, cat, brand, store, year, ym, sales, gp, area_raw, store_cnt)
  select division, cat, brand, store, year, ym, sales, gp, area_raw, store_cnt
  from public.sales_offline_monthly_hist_staging;
  get diagnostics v_count = row_count;

  truncate public.sales_offline_monthly_hist_staging;
  insert into public.sales_ingest_log (table_name, row_count, action, actor)
  values ('sales_offline_monthly_hist', v_count, 'swap', auth.uid());
  return v_count;
end;
$$;

create or replace function public.restore_hist_backup()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count bigint;
  v_years text[];
begin
  if not public.can_write_sales() then
    raise exception 'only owner/admin can restore sales data';
  end if;
  select array_agg(year) into v_years from public.sales_offline_monthly_hist_backup_years;
  if v_years is null then
    raise exception 'no hist backup to restore';
  end if;
  delete from public.sales_offline_monthly_hist where year = any(v_years);
  insert into public.sales_offline_monthly_hist
    (division, cat, brand, store, year, ym, sales, gp, area_raw, store_cnt)
  select division, cat, brand, store, year, ym, sales, gp, area_raw, store_cnt
  from public.sales_offline_monthly_hist_backup;
  get diagnostics v_count = row_count;
  insert into public.sales_ingest_log (table_name, row_count, action, actor)
  values ('sales_offline_monthly_hist', v_count, 'restore', auth.uid());
  return v_count;
end;
$$;

revoke all on function public.clear_hist_staging()     from public, anon;
revoke all on function public.swap_hist_from_staging() from public, anon;
revoke all on function public.restore_hist_backup()    from public, anon;
grant execute on function public.clear_hist_staging()     to authenticated, service_role;
grant execute on function public.swap_hist_from_staging() to authenticated, service_role;
grant execute on function public.restore_hist_backup()    to authenticated, service_role;

-- ── E5 당월 롤백 + 스냅샷 정리 ──────────────────────────────────────────────
-- restore_sales_backup('sales_offline_month') 는 real 만 되돌리고, 잘못 올린 업로드가 남긴
-- 주간 스냅샷은 그대로 둔다 → 이 함수로 "마지막 스냅샷 묶음 삭제 + 복원 데이터로 다시 스냅샷".
create or replace function public.restore_month_backup_with_snap()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count   bigint;
  v_last_ym text;
  v_last_d  smallint;
  v_snap_ym text;
  v_days    smallint;
begin
  if not public.can_write_sales() then
    raise exception 'only owner/admin can restore sales data';
  end if;
  v_count := public.restore_sales_backup('sales_offline_month');

  -- 1) 되돌린 업로드가 만든 스냅샷 묶음(가장 최근 created_at) 제거
  select snap_ym, snap_days into v_last_ym, v_last_d
  from public.sales_offline_month_snap order by created_at desc, id desc limit 1;
  if v_last_ym is not null then
    delete from public.sales_offline_month_snap where snap_ym = v_last_ym and snap_days = v_last_d;
  end if;

  -- 2) 복원된 데이터로 스냅샷 재생성 (swap 과 같은 규칙)
  select max(ym) into v_snap_ym from public.sales_offline_month;
  if v_snap_ym is not null then
    select coalesce(max(days), extract(day from (to_date(v_snap_ym || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day'))::smallint)
      into v_days from public.sales_offline_month where ym = v_snap_ym;
    delete from public.sales_offline_month_snap where snap_ym = v_snap_ym and snap_days = v_days;
    insert into public.sales_offline_month_snap
      (snap_ym, snap_days, ym, division, cat, brand, store, sales, gp, area_raw, store_cnt, days)
    select v_snap_ym, v_days, ym, division, cat, brand, store, sales, gp, area_raw, store_cnt, days
    from public.sales_offline_month;
  end if;
  return v_count;
end;
$$;
revoke all on function public.restore_month_backup_with_snap() from public, anon;
grant execute on function public.restore_month_backup_with_snap() to authenticated, service_role;

-- ── ③ E1 데이터셋(정적 JSON 대체) ──────────────────────────────────────────
-- 예전엔 로컬 스크립트로 src/data/*.json 을 만들어 커밋·재배포해야 갱신됐다.
-- 지금은 관리자 화면(데이터셋 갱신)에서 원본 CSV 를 올리면 여기에 저장 → 즉시 반영.
-- 행이 없으면 화면은 저장소의 정적 JSON 으로 폴백한다. 1단계: vacancy(공실해결).
create table if not exists public.app_datasets (
  key        text primary key,          -- 'vacancy' 등
  payload    jsonb not null,            -- { records: [...], resolvedCount?, ... }
  source     text,                      -- 원본 파일명
  row_count  integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.app_datasets enable row level security;   -- 정책 없음: 서버(service_role)만

-- ── ④ E7 서버 오류 기록 ────────────────────────────────────────────────────
-- instrumentation.ts onRequestError 가 기록. 관리자 '시스템 상태' 화면에서 최근 오류 확인.
create table if not exists public.app_error_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  path       text,
  method     text,
  route      text,
  kind       text,          -- render | route | action | proxy
  message    text not null,
  digest     text
);
create index if not exists idx_app_error_log_at on public.app_error_log (at desc);
alter table public.app_error_log enable row level security;  -- 정책 없음: 서버(service_role)만

-- 30일 지난 오류 기록 정리 (관리자 화면 열 때 서버가 호출)
create or replace function public.prune_app_error_log()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.app_error_log where at < now() - interval '30 days';
$$;
revoke all on function public.prune_app_error_log() from public, anon, authenticated;
grant execute on function public.prune_app_error_log() to service_role;
