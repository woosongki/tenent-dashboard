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
