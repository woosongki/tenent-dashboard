import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { isOthersBrand } from "./labels";
import { cumDays as cumDaysOf, daysInMonth, prevYearYm } from "./periods";
import { COMMENT_SCOPE, compareSnapshots, computeLifestyleReport, computeLifestyleTrend, isModernHouse, snapshotPoint, type LifestyleTrend, type ReportComment, type TrendRow, type LifestyleInput, type LifestyleReport, type LifestyleScope, type NRow } from "./lifestyleReportCore";

// 라이프스타일 부문 실적 리포트 — "면적 늘어서 오른 것 아니냐" 도전에 답하기 위한 성장 분해.
//
// 당월(sales_offline_month) / 누적(sales_offline_cum) 두 모드 공용.
//   · 당월: 저장 area_raw = 평. 조회 시 N(파일 "N일누적", 없으면 말일)로 일평당 정규화.
//   · 누적: 저장 area_raw = 평·일(ERP가 연초~기준월 경과일 반영). 면적(평) = area_raw ÷ cumDays.
//   두 모드 모두 내부적으로 면적(평)으로 통일하고, 일평당매출 = 매출 ÷ (면적 × 기간일수).
//
// 성장 분해: 당기 매출 증감(ΔS)을 대칭(Shapley) 분해로 면적효과/좌판효율효과로 가른다.
//   신규 출점은 전년 없음 → 전액 신규 기여. (UI에서 면적효과=평수증가는 신규출점으로 합산 표기)
//
// 라이프스타일 = division "기타"(displayDivision: 기타→라이프스타일). '그외' 브랜드는 제외.

// 타입·계산은 lifestyleReportCore.ts (순수 함수, 테스트 대상). 기존 import 경로 유지를 위해 재수출.
export type { LifestyleReport, LifestyleScope, LifestyleStoreLine, LifestyleBrandLine, LifestyleTrend, StoreKind } from "./lifestyleReportCore";
const LIFESTYLE_DIVISION = "기타";
type Loaded = LifestyleInput;

async function fetchRaw(table: string, col: string, periods: string[], withDays: boolean) {
  const sb = createServiceClient();
  const cols = withDays ? `brand,store,sales,area_raw,days,${col}` : `brand,store,sales,area_raw,${col}`;
  const out: { brand: string; store: string; sales: number; area: number; days: number | null; p: string }[] = [];
  let from = 0; const PAGE = 1000;
  for (;;) {
    const { data, error } = await sb.from(table).select(cols)
      .eq("division", LIFESTYLE_DIVISION).in(col, periods)
      .order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(`lifestyleReport(${table}): ${error.message}`);
    const batch = (data ?? []) as unknown as Record<string, unknown>[];
    for (const r of batch) out.push({
      brand: String(r.brand ?? ""), store: String(r.store ?? ""),
      sales: Number(r.sales) || 0, area: Number(r.area_raw) || 0,
      days: r.days == null ? null : Number(r.days), p: String(r[col] ?? ""),
    });
    if (batch.length < PAGE) break;
    from += PAGE;
  }
  return out;
}

async function loadMonth(): Promise<Loaded | null> {
  const sb = createServiceClient();
  const { data: latest } = await sb.from("sales_offline_month").select("ym").order("ym", { ascending: false }).limit(1).maybeSingle();
  const cur = (latest?.ym as string | undefined) ?? null;
  if (!cur) return null;
  const prev = prevYearYm(cur);
  const raw = (await fetchRaw("sales_offline_month", "ym", [cur, prev], true)).filter((r) => !isOthersBrand(r.brand));
  if (raw.length === 0) return null;
  // 기간 일수 N = 당기 행 일수의 최댓값(파일 조회기간). 없으면 캘린더 말일. 당기·전기 공통 기본값.
  // 행마다 영업일수가 다르면(2~6일 등) 그 행은 자기 일수로 평·일을 계산한다.
  const curDays = raw.filter((r) => r.p === cur && r.days != null).map((r) => r.days as number);
  const N = curDays.length ? Math.max(...curDays) : daysInMonth(cur);
  const rows: NRow[] = raw.map((r) => ({ brand: r.brand, store: r.store, sales: r.sales, area: r.area, p: r.p, days: r.days })); // area_raw=평
  const monthNo = Number(cur.slice(5, 7));
  const periodNote = N < daysInMonth(cur) ? `${monthNo}월 1~${N}일 누적 (월 중간)` : `${monthNo}월 전체 (${N}일)`;
  return { scope: "month", cur, prev, rows, daysCur: N, daysPrev: N, curLabel: cur, prevLabel: prev, days: N, dayNoun: "영업일", periodNote };
}

async function loadCum(): Promise<Loaded | null> {
  const sb = createServiceClient();
  const { data } = await sb.from("sales_offline_cum").select("year, through_ym").order("year", { ascending: false }).limit(1);
  const cur = (data?.[0]?.year as string | undefined) ?? null;
  if (!cur) return null;
  const through = (data?.[0]?.through_ym as string | null | undefined) ?? null;
  const prev = String(Number(cur) - 1);
  const prevThrough = through ? `${prev}-${through.slice(5, 7)}` : null;
  const dc = cumDaysOf(cur, through), dp = cumDaysOf(prev, prevThrough);
  const raw = (await fetchRaw("sales_offline_cum", "year", [cur, prev], false)).filter((r) => !isOthersBrand(r.brand));
  if (raw.length === 0) return null;
  // area_raw = 평·일 → 면적(평) = area_raw ÷ 기간 누적일수(cur/prev 각각).
  const rows: NRow[] = raw.map((r) => ({
    brand: r.brand, store: r.store, sales: r.sales, p: r.p,
    area: r.area / (r.p === cur ? dc : dp),
  }));
  const throughMonth = through ? Number(through.slice(5, 7)) : null;
  const periodNote = throughMonth === 12
    ? `연간 마감 1~12월 (${dc}일)`
    : throughMonth ? `1~${throughMonth}월 누적 (${dc}일)` : `연 누적 (${dc}일)`;
  return { scope: "cum", cur, prev, rows, daysCur: dc, daysPrev: dp, curLabel: `${cur} 누적`, prevLabel: `${prev} 누적`, days: dc, dayNoun: "누적일", periodNote, through };
}

/** 전체 / 모던하우스 제외(U4) 두 보기 — 같은 로딩 결과로 계산만 두 번. */
export interface LifestyleReportPair { all: LifestyleReport; exModern: LifestyleReport }

/** 라이프스타일 리포트 (당월 또는 누적). 데이터 없으면 null. */
/** 부가 데이터(스냅샷·코멘트) 실패를 화면 경고로 올리는 콜백 (R4). 본문은 그대로 살린다. */
export type LoadWarn = (message: string) => void;

function hint(msg: string, sqlFile: string): string {
  return /relation .* does not exist|could not find the table|column .* does not exist/i.test(msg)
    ? `${msg} — supabase/${sqlFile} 실행 필요`
    : msg;
}

export async function getLifestyleReport(scope: LifestyleScope, warn?: LoadWarn): Promise<LifestyleReportPair | null> {
  const L = scope === "month" ? await loadMonth() : await loadCum();
  if (!L) return null;
  const pair = { all: computeLifestyleReport(L), exModern: computeLifestyleReport(L, isModernHouse) };
  if (scope === "month") await attachWeekly(L, pair, warn);
  // 코멘트: 당월은 기준월(YYYY-MM), 누적은 연도(YYYY) 단위 — 누적 마감 피드백(26년 마감 보고)
  const comments = await loadComments(scope, L.cur, warn);
  pair.all.comments = comments;
  pair.exModern.comments = comments;
  return pair;
}

/** 담당자 코멘트(V6) — 테이블이 없으면(SQL 미적용) 빈 목록. */
async function loadComments(scope: LifestyleScope, period: string, warn?: LoadWarn): Promise<ReportComment[]> {
  const { data, error } = await createServiceClient().from("sales_report_comments")
    .select("target_type, target_key, body, author_name, updated_at")
    .eq("scope", COMMENT_SCOPE[scope]).eq("ym", period);
  if (error) {
    console.error("[lifestyleReport] 코멘트 로드 건너뜀:", error.message);
    warn?.(`담당자 코멘트를 불러오지 못했습니다: ${hint(error.message, "sales_weekly_v3.sql")}`);
    return [];
  }
  return (data ?? []).map((r) => ({
    targetType: r.target_type as ReportComment["targetType"], targetKey: String(r.target_key ?? ""),
    body: String(r.body), authorName: (r.author_name as string | null) ?? null, updatedAt: String(r.updated_at),
  }));
}

/**
 * 당월 주간 비교(V1): 같은 기준월 스냅샷(sales_offline_month_snap)으로
 *   · series — 업로드된 N일 누적 시점마다 매출·전년비·일평당
 *   · week   — 직전 스냅샷(현재보다 일수가 작은 것 중 최대) 대비 변화
 * 스냅샷 테이블이 없거나(SQL 미적용) 비어 있으면 조용히 건너뛴다.
 */
async function attachWeekly(L: Loaded, pair: LifestyleReportPair, warn?: LoadWarn): Promise<void> {
  const byDays = new Map<number, NRow[]>();
  try {
    const sb = createServiceClient();
    let from = 0; const PAGE = 1000;
    // 행별 영업일수(days) 컬럼은 2026-12-15 SQL 갱신분 — 아직 없으면 일수 없이 읽는다(기간 일수로 대체).
    let cols = "snap_days, ym, brand, store, sales, area_raw, days";
    for (;;) {
      const { data, error } = await sb.from("sales_offline_month_snap")
        .select(cols)
        .eq("snap_ym", L.cur).eq("division", LIFESTYLE_DIVISION)
        .order("id", { ascending: true }).range(from, from + PAGE - 1);
      if (error && cols.endsWith(", days") && /days/.test(error.message)) { cols = cols.replace(", days", ""); continue; }
      if (error) throw new Error(error.message);
      const batch = (data ?? []) as unknown as { snap_days: number; ym: string; brand: string; store: string; sales: number; area_raw: number | string; days?: number | null }[];
      for (const r of batch) {
        if (isOthersBrand(r.brand)) continue;
        const d = Number(r.snap_days);
        const arr = byDays.get(d) ?? [];
        arr.push({ brand: r.brand, store: r.store, sales: Number(r.sales) || 0, area: Number(r.area_raw) || 0, p: r.ym, days: r.days == null ? null : Number(r.days) });
        byDays.set(d, arr);
      }
      if (batch.length < PAGE) break;
      from += PAGE;
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[lifestyleReport] 주간 스냅샷 로드 건너뜀:", msg);
    warn?.(`주간 스냅샷(전주 대비)을 불러오지 못했습니다: ${hint(msg, "sales_weekly_v3.sql")}`);
    return;
  }
  const nowDays = L.daysCur;
  for (const [key, exclude] of [["all", undefined], ["exModern", isModernHouse]] as const) {
    const now = pair[key];
    const reportFor = (days: number, rows: NRow[]) =>
      computeLifestyleReport({ ...L, rows, daysCur: days, daysPrev: days, days }, exclude);
    const points = [...byDays.entries()]
      .filter(([d]) => d !== nowDays)                 // 현재 시점은 실제 테이블 값으로
      .map(([d, rows]) => ({ d, r: reportFor(d, rows) }));
    now.series = [...points.map(({ d, r }) => snapshotPoint(r, d)), snapshotPoint(now, nowDays)]
      .sort((a, b) => a.days - b.days);
    const before = points.filter(({ d }) => d < nowDays).sort((a, b) => b.d - a.d)[0];
    now.week = before ? compareSnapshots(now, before.r, nowDays, before.d) : null;
  }
}

/** 월별 추이 (U6) — 월별 이력 테이블의 최신 연도 vs 전년. 전체/모던하우스 제외. 이력 없으면 null. */
export interface LifestyleTrendPair { all: LifestyleTrend; exModern: LifestyleTrend }

export async function getLifestyleTrend(): Promise<LifestyleTrendPair | null> {
  const sb = createServiceClient();
  const { data: latest, error: latestErr } = await sb.from("sales_offline_monthly_hist").select("ym").order("ym", { ascending: false }).limit(1);
  if (latestErr) throw new Error(`lifestyleTrend: ${latestErr.message}`);
  const latestYm = latest?.[0]?.ym as string | undefined;
  if (!latestYm) return null;
  const year = latestYm.slice(0, 4), prevYear = String(Number(year) - 1);
  const rows: TrendRow[] = [];
  let from = 0; const PAGE = 1000;
  for (;;) {
    const { data, error } = await sb.from("sales_offline_monthly_hist")
      .select("brand, ym, sales, area_raw")
      .eq("division", LIFESTYLE_DIVISION).in("year", [year, prevYear])
      .order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(`lifestyleTrend: ${error.message}`);
    const batch = (data ?? []) as { brand: string; ym: string; sales: number; area_raw: number }[];
    for (const r of batch) {
      if (isOthersBrand(r.brand)) continue;
      rows.push({ brand: r.brand, ym: r.ym, sales: Number(r.sales) || 0, areaDays: Number(r.area_raw) || 0 });
    }
    if (batch.length < PAGE) break;
    from += PAGE;
  }
  if (rows.length === 0) return null;
  return {
    all: computeLifestyleTrend(rows, year, prevYear),
    exModern: computeLifestyleTrend(rows, year, prevYear, isModernHouse),
  };
}
