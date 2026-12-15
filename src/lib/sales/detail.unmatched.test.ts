// R3: 일평당매출 분자에서 면적 미매칭 매출 제외 (당월상세 요약·지점 피벗)
import { describe, it, expect } from "vitest";
import { buildScopeSummary, buildStoreData } from "./detail";
import type { OffRank } from "./queries";

const rank = (p: Partial<OffRank>): OffRank => ({
  key: "x", s: 0, ps: 0, g: 0, pg: 0, gpm: 0, yoyPct: 0, subCount: 1,
  dppSales: 0, prevDppSales: 0, dppSalesGrowthPct: 0, ...p,
});

describe("buildScopeSummary — 미매칭 제외", () => {
  it("면적 없는 브랜드 매출은 일평당 분자에서 빠지고 비중이 표시된다", () => {
    // A: 매출 1,000 / 평·일 10 → 100.  B: 면적 없음(매출 1,000, dpp 0)
    const s = buildScopeSummary([
      rank({ key: "A", s: 1000, dppSales: 100 }),
      rank({ key: "B", s: 1000, dppSales: 0 }),
    ]);
    expect(s.dppSales).toBe(100);          // 예전엔 2000/10 = 200 으로 부풀려짐
    expect(s.unmatchedPct).toBe(50);
    expect(s.s).toBe(2000);                // 매출 합계는 그대로
  });

  it("브랜드 안 일부 매장만 미매칭이면 그 몫만 제외", () => {
    // 매출 1,000 중 20% 미매칭 → 매칭 800 / dpp 80 → 평·일 10
    const s = buildScopeSummary([rank({ s: 1000, dppSales: 80, unmatchedPct: 20 })]);
    expect(s.dppSales).toBe(80);
    expect(s.unmatchedPct).toBe(20);
  });
});

describe("buildStoreData — 지점 피벗도 같은 규칙", () => {
  it("미매칭 브랜드 매출을 지점 일평당에 섞지 않는다", () => {
    const brands = [
      rank({ key: "A", division: "기타", cat: "c", s: 1000, bySub: [{ key: "강서점", s: 1000, ps: 0, g: 0, pg: 0, growthS: 0, growthPct: 0, growthG: 0, growthGPct: 0, area: 10, prevArea: 0, dppSales: 100, prevDppSales: 0, dppSalesGrowthPct: 0, storeCnt: 1 }] }),
      rank({ key: "B", division: "기타", cat: "c", s: 500, bySub: [{ key: "강서점", s: 500, ps: 0, g: 0, pg: 0, growthS: 0, growthPct: 0, growthG: 0, growthGPct: 0, area: 0, prevArea: 0, dppSales: 0, prevDppSales: 0, dppSalesGrowthPct: 0, storeCnt: 1 }] }),
    ];
    const [gs] = buildStoreData({ type: "div", key: "기타" }, [], brands, null);
    expect(gs.s).toBe(1500);
    expect(gs.dppSales).toBe(100);
  });
});
