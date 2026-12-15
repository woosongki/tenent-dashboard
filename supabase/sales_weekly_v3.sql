-- ============================================================================
-- SALES v3 — 주간 보고 기반 (라이프스타일 리포트 버전업)
--
-- 적용: Supabase SQL Editor 에 이 파일 전체를 실행. 멱등(여러 번 실행해도 안전).
--       2026-12-15 갱신(스냅샷 행별 영업일수, 교체 함수 DELETE 수정) — 이미 실행했어도 한 번 더 실행하면 된다.
--       ※ 이전 버전은 교체 단계에서 "DELETE requires a WHERE clause" 로 실패했다.
--       sales.sql · sales_ingest_v2.sql 적용 여부와 무관하게 필요한 객체를 모두 만든다.
-- ⚠ 이 SQL을 실행하기 전에는 새 업로드 화면이 "DB 함수 없음" 오류로 멈춘다(의도된 가드).
--
-- ① V2 업로드 원자적 교체
--    예전 업로드는 서버 액션이 real 테이블을 통째 delete → 500행씩 insert 했다(비원자적).
--    중간 실패 시 테이블이 반쯤 빈 채로 남았다. 이제 staging 에만 적재하고 마지막에
--    swap RPC 가 트랜잭션 1회로 교체한다(직전 데이터는 *_backup 에 1단계 보관).
--    서버 액션이 관리자 확인 후 service_role 로 호출하므로 service_role 도 허용.
--
-- ① V1 주간 스냅샷
--    당월 테이블은 업로드 때마다 통째로 바뀌어 "지난주 대비"를 볼 수 없었다.
--    swap 직후 같은 트랜잭션 안에서 당월 데이터를 sales_offline_month_snap 에
--    (기준월, N일 누적) 키로 보관한다. 같은 (기준월, N일)을 다시 올리면 그 스냅샷만 교체.
-- ============================================================================

-- ── 0. 권한 헬퍼 (v2와 동일 정의) ──
create or replace function public.is_sales_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organization_members m
    where m.user_id = auth.uid() and m.role in ('owner','admin')
  );
$$;

/** 서버 액션(service_role, 관리자 확인 완료) 또는 owner/admin 세션 */
create or replace function public.can_write_sales()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(auth.role(), '') = 'service_role' or public.is_sales_admin();
$$;

-- ── 1. staging / backup (v2 정의 + 이후 추가된 컬럼까지) ──
create table if not exists public.sales_offline_month_staging (
  division text not null, cat text not null, brand text not null, store text not null,
  ym text not null, sales bigint not null default 0, gp bigint not null default 0,
  area_raw bigint not null default 0, store_cnt bigint not null default 0
);
create table if not exists public.sales_offline_month_backup (like public.sales_offline_month_staging including defaults);
create table if not exists public.sales_offline_cum_staging (
  division text not null, cat text not null, brand text not null, store text not null,
  year text not null, sales bigint not null default 0, gp bigint not null default 0,
  area_raw bigint not null default 0, store_cnt bigint not null default 0
);
create table if not exists public.sales_offline_cum_backup (like public.sales_offline_cum_staging including defaults);
create table if not exists public.sales_online_monthly_staging (
  division text not null, cat text not null, brand text not null, store text not null,
  channel text not null, ym text not null, sales bigint not null default 0
);
create table if not exists public.sales_online_monthly_backup (like public.sales_online_monthly_staging including defaults);
create table if not exists public.sales_online_cum_staging (
  division text not null, cat text not null, brand text not null, store text not null,
  channel text not null, year text not null, sales bigint not null default 0
);
create table if not exists public.sales_online_cum_backup (like public.sales_online_cum_staging including defaults);

-- v2 이후 real 에 추가된 컬럼을 staging/backup 에도 (없으면 swap 때 값이 버려진다)
alter table public.sales_offline_month_staging add column if not exists days smallint;
alter table public.sales_offline_month_backup  add column if not exists days smallint;
alter table public.sales_offline_cum_staging   add column if not exists through_ym text;
alter table public.sales_offline_cum_backup    add column if not exists through_ym text;
-- real 쪽도 보장 (구버전 DB 대비)
alter table public.sales_offline_month add column if not exists days smallint;
alter table public.sales_offline_month add column if not exists area_raw bigint not null default 0;
alter table public.sales_offline_month add column if not exists store_cnt bigint not null default 0;
alter table public.sales_offline_cum   add column if not exists through_ym text;

create table if not exists public.sales_ingest_log (
  id         bigint generated always as identity primary key,
  table_name text not null,
  row_count  bigint not null default 0,
  action     text not null default 'swap',
  actor      uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_sales_ingest_log_at on public.sales_ingest_log (created_at desc);

-- ── 2. 주간 스냅샷 (V1) ──
create table if not exists public.sales_offline_month_snap (
  id         bigint generated always as identity primary key,
  snap_ym    text not null,            -- 기준월(당월) 'YYYY-MM'
  snap_days  smallint not null,        -- N일 누적 (파일 조회기간)
  ym         text not null,            -- 행의 기간: 당월(snap_ym) 또는 전년 동월
  division   text not null, cat text not null, brand text not null, store text not null,
  sales      bigint not null default 0,
  gp         bigint not null default 0,
  area_raw   numeric not null default 0,
  store_cnt  bigint not null default 0,
  created_at timestamptz not null default now()
);
-- 행별 영업일수(2026-12 추가) — 지점·브랜드마다 영업일이 다를 때 일평당을 정확히
alter table public.sales_offline_month_snap add column if not exists days smallint;
create index if not exists idx_offmon_snap_key on public.sales_offline_month_snap (snap_ym, snap_days);
create index if not exists idx_offmon_snap_div on public.sales_offline_month_snap (snap_ym, division);
-- 읽기·쓰기 모두 서버(service_role)·정의자 함수만 — 정책 없음 = 클라이언트 접근 차단
alter table public.sales_offline_month_snap enable row level security;

-- ── 3. staging 비우기 ──
create or replace function public.clear_sales_staging(p_table text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed text[] := array['sales_offline_month','sales_offline_cum','sales_online_monthly','sales_online_cum'];
begin
  if not public.can_write_sales() then
    raise exception 'only owner/admin can modify sales data';
  end if;
  if not (p_table = any(v_allowed)) then
    raise exception 'table not allowed: %', p_table;
  end if;
  execute format('truncate public.%I', p_table || '_staging');
end;
$$;

-- ── 4. 원자적 교체 + 스냅샷 ──
create or replace function public.swap_sales_from_staging(p_table text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed text[] := array['sales_offline_month','sales_offline_cum','sales_online_monthly','sales_online_cum'];
  v_staging text := p_table || '_staging';
  v_backup  text := p_table || '_backup';
  v_cols    text;
  v_bcols   text;
  v_count   bigint;
  v_snap_ym text;
  v_days    smallint;
begin
  if not public.can_write_sales() then
    raise exception 'only owner/admin can replace sales data';
  end if;
  if not (p_table = any(v_allowed)) then
    raise exception 'table not allowed: %', p_table;
  end if;

  -- staging ∩ real 컬럼 (id 제외) — 한쪽에만 있는 컬럼 때문에 실패하지 않게
  select string_agg(quote_ident(s.column_name), ', ' order by s.ordinal_position) into v_cols
  from information_schema.columns s
  join information_schema.columns r
    on r.table_schema = 'public' and r.table_name = p_table and r.column_name = s.column_name
  where s.table_schema = 'public' and s.table_name = v_staging;
  if v_cols is null then
    raise exception 'staging table not found: %', v_staging;
  end if;
  -- 안전 가드: 빈 staging 으로 real 을 비우지 않는다
  execute format('select count(*) from public.%I', v_staging) into v_count;
  if v_count = 0 then
    raise exception 'staging is empty — refusing to replace %', p_table;
  end if;

  -- 1) 직전 데이터 백업 (backup ∩ real 컬럼)
  select string_agg(quote_ident(b.column_name), ', ' order by b.ordinal_position) into v_bcols
  from information_schema.columns b
  join information_schema.columns r
    on r.table_schema = 'public' and r.table_name = p_table and r.column_name = b.column_name
  where b.table_schema = 'public' and b.table_name = v_backup;
  execute format('truncate public.%I', v_backup);
  execute format('insert into public.%I (%s) select %s from public.%I', v_backup, v_bcols, v_bcols, p_table);

  -- 2) 원자적 교체
  -- Supabase(pg-safeupdate)는 RPC 안에서도 WHERE 없는 DELETE를 막는다 → where true (2026-12-15)
  execute format('delete from public.%I where true', p_table);
  execute format('insert into public.%I (%s) select %s from public.%I', p_table, v_cols, v_cols, v_staging);
  get diagnostics v_count = row_count;

  -- 3) 당월이면 주간 스냅샷 (V1) — 같은 (기준월, N일) 은 교체
  if p_table = 'sales_offline_month' then
    select max(ym) into v_snap_ym from public.sales_offline_month;
    select coalesce(max(days), extract(day from (to_date(v_snap_ym || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day'))::smallint)
      into v_days from public.sales_offline_month where ym = v_snap_ym;
    delete from public.sales_offline_month_snap where snap_ym = v_snap_ym and snap_days = v_days;
    insert into public.sales_offline_month_snap
      (snap_ym, snap_days, ym, division, cat, brand, store, sales, gp, area_raw, store_cnt, days)
    select v_snap_ym, v_days, ym, division, cat, brand, store, sales, gp, area_raw, store_cnt, days
    from public.sales_offline_month;
  end if;

  -- 4) staging 정리 + 이력
  execute format('truncate public.%I', v_staging);
  insert into public.sales_ingest_log (table_name, row_count, action, actor)
  values (p_table, v_count, 'swap', auth.uid());

  return v_count;
end;
$$;

-- ── 5. 롤백: 직전 backup → real (1단계) ──
create or replace function public.restore_sales_backup(p_table text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed text[] := array['sales_offline_month','sales_offline_cum','sales_online_monthly','sales_online_cum'];
  v_backup  text := p_table || '_backup';
  v_cols    text;
  v_count   bigint;
begin
  if not public.can_write_sales() then
    raise exception 'only owner/admin can restore sales data';
  end if;
  if not (p_table = any(v_allowed)) then
    raise exception 'table not allowed: %', p_table;
  end if;
  select string_agg(quote_ident(b.column_name), ', ' order by b.ordinal_position) into v_cols
  from information_schema.columns b
  join information_schema.columns r
    on r.table_schema = 'public' and r.table_name = p_table and r.column_name = b.column_name
  where b.table_schema = 'public' and b.table_name = v_backup;
  if v_cols is null then
    raise exception 'backup table not found: %', v_backup;
  end if;
  -- Supabase(pg-safeupdate)는 RPC 안에서도 WHERE 없는 DELETE를 막는다 → where true (2026-12-15)
  execute format('delete from public.%I where true', p_table);
  execute format('insert into public.%I (%s) select %s from public.%I', p_table, v_cols, v_cols, v_backup);
  get diagnostics v_count = row_count;
  insert into public.sales_ingest_log (table_name, row_count, action, actor)
  values (p_table, v_count, 'restore', auth.uid());
  return v_count;
end;
$$;

-- ── 6. RLS: staging/backup 은 정의자 함수·service_role 만 ──
do $$
declare t text;
begin
  foreach t in array array['sales_offline_month','sales_offline_cum','sales_online_monthly','sales_online_cum'] loop
    execute format('alter table public.%I enable row level security', t || '_staging');
    execute format('alter table public.%I enable row level security', t || '_backup');
  end loop;
end $$;
alter table public.sales_ingest_log enable row level security;

grant execute on function public.is_sales_admin()               to authenticated, service_role;
grant execute on function public.can_write_sales()              to authenticated, service_role;
grant execute on function public.clear_sales_staging(text)      to authenticated, service_role;
grant execute on function public.swap_sales_from_staging(text)  to authenticated, service_role;
grant execute on function public.restore_sales_backup(text)     to authenticated, service_role;

-- ============================================================================
-- ③ V6 담당자 코멘트 — 주간 보고서에 자동 포함
--   기준월(ym) 단위로 요약·브랜드·지점에 원인 메모(예: "리뉴얼로 1주 휴점").
--   같은 대상은 1건(덮어쓰기). 읽기·쓰기는 서버(승인 사용자 확인 후 service_role)만.
-- ============================================================================
create table if not exists public.sales_report_comments (
  id          bigint generated always as identity primary key,
  scope       text not null default 'lifestyle',
  ym          text not null,
  target_type text not null check (target_type in ('summary', 'brand', 'store')),
  target_key  text not null default '',
  body        text not null check (char_length(body) between 1 and 1000),
  author_id   uuid,
  author_name text,
  updated_at  timestamptz not null default now(),
  unique (scope, ym, target_type, target_key)
);
create index if not exists idx_sales_report_comments_ym on public.sales_report_comments (scope, ym);
alter table public.sales_report_comments enable row level security;

-- ============================================================================
-- ④ V8 면적 소수점 보존
--   area_raw 가 bigint 라 ERP 면적 929.5평이 930평으로 반올림 → 일평당 약 0.05% 오차.
--   numeric 으로 바꾸고 업로드 파서도 소수 둘째 자리까지 보낸다(이 SQL 실행 후 업로드).
--   bigint → numeric 은 값 손실 없는 확장이라 기존 데이터 그대로 유지.
-- ============================================================================
do $$
declare t text;
begin
  foreach t in array array[
    'sales_offline_month', 'sales_offline_month_staging', 'sales_offline_month_backup',
    'sales_offline_cum',   'sales_offline_cum_staging',   'sales_offline_cum_backup',
    'sales_offline_monthly_hist'
  ] loop
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = t and column_name = 'area_raw' and data_type <> 'numeric') then
      execute format('alter table public.%I alter column area_raw type numeric using area_raw::numeric', t);
    end if;
  end loop;
end $$;
