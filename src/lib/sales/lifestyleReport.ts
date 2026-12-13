import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { isOthersBrand } from "./labels";
import { cumDays as cumDaysOf, daysInMonth, prevYearYm } from "./periods";
import { computeLifestyleReport, computeLifestyleTrend, isModernHouse, type LifestyleTrend, type TrendRow, type LifestyleInput, type LifestyleReport, type LifestyleScope, type NRow } from "./lifestyleReportCore";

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
  // 동일 일수 N — 당월 파일 days, 없으면 캘린더 말일. 당기·전기 공통.
  const N = raw.find((r) => r.p === cur && r.days != null)?.days ?? daysInMonth(cur);
  const rows: NRow[] = raw.map((r) => ({ brand: r.brand, store: r.store, sales: r.sales, area: r.area, p: r.p })); // area_raw=평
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
  const periodNote = throughMonth ? `1~${throughMonth}월 누적 (${dc}일)` : `연 누적 (${dc}일)`;
  return { scope: "cum", cur, prev, rows, daysCur: dc, daysPrev: dp, curLabel: `${cur} 누적`, prevLabel: `${prev} 누적`, days: dc, dayNoun: "누적일", periodNote };
}

/** 전체 / 모던하우스 제외(U4) 두 보기 — 같은 로딩 결과로 계산만 두 번. */
export interface LifestyleReportPair { all: LifestyleReport; exModern: LifestyleReport }

/** 라이프스타일 리포트 (당월 또는 누적). 데이터 없으면 null. */
export async function getLifestyleReport(scope: LifestyleScope): Promise<LifestyleReportPair | null> {
  const L = scope === "month" ? await loadMonth() : await loadCum();
  if (!L) return null;
  return { all: computeLifestyleReport(L), exModern: computeLifestyleReport(L, isModernHouse) };
}

/** 월별 추이 (U6) — 월별 이력 테이블의 최신 연도 vs 전년. 전체/모던하우스 제외. 이력 없으면 null. */
export interface LifestyleTrendPair { all: LifestyleTrend; exModern: LifestyleTrend }

export async function getLifestyleTrend(): Promise<LifestyleTrendPair | null> {
  const sb = createServiceClient();
  const { data: latest } = await sb.from("sales_offline_monthly_hist").select("ym").order("ym", { ascending: false }).limit(1);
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
