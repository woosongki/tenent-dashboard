// 라이프스타일 리포트 계산 코어 — 순수 함수(DB·server-only 의존 없음, 테스트 대상).
// 로딩(DB 조회·기간 결정)은 lifestyleReport.ts, 계산은 여기.
//
// 성장 분해 불변식: 신규출점 + 평수증가효과 + 기존점매출 + 퇴점 = 당기매출 − 전기매출 (정확히).
//
// 지점 분류 (D3, 2026-12 수정)
//   · 신규: 전기 매출 없음, 당기 매출 있음
//   · 퇴점: 당기 매출 없음, 전기 매출 있음
//   · 기존: 양쪽 매출 있음. 양쪽 면적이 모두 확인되면 대칭(Shapley) 분해로 면적/효율 효과를 가르고,
//           면적이 한쪽이라도 0이면 '면적 미확인'으로 표시하고 증감 전체를 기존점 매출로 둔다.
//     예전엔 면적 0인 기존 지점을 '신규'로 분류해 당기 매출 전체를 신규출점으로 잡고
//     전기 매출은 어디에도 빼지 않아 분해 합이 실제 증감과 맞지 않았다.
//
// 면적 미매칭 매출 (D4)
//   업로드 때 평당 시트와 매칭 안 된 브랜드는 면적 0으로 저장된다. 그 매출을 일평당 분자에 넣으면
//   일평당매출이 부풀려지므로, 일평당·면적효과 계산은 면적이 있는 행(매칭 매출)만으로 하고,
//   미매칭 매출의 증감은 기존점 매출로 둔다(합 불변식 유지).

import { decomposeSymmetric } from "./decompose";
import { computeDecomposition, type Decomposition } from "./diagnose";
import type { OffRank, OffSub } from "./queries";

export type LifestyleScope = "month" | "cum";
export type StoreKind = "existing" | "new" | "closed";

/**
 * 정규화 입력 행: 면적은 평(area). p = 기간 키(당기 cur / 전기 prev).
 * days = 그 행의 영업일수(당월 파일 평당 시트, 지점·브랜드마다 다를 수 있음). 없으면 기간 일수.
 */
export interface NRow { brand: string; store: string; sales: number; area: number; p: string; days?: number | null }

export interface LifestyleInput {
  scope: LifestyleScope;
  cur: string; prev: string; rows: NRow[];
  daysCur: number; daysPrev: number;
  curLabel: string; prevLabel: string; days: number; dayNoun: string; periodNote: string;
  /** 누적 마감월 'YYYY-MM' (누적만) — 12월이면 연간 마감 */
  through?: string | null;
}

export interface LifestyleStoreLine {
  store: string;
  kind: StoreKind;
  /** 기존점인데 당기·전기 중 면적이 0 → 면적/효율 분해 불가 (D3) */
  areaUnknown: boolean;
  /** 당기 매출 중 면적 미매칭 비중(%) — 일평당 계산에서 제외된 몫 (D4) */
  unmatchedPct: number;
  areaCur: number; areaPrev: number; areaDelta: number;       // 평
  dppCur: number; dppPrev: number; dppGrowthPct: number;      // 일평당매출(원/평·일, 매칭 매출 기준)
  salesCur: number; salesPrev: number; salesDelta: number;    // 원
  salesGrowthPct: number;
  areaEffect: number;   // 원 — 기존점 매출증감 중 면적 기여 (신규/퇴점/면적미확인=0)
  effEffect: number;    // 원 — 기존점 매출증감 중 좌판효율 기여 (+ 미매칭 매출 증감)
  /** 지점 내 브랜드 단위 매출증감분해 (신규/평수증가/기존/퇴점 + TOP5). 비교 대상 없으면 undefined. */
  decomposition?: Decomposition;
}

/** 브랜드별 성장 분해 (U3) — 지점×브랜드 단위로 분해해 브랜드로 합산. 합 = 브랜드 매출 증감. */
export interface LifestyleBrandLine {
  brand: string;
  storesCur: number; storesPrev: number;
  salesCur: number; salesPrev: number; salesDelta: number; salesGrowthPct: number;
  /** 신규출점(신규 입점 지점 + 기존 지점 평수증가 효과) */
  newExpand: number;
  /** 기존점 매출(동일면적 성장 + 면적 미확인·미매칭 증감) */
  existing: number;
  /** 퇴점 지점 손실 (음수) */
  closed: number;
  areaCur: number; areaPrev: number;
  dppCur: number; dppPrev: number; dppGrowthPct: number;
}

/** 브랜드×지점 칸 (V3 매트릭스) */
export interface LifestyleCell {
  brand: string; store: string; kind: StoreKind;
  salesCur: number; salesPrev: number; salesGrowthPct: number;
  dppCur: number; dppPrev: number; dppGrowthPct: number;
  areaCur: number; areaPrev: number;
}

export interface LifestyleReport {
  scope: LifestyleScope;
  /** 기준 기간 키 — 당월 'YYYY-MM', 누적 'YYYY'. 코멘트 저장 키 */
  period: string;
  /** 누적 마감월 'YYYY-MM' (누적만) */
  through?: string | null;
  curLabel: string; prevLabel: string; days: number; dayNoun: string;
  /** 실제 집계 구간 설명 (U5) — 예: "12월 1~6일 누적 (월 중간)", "1~11월 누적" */
  periodNote: string;
  totals: {
    salesCur: number; salesPrev: number; salesDelta: number; salesGrowthPct: number;
    areaCur: number; areaPrev: number; areaDelta: number; areaGrowthPct: number;
    dppCur: number; dppPrev: number; dppGrowthPct: number;
    storeCur: number; storePrev: number;
    /** 신규·퇴점 지점 수 (U2) */
    storeNew: number; storeClosed: number;
    /** 면적 미매칭 매출 (D4) — 일평당 계산에서 제외 */
    unmatchedCur: number; unmatchedPrev: number;
  };
  decomposition: {
    newStore: number; closedStore: number; existingArea: number; existingEff: number;
    total: number;
    existingSalesGrowthPct: number; existingDppGrowthPct: number; existingCount: number;
    /** 면적 미확인 기존점 수 (D3) — 동일면적 성장률 계산에서 제외 */
    areaUnknownCount: number;
  };
  stores: LifestyleStoreLine[];
  brands: LifestyleBrandLine[];
  /** 브랜드×지점 칸 (V3) */
  cells: LifestyleCell[];
  /** 당월 주간 비교 (V1) — 같은 달의 직전 스냅샷 대비. 스냅샷이 없으면 null/undefined. */
  week?: WeekCompare | null;
  /** 당월 주차별 누적 추이 (V1) — 업로드된 스냅샷마다 1점, 일수 오름차순 */
  series?: SnapshotPoint[];
  /** 담당자 코멘트 (V6) — 당월은 기준월, 누적은 연도 단위(1~11월→1~12월 갱신에도 유지) */
  comments?: ReportComment[];
}

/** 코멘트 저장 scope (sales_report_comments.scope) — 당월/누적 분리 */
export const COMMENT_SCOPE: Record<LifestyleScope, string> = { month: "lifestyle", cum: "lifestyle_cum" };
/** 코멘트 기간 키 형식 — 당월 'YYYY-MM', 누적 'YYYY' */
export function isValidCommentPeriod(scope: LifestyleScope, period: string): boolean {
  return scope === "month" ? /^\d{4}-\d{2}$/.test(period) : /^\d{4}$/.test(period);
}

export type CommentTarget = "summary" | "brand" | "store";
export interface ReportComment {
  targetType: CommentTarget; targetKey: string; body: string;
  authorName: string | null; updatedAt: string;
}
export const commentKey = (t: CommentTarget, k: string) => `${t}|${k}`;

// ── 주간 스냅샷 비교 (V1) ─────────────────────────────────────────────────
export interface SnapshotPoint {
  days: number;
  salesCur: number; salesPrev: number; growthPct: number;
  dppCur: number; dppPrev: number; dppGrowthPct: number;
}
/** 직전 스냅샷 대비 한 단위(브랜드·지점)의 변화 */
export interface WeekDelta {
  /** 이번 주 증분 매출(누적 차이) — 당년 / 전년 같은 구간 */
  weekCur: number; weekPrev: number; weekGrowthPct: number;
  /** 누적 전년비: 지난 스냅샷 → 이번 */
  yoyBefore: number; yoyNow: number; yoyDeltaPp: number;
}
export interface WeekCompare {
  beforeDays: number; nowDays: number;
  total: WeekDelta;
  dppBefore: number; dppNow: number;
  brands: Record<string, WeekDelta>;
  stores: Record<string, WeekDelta>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const pct1 = (num: number, den: number) => (den ? +((num / den) * 100).toFixed(1) : 0);
/** 일평당 = 매칭 매출 ÷ 평·일(행별 면적 × 행별 영업일수 합) */
const dppOf = (s: number, areaDays: number) => (areaDays > 0 ? s / areaDays : 0);

/** 당기(1)/전기(0) 집계: 매출 s, 매칭 매출 m(면적 있는 행), 면적 a(평), 평·일 ad */
interface Agg { s1: number; s0: number; m1: number; m0: number; a1: number; a0: number; ad1: number; ad0: number }
const emptyAgg = (): Agg => ({ s1: 0, s0: 0, m1: 0, m0: 0, a1: 0, a0: 0, ad1: 0, ad0: 0 });

function addRow(e: Agg, r: NRow, cur: string, prev: string, dc: number, dp: number) {
  if (r.p === cur) {
    e.s1 += r.sales; e.a1 += r.area;
    if (r.area > 0) { e.m1 += r.sales; e.ad1 += r.area * (r.days && r.days > 0 ? r.days : dc); }
  } else if (r.p === prev) {
    e.s0 += r.sales; e.a0 += r.area;
    if (r.area > 0) { e.m0 += r.sales; e.ad0 += r.area * (r.days && r.days > 0 ? r.days : dp); }
  }
}

/**
 * 한 단위(지점)의 분류·분해. 반환 효과의 합은 항상 s1 − s0.
 * newEff/closedEff 는 각각 신규·퇴점 버킷 몫(신규/퇴점이 아니면 0).
 */
export function classifyAndSplit(e: Agg): {
  kind: StoreKind | null; areaUnknown: boolean;
  newEff: number; closedEff: number; areaEffect: number; effEffect: number;
} {
  const { s1, s0, m1, m0, a1, a0 } = e;
  const delta = s1 - s0;
  if (s1 <= 0 && s0 <= 0) return { kind: null, areaUnknown: false, newEff: 0, closedEff: 0, areaEffect: 0, effEffect: 0 };
  if (s1 <= 0) return { kind: "closed", areaUnknown: false, newEff: 0, closedEff: delta, areaEffect: 0, effEffect: 0 };
  if (s0 <= 0) return { kind: "new", areaUnknown: false, newEff: delta, closedEff: 0, areaEffect: 0, effEffect: 0 };
  // 기존점
  if (a1 > 0 && a0 > 0 && m1 > 0 && m0 > 0) {
    const { areaEffect, effEffect } = decomposeSymmetric(m1, m0, a1, a0);   // 합 = m1 − m0
    // 미매칭 매출 증감은 기존점 매출로 (합 불변식 유지)
    return { kind: "existing", areaUnknown: false, newEff: 0, closedEff: 0, areaEffect, effEffect: effEffect + (s1 - m1) - (s0 - m0) };
  }
  return { kind: "existing", areaUnknown: true, newEff: 0, closedEff: 0, areaEffect: 0, effEffect: delta };
}

/** 라이프스타일 리포트 계산 (순수). excludeBrand 가 주어지면 그 브랜드 행을 빼고 계산. */
export function computeLifestyleReport(L: LifestyleInput, excludeBrand?: (brand: string) => boolean): LifestyleReport {
  const { cur, prev, daysCur: dc, daysPrev: dp } = L;
  const rows = excludeBrand ? L.rows.filter((r) => !excludeBrand(r.brand)) : L.rows;

  const byStore = new Map<string, Agg>();
  const byStoreBrand = new Map<string, Map<string, Agg>>();
  for (const r of rows) {
    const e = byStore.get(r.store) ?? emptyAgg();
    addRow(e, r, cur, prev, dc, dp);
    byStore.set(r.store, e);
    let bm = byStoreBrand.get(r.store);
    if (!bm) { bm = new Map(); byStoreBrand.set(r.store, bm); }
    const be = bm.get(r.brand) ?? emptyAgg();
    addRow(be, r, cur, prev, dc, dp);
    bm.set(r.brand, be);
  }

  const stores: LifestyleStoreLine[] = [];
  let newStore = 0, closedStore = 0, existingArea = 0, existingEff = 0;
  let exM1 = 0, exM0 = 0, exAD1 = 0, exAD0 = 0, existingCount = 0, areaUnknownCount = 0;

  for (const [store, e] of byStore) {
    const c = classifyAndSplit(e);
    if (!c.kind) continue;
    newStore += c.newEff; closedStore += c.closedEff;
    existingArea += c.areaEffect; existingEff += c.effEffect;
    if (c.kind === "existing") {
      existingCount++;
      if (c.areaUnknown) areaUnknownCount++;
      else { exM1 += e.m1; exM0 += e.m0; exAD1 += e.ad1; exAD0 += e.ad0; }
    }

    const dppCur = dppOf(e.m1, e.ad1);
    const dppPrev = dppOf(e.m0, e.ad0);

    // 브랜드 단위 매출증감분해 — 지점 행 펼침 시 워터폴/TOP5 렌더 입력.
    const brandMap = byStoreBrand.get(store);
    let decomposition: Decomposition | undefined;
    if (brandMap && brandMap.size > 0) {
      const bySub: OffSub[] = [];
      for (const [brand, ba] of brandMap) {
        const bDppCur = Math.round(dppOf(ba.m1, ba.ad1));
        const bDppPrev = Math.round(dppOf(ba.m0, ba.ad0));
        bySub.push({
          key: brand, s: ba.s1, ps: ba.s0, g: 0, pg: 0,
          growthS: ba.s1 - ba.s0, growthPct: pct1(ba.s1 - ba.s0, ba.s0),
          growthG: 0, growthGPct: 0,
          area: round1(ba.a1), prevArea: round1(ba.a0),
          dppSales: bDppCur, prevDppSales: bDppPrev, dppSalesGrowthPct: pct1(bDppCur - bDppPrev, bDppPrev),
          storeCnt: 1, closed: ba.s1 <= 0 && ba.s0 > 0,
        });
      }
      bySub.sort((a, b) => b.s - a.s);
      const offRank: OffRank = {
        key: store, s: e.s1, ps: e.s0, g: 0, pg: 0, gpm: 0, yoyPct: pct1(e.s1 - e.s0, e.s0),
        subCount: bySub.filter((x) => x.s > 0).length,
        dppSales: Math.round(dppCur), prevDppSales: Math.round(dppPrev), dppSalesGrowthPct: pct1(dppCur - dppPrev, dppPrev),
        closed: c.kind === "closed", bySub,
      };
      decomposition = computeDecomposition(offRank);
    }

    stores.push({
      store, kind: c.kind, areaUnknown: c.areaUnknown,
      unmatchedPct: e.s1 > 0 ? pct1(e.s1 - e.m1, e.s1) : 0,
      areaCur: round1(e.a1), areaPrev: round1(e.a0), areaDelta: round1(e.a1 - e.a0),
      dppCur: Math.round(dppCur), dppPrev: Math.round(dppPrev), dppGrowthPct: pct1(dppCur - dppPrev, dppPrev),
      salesCur: e.s1, salesPrev: e.s0, salesDelta: e.s1 - e.s0, salesGrowthPct: pct1(e.s1 - e.s0, e.s0),
      areaEffect: Math.round(c.areaEffect), effEffect: Math.round(c.effEffect),
      decomposition,
    });
  }
  stores.sort((a, b) => b.salesCur - a.salesCur);

  // 브랜드별 (U3): 지점×브랜드 leaf 마다 같은 규칙으로 분류·분해 후 브랜드로 합산.
  const brandAgg = new Map<string, { e: Agg; storesCur: number; storesPrev: number; newExpand: number; existing: number; closed: number }>();
  const cells: LifestyleCell[] = [];
  for (const [store, bm] of byStoreBrand) {
    for (const [brand, le] of bm) {
      const c = classifyAndSplit(le);
      if (!c.kind) continue;
      const cd1 = dppOf(le.m1, le.ad1), cd0 = dppOf(le.m0, le.ad0);
      cells.push({
        brand, store, kind: c.kind,
        salesCur: le.s1, salesPrev: le.s0, salesGrowthPct: pct1(le.s1 - le.s0, le.s0),
        dppCur: Math.round(cd1), dppPrev: Math.round(cd0), dppGrowthPct: pct1(cd1 - cd0, cd0),
        areaCur: round1(le.a1), areaPrev: round1(le.a0),
      });
      const b = brandAgg.get(brand) ?? { e: emptyAgg(), storesCur: 0, storesPrev: 0, newExpand: 0, existing: 0, closed: 0 };
      b.e.s1 += le.s1; b.e.s0 += le.s0; b.e.m1 += le.m1; b.e.m0 += le.m0; b.e.a1 += le.a1; b.e.a0 += le.a0; b.e.ad1 += le.ad1; b.e.ad0 += le.ad0;
      if (le.s1 > 0) b.storesCur++;
      if (le.s0 > 0) b.storesPrev++;
      b.newExpand += c.newEff + c.areaEffect;
      b.existing += c.effEffect;
      b.closed += c.closedEff;
      brandAgg.set(brand, b);
    }
  }
  const brands: LifestyleBrandLine[] = [...brandAgg.entries()].map(([brand, b]) => {
    const dCur = dppOf(b.e.m1, b.e.ad1), dPrev = dppOf(b.e.m0, b.e.ad0);
    const delta = b.e.s1 - b.e.s0;
    const newExpand = Math.round(b.newExpand), closed = Math.round(b.closed);
    return {
      brand, storesCur: b.storesCur, storesPrev: b.storesPrev,
      salesCur: b.e.s1, salesPrev: b.e.s0, salesDelta: delta, salesGrowthPct: pct1(delta, b.e.s0),
      newExpand, closed, existing: delta - newExpand - closed,   // 반올림 잔차 흡수 → 합 정확
      areaCur: round1(b.e.a1), areaPrev: round1(b.e.a0),
      dppCur: Math.round(dCur), dppPrev: Math.round(dPrev), dppGrowthPct: pct1(dCur - dPrev, dPrev),
    };
  }).sort((a, b) => b.salesCur - a.salesCur);

  let sCur = 0, sPrev = 0, mCur = 0, mPrev = 0, aCur = 0, aPrev = 0, adCur = 0, adPrev = 0;
  for (const e of byStore.values()) {
    sCur += e.s1; sPrev += e.s0; mCur += e.m1; mPrev += e.m0; aCur += e.a1; aPrev += e.a0; adCur += e.ad1; adPrev += e.ad0;
  }
  const dppCur = dppOf(mCur, adCur);
  const dppPrev = dppOf(mPrev, adPrev);
  const exDppCur = dppOf(exM1, exAD1);
  const exDppPrev = dppOf(exM0, exAD0);
  const total = sCur - sPrev;

  return {
    scope: L.scope, period: L.cur, through: L.through ?? null,
    curLabel: L.curLabel, prevLabel: L.prevLabel, days: L.days, dayNoun: L.dayNoun, periodNote: L.periodNote,
    totals: {
      salesCur: sCur, salesPrev: sPrev, salesDelta: total, salesGrowthPct: pct1(total, sPrev),
      areaCur: round1(aCur), areaPrev: round1(aPrev), areaDelta: round1(aCur - aPrev), areaGrowthPct: pct1(aCur - aPrev, aPrev),
      dppCur: Math.round(dppCur), dppPrev: Math.round(dppPrev), dppGrowthPct: pct1(dppCur - dppPrev, dppPrev),
      storeCur: stores.filter((s) => s.kind !== "closed").length,
      storePrev: stores.filter((s) => s.salesPrev > 0).length,
      storeNew: stores.filter((s) => s.kind === "new").length,
      storeClosed: stores.filter((s) => s.kind === "closed").length,
      unmatchedCur: sCur - mCur, unmatchedPrev: sPrev - mPrev,
    },
    decomposition: {
      // 반올림은 각 버킷을 반올림한 뒤 잔차를 기존점에 흡수 → 표시 합 = total 정확히 유지
      ...roundBuckets({ newStore, closedStore, existingArea, existingEff }, total),
      total,
      existingSalesGrowthPct: pct1(exM1 - exM0, exM0),
      existingDppGrowthPct: pct1(exDppCur - exDppPrev, exDppPrev),
      existingCount, areaUnknownCount,
    },
    stores,
    brands,
    cells,
  };
}

/** 모던하우스 제외 보기(U4) — 부문 매출 대부분을 차지해 나머지 브랜드 성장이 묻히므로. */
export const isModernHouse = (brand: string) => /모던하우스|MODERN\s*HOUSE/i.test(brand);

function roundBuckets(b: { newStore: number; closedStore: number; existingArea: number; existingEff: number }, total: number) {
  const newStore = Math.round(b.newStore), closedStore = Math.round(b.closedStore), existingArea = Math.round(b.existingArea);
  return { newStore, closedStore, existingArea, existingEff: total - newStore - closedStore - existingArea };
}

// ── 월별 추이 (U6) — sales_offline_monthly_hist ───────────────────────────
/** 월별 이력 입력 행. areaDays = 평·일 (테이블 area_raw, 실면적 × 해당 월 일수). */
export interface TrendRow { brand: string; ym: string; sales: number; areaDays: number }

export interface LifestyleTrendMonth {
  m: number;                          // 1~12
  s1: number | null; s0: number | null;       // 당년/전년 매출 (없으면 null)
  dpp1: number | null; dpp0: number | null;   // 일평당매출 (매칭 매출 ÷ 평·일)
}
export interface LifestyleTrend { year: string; prevYear: string; months: LifestyleTrendMonth[] }

export function computeLifestyleTrend(
  rows: TrendRow[], year: string, prevYear: string, excludeBrand?: (brand: string) => boolean,
): LifestyleTrend {
  const agg = new Map<string, { s: number; m: number; a: number }>();   // key = ym
  for (const r of rows) {
    if (excludeBrand?.(r.brand)) continue;
    const e = agg.get(r.ym) ?? { s: 0, m: 0, a: 0 };
    e.s += r.sales;
    if (r.areaDays > 0) { e.m += r.sales; e.a += r.areaDays; }
    agg.set(r.ym, e);
  }
  const pick = (y: string, m: number) => agg.get(`${y}-${String(m).padStart(2, "0")}`);
  const months: LifestyleTrendMonth[] = [];
  for (let m = 1; m <= 12; m++) {
    const c = pick(year, m), p = pick(prevYear, m);
    months.push({
      m,
      s1: c ? c.s : null, s0: p ? p.s : null,
      dpp1: c && c.a > 0 ? Math.round(c.m / c.a) : null,
      dpp0: p && p.a > 0 ? Math.round(p.m / p.a) : null,
    });
  }
  return { year, prevYear, months };
}

// ── 분기·반기 요약 (누적 마감 보고) ─────────────────────────────────────────
export interface TrendPeriodRow {
  label: string;                // "1월" | "1분기" | "상반기" | "연간"
  months: number[];             // 포함 월 (당년 실적이 있는 달만)
  s1: number; s0: number; growthPct: number | null;
  /** 당년 실적이 없는 달이 섞여 일부 기간만 집계됨 */
  partial: boolean;
}

/**
 * 월별 추이 → 분기·반기·연간 합계. 같은 달끼리만 비교(당년 실적이 있는 달의 전년만 합산) —
 * 1~11월 누적일 때 4분기를 10~11월 대 10~11월로 비교해 "전년 12월 포함" 착시를 막는다.
 */
export function trendPeriods(t: LifestyleTrend): TrendPeriodRow[] {
  const groups: [string, number[]][] = [
    ["1분기", [1, 2, 3]], ["2분기", [4, 5, 6]], ["3분기", [7, 8, 9]], ["4분기", [10, 11, 12]],
    ["상반기", [1, 2, 3, 4, 5, 6]], ["하반기", [7, 8, 9, 10, 11, 12]], ["연간", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],
  ];
  const byM = new Map(t.months.map((m) => [m.m, m]));
  const out: TrendPeriodRow[] = [];
  for (const [label, ms] of groups) {
    const have = ms.filter((m) => byM.get(m)?.s1 != null);
    if (have.length === 0) continue;
    const s1 = have.reduce((a, m) => a + (byM.get(m)!.s1 ?? 0), 0);
    const s0 = have.reduce((a, m) => a + (byM.get(m)!.s0 ?? 0), 0);
    out.push({ label, months: have, s1, s0, growthPct: s0 > 0 ? pct1(s1 - s0, s0) : null, partial: have.length < ms.length });
  }
  return out;
}

// ── 주간 비교 계산 (V1) ──────────────────────────────────────────────────
function delta(nowCur: number, nowPrev: number, befCur: number, befPrev: number): WeekDelta {
  const weekCur = nowCur - befCur, weekPrev = nowPrev - befPrev;
  const yoyNow = pct1(nowCur - nowPrev, nowPrev), yoyBefore = pct1(befCur - befPrev, befPrev);
  return {
    weekCur, weekPrev, weekGrowthPct: pct1(weekCur - weekPrev, weekPrev),
    yoyBefore, yoyNow, yoyDeltaPp: round1(yoyNow - yoyBefore),
  };
}

/** 같은 달 두 스냅샷(이전 N일 → 이번 M일) 비교. 두 리포트는 같은 보기(전체/제외)여야 한다. */
export function compareSnapshots(now: LifestyleReport, before: LifestyleReport, nowDays: number, beforeDays: number): WeekCompare {
  const brands: Record<string, WeekDelta> = {};
  const bBefore = new Map(before.brands.map((b) => [b.brand, b]));
  for (const b of now.brands) {
    const o = bBefore.get(b.brand);
    brands[b.brand] = delta(b.salesCur, b.salesPrev, o?.salesCur ?? 0, o?.salesPrev ?? 0);
  }
  const stores: Record<string, WeekDelta> = {};
  const sBefore = new Map(before.stores.map((x) => [x.store, x]));
  for (const x of now.stores) {
    const o = sBefore.get(x.store);
    stores[x.store] = delta(x.salesCur, x.salesPrev, o?.salesCur ?? 0, o?.salesPrev ?? 0);
  }
  return {
    beforeDays, nowDays,
    total: delta(now.totals.salesCur, now.totals.salesPrev, before.totals.salesCur, before.totals.salesPrev),
    dppBefore: before.totals.dppCur, dppNow: now.totals.dppCur,
    brands, stores,
  };
}

export function snapshotPoint(r: LifestyleReport, days: number): SnapshotPoint {
  const t = r.totals;
  return { days, salesCur: t.salesCur, salesPrev: t.salesPrev, growthPct: t.salesGrowthPct, dppCur: t.dppCur, dppPrev: t.dppPrev, dppGrowthPct: t.dppGrowthPct };
}

// ── 성장·하락 TOP (V4) ───────────────────────────────────────────────────
export type MoverLevel = "brand" | "store" | "cell";
export interface Mover {
  key: string; label: string;
  salesCur: number; salesPrev: number; delta: number; growthPct: number;
  dppCur: number; dppPrev: number; dppGrowthPct: number | null;
  tag: "신규" | "퇴점" | null;
  /** 직전 스냅샷 대비 누적 전년비 변화 %p (V1, 브랜드·지점만) */
  weekDeltaPp: number | null;
}
export interface Movers { up: Mover[]; down: Mover[]; dppDown: Mover[]; weekWorse: Mover[] }

/**
 * 증감액 상·하위, 일평당 하락, 지난주 대비 악화 TOP n.
 * 작은 규모의 큰 %가 상위를 덮지 않도록 일평당·주간 악화는 전년 매출이 전체의 일정 비중 이상인 것만.
 */
export function topMovers(r: LifestyleReport, level: MoverLevel, n = 10): Movers {
  const minShare = level === "cell" ? 0.001 : 0.005;
  const floor = r.totals.salesPrev * minShare;
  const week = level === "brand" ? r.week?.brands : level === "store" ? r.week?.stores : undefined;
  const items: Mover[] = (level === "brand"
    ? r.brands.map((b) => ({ key: b.brand, label: b.brand, s1: b.salesCur, s0: b.salesPrev, d1: b.dppCur, d0: b.dppPrev, dg: b.dppGrowthPct }))
    : level === "store"
      ? r.stores.map((x) => ({ key: x.store, label: x.store, s1: x.salesCur, s0: x.salesPrev, d1: x.dppCur, d0: x.dppPrev, dg: x.dppGrowthPct }))
      : r.cells.map((c) => ({ key: `${c.brand}|${c.store}`, label: `${c.brand} · ${c.store}`, s1: c.salesCur, s0: c.salesPrev, d1: c.dppCur, d0: c.dppPrev, dg: c.dppGrowthPct }))
  ).map((x) => ({
    key: x.key, label: x.label,
    salesCur: x.s1, salesPrev: x.s0, delta: x.s1 - x.s0, growthPct: pct1(x.s1 - x.s0, x.s0),
    dppCur: x.d1, dppPrev: x.d0, dppGrowthPct: x.d0 > 0 && x.d1 > 0 ? x.dg : null,
    tag: x.s0 <= 0 ? "신규" as const : x.s1 <= 0 ? "퇴점" as const : null,
    weekDeltaPp: week?.[x.key] ? week[x.key].yoyDeltaPp : null,
  }));
  return {
    up: items.filter((m) => m.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, n),
    down: items.filter((m) => m.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, n),
    dppDown: items.filter((m) => m.dppGrowthPct != null && m.dppGrowthPct < 0 && m.salesPrev >= floor)
      .sort((a, b) => (a.dppGrowthPct as number) - (b.dppGrowthPct as number)).slice(0, n),
    weekWorse: items.filter((m) => m.weekDeltaPp != null && m.weekDeltaPp < 0 && m.salesPrev >= floor)
      .sort((a, b) => (a.weekDeltaPp as number) - (b.weekDeltaPp as number)).slice(0, n),
  };
}

// ── 월말 예상 (V7) ───────────────────────────────────────────────────────
export interface MonthProjection {
  days: number; monthDays: number;
  /** 단순: 누적 매출 ÷ 경과일 × 말일 */
  simple: number;
  /** 전년 패턴 보정: 누적 매출 × (전년 같은 달 월 전체 ÷ 전년 같은 구간). 전년 월 실적이 없으면 null */
  pattern: number | null;
  /** 전년 같은 달 월 전체 실적 (월별 이력) */
  prevFull: number | null;
  simpleYoy: number | null; patternYoy: number | null;
}

/**
 * 월 중간 스냅샷으로 월말 매출 추정. 전년 같은 달의 "같은 구간 → 월 전체" 비율을 쓰면
 * 월말 쏠림(주말·연말 시즌)이 반영된다. 월 전체(일수 = 말일)면 추정 없이 그대로.
 */
export function computeProjection(r: LifestyleReport, monthDays: number, prevFull: number | null): MonthProjection {
  const days = r.days, cur = r.totals.salesCur, prevWindow = r.totals.salesPrev;
  const full = days >= monthDays;
  const simple = full ? cur : Math.round((cur / Math.max(1, days)) * monthDays);
  const pattern = full ? cur : prevFull != null && prevFull > 0 && prevWindow > 0 ? Math.round(cur * (prevFull / prevWindow)) : null;
  return {
    days, monthDays, simple, pattern, prevFull,
    simpleYoy: prevFull ? pct1(simple - prevFull, prevFull) : null,
    patternYoy: prevFull && pattern != null ? pct1(pattern - prevFull, prevFull) : null,
  };
}

/** 월별 추이에서 특정 'YYYY-MM' 의 월 매출 찾기 (당년·전년 어느 쪽이든) */
export function monthSalesFromTrend(t: LifestyleTrend | null, ym: string): number | null {
  if (!t) return null;
  const y = ym.slice(0, 4), m = Number(ym.slice(5, 7));
  const row = t.months.find((x) => x.m === m);
  if (!row) return null;
  if (y === t.year) return row.s1;
  if (y === t.prevYear) return row.s0;
  return null;
}
