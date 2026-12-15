import { describe, it, expect } from "vitest";
import { computeLifestyleReport, type LifestyleInput, type NRow } from "./lifestyleReportCore";

const C = "2026-12", P = "2025-12";
const row = (store: string, brand: string, p: string, sales: number, area: number): NRow => ({ store, brand, p, sales, area });
const input = (rows: NRow[]): LifestyleInput => ({
  scope: "month", cur: C, prev: P, rows, daysCur: 10, daysPrev: 10,
  curLabel: C, prevLabel: P, days: 10, dayNoun: "영업일", periodNote: "12월 1~10일 누적 (월 중간)",
});
const bucketSum = (r: ReturnType<typeof computeLifestyleReport>) =>
  r.decomposition.newStore + r.decomposition.existingArea + r.decomposition.existingEff + r.decomposition.closedStore;

describe("computeLifestyleReport — 분해 합 불변식", () => {
  const rows = [
    // 기존점(면적 증가)
    row("강서", "모던하우스", C, 1_500, 15), row("강서", "모던하우스", P, 1_000, 10),
    // 신규점
    row("유성", "모던하우스", C, 700, 7),
    // 퇴점
    row("광명", "모던하우스", P, 400, 4),
    // D3: 기존 매출 있으나 전기 면적 0 → 예전엔 '신규'로 오분류
    row("부천", "키즈랜드", C, 900, 9), row("부천", "키즈랜드", P, 800, 0),
  ];
  const r = computeLifestyleReport(input(rows));

  it("신규+평수증가+기존+퇴점 = 매출 증감 (정확히)", () => {
    expect(r.decomposition.total).toBe((1_500 + 700 + 900) - (1_000 + 400 + 800));
    expect(bucketSum(r)).toBe(r.decomposition.total);
  });

  it("D3: 전기 매출이 있으면 면적이 0이어도 신규가 아니라 '면적 미확인 기존점'", () => {
    const bc = r.stores.find((s) => s.store === "부천")!;
    expect(bc.kind).toBe("existing");
    expect(bc.areaUnknown).toBe(true);
    expect(bc.effEffect).toBe(100);           // 증감 전체가 기존점 매출
    expect(r.decomposition.newStore).toBe(700); // 신규출점은 유성점만
    expect(r.decomposition.areaUnknownCount).toBe(1);
  });
});

describe("D4: 면적 미매칭 매출은 일평당에서 제외", () => {
  const rows = [
    row("강서", "모던하우스", C, 1_000, 10), row("강서", "모던하우스", P, 1_000, 10),
    row("강서", "미매칭브랜드", C, 500, 0),  row("강서", "미매칭브랜드", P, 100, 0),
  ];
  const r = computeLifestyleReport(input(rows));
  const gs = r.stores[0];

  it("일평당매출 = 매칭 매출 ÷ (면적 × 일수)", () => {
    expect(gs.dppCur).toBe(10);               // 1000 / (10×10). 예전엔 1500/(10×10)=15
    expect(r.totals.dppCur).toBe(10);
    expect(gs.unmatchedPct).toBe(33.3);
    expect(r.totals.unmatchedCur).toBe(500);
  });

  it("미매칭 매출 증감(+400)은 기존점 매출로, 합은 유지", () => {
    expect(gs.areaEffect).toBe(0);
    expect(gs.effEffect).toBe(400);
    expect(bucketSum(r)).toBe(400);
  });
});

describe("브랜드별(U3) · 모던하우스 제외(U4) · 지점 수(U2)", () => {
  const rows = [
    row("강서", "모던하우스", C, 1_500, 15), row("강서", "모던하우스", P, 1_000, 10),
    row("강서", "키즈랜드", C, 300, 5),
    row("유성", "모던하우스", C, 700, 7),
    row("광명", "코코몽", P, 400, 4),
  ];
  const r = computeLifestyleReport(input(rows));

  it("브랜드별 버킷 합 = 브랜드 매출 증감, 브랜드 합 = 전체 증감", () => {
    for (const b of r.brands) expect(b.newExpand + b.existing + b.closed).toBe(b.salesDelta);
    expect(r.brands.reduce((t, b) => t + b.salesDelta, 0)).toBe(r.decomposition.total);
    const mh = r.brands.find((b) => b.brand === "모던하우스")!;
    expect(mh.storesPrev).toBe(1);
    expect(mh.storesCur).toBe(2);
  });

  it("지점 수: 신규·퇴점 집계", () => {
    expect(r.totals.storeNew).toBe(1);     // 유성
    expect(r.totals.storeClosed).toBe(1);  // 광명
  });

  it("모던하우스 제외 보기", async () => {
    const { isModernHouse } = await import("./lifestyleReportCore");
    const ex = computeLifestyleReport(input(rows), isModernHouse);
    expect(ex.brands.map((b) => b.brand).sort()).toEqual(["코코몽", "키즈랜드"]);
    expect(ex.totals.salesCur).toBe(300);
    expect(isModernHouse("모던하우스공통(MODERN HOUSE")).toBe(true);
  });
});

describe("주간 비교 (V1)", () => {
  it("이번 주 증분 = 누적 차이, 누적 전년비 변화 %p", async () => {
    const { compareSnapshots } = await import("./lifestyleReportCore");
    const wk1 = computeLifestyleReport({ ...input([
      row("강서", "모던하우스", C, 600, 10), row("강서", "모던하우스", P, 500, 10),
    ]), daysCur: 6, daysPrev: 6, days: 6 });
    const wk2 = computeLifestyleReport({ ...input([
      row("강서", "모던하우스", C, 1_300, 10), row("강서", "모던하우스", P, 1_000, 10),
    ]), daysCur: 13, daysPrev: 13, days: 13 });
    const w = compareSnapshots(wk2, wk1, 13, 6);
    expect(w.total.weekCur).toBe(700);         // 1300 − 600
    expect(w.total.weekPrev).toBe(500);        // 1000 − 500
    expect(w.total.weekGrowthPct).toBe(40);
    expect(w.total.yoyBefore).toBe(20);
    expect(w.total.yoyNow).toBe(30);
    expect(w.total.yoyDeltaPp).toBe(10);
    expect(w.brands["모던하우스"].yoyDeltaPp).toBe(10);
    expect(w.stores["강서"].weekCur).toBe(700);
  });
});

describe("브랜드×지점 칸(V3) · 성장·하락 TOP(V4)", () => {
  const rows = [
    row("강서", "모던하우스", C, 1_500, 15), row("강서", "모던하우스", P, 1_000, 10),
    row("부천", "모던하우스", C, 600, 10), row("부천", "모던하우스", P, 900, 10),
    row("강서", "키즈랜드", C, 300, 5),
    row("광명", "코코몽", P, 400, 4),
  ];
  const r = computeLifestyleReport(input(rows));

  it("칸 합계 = 전체 매출, 신규·퇴점 구분", () => {
    expect(r.cells.reduce((t, c) => t + c.salesCur, 0)).toBe(r.totals.salesCur);
    expect(r.cells.find((c) => c.brand === "키즈랜드")!.kind).toBe("new");
    expect(r.cells.find((c) => c.brand === "코코몽")!.kind).toBe("closed");
  });

  it("증감액 순 상·하위, 일평당 하락", async () => {
    const { topMovers } = await import("./lifestyleReportCore");
    const m = topMovers(r, "cell", 10);
    expect(m.up[0].key).toBe("모던하우스|강서");          // +500
    expect(m.down.map((x) => x.key)).toEqual(["코코몽|광명", "모던하우스|부천"]); // −400, −300
    expect(m.dppDown[0].key).toBe("모던하우스|부천");      // 일평당 −33.3%
    expect(m.weekWorse).toEqual([]);                      // 스냅샷 없음
  });
});

describe("월말 예상 (V7)", () => {
  it("단순 = 누적÷경과일×말일, 패턴 = 누적×(전년 월 전체÷전년 같은 구간)", async () => {
    const { computeProjection, monthSalesFromTrend } = await import("./lifestyleReportCore");
    const r = computeLifestyleReport({ ...input([row("강서", "모던하우스", C, 600, 10), row("강서", "모던하우스", P, 500, 10)]), daysCur: 6, daysPrev: 6, days: 6 });
    const p = computeProjection(r, 31, 3_000);
    expect(p.simple).toBe(3_100);          // 600/6×31
    expect(p.pattern).toBe(3_600);         // 600×(3000/500)
    expect(p.patternYoy).toBe(20);
    expect(computeProjection(r, 31, null).pattern).toBeNull();
    const trend = { year: "2026", prevYear: "2025", months: Array.from({ length: 12 }, (_, i) => ({ m: i + 1, s1: null, s0: i === 11 ? 3_000 : null, dpp1: null, dpp0: null })) };
    expect(monthSalesFromTrend(trend, "2025-12")).toBe(3_000);
  });
});

describe("행별 영업일수 (3)", () => {
  it("영업일이 적은 행은 자기 일수로 평·일을 계산한다", () => {
    const rows: NRow[] = [
      { store: "강서", brand: "A", p: C, sales: 600, area: 10, days: 6 },
      { store: "강서", brand: "B", p: C, sales: 200, area: 10, days: 2 },   // 2일만 영업
    ];
    const r = computeLifestyleReport({ ...input(rows), daysCur: 6, daysPrev: 6, days: 6 });
    // 평·일 = 10×6 + 10×2 = 80 → 800/80 = 10. 예전(일괄 6일)이면 800/120 ≈ 6.7
    expect(r.totals.dppCur).toBe(10);
    expect(r.cells.find((c) => c.brand === "B")!.dppCur).toBe(10);
  });
});
