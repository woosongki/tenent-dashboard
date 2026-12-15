import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import SalesTabsShell from "./_components/SalesTabsShell";
import {
  getOnlineMeta, getOnlineMonth, getOnlineCumMeta, getOnlineCumulative,
  getOfflineMeta, getOfflineCum, getOfflineMonth, cumDays,
  getOfflineHistMeta, getOfflineHistYearBundle,
} from "@/lib/sales/queries";
import { getLifestyleReport, getLifestyleTrend } from "@/lib/sales/lifestyleReport";
import TopBar from "@/components/layout/TopBar";
import PageHeader from "@/components/ui/PageHeader";
import DataFreshnessBadge from "@/components/ui/DataFreshnessBadge";
import AppFooter from "@/components/ui/AppFooter";
import LoadWarnings from "@/components/ui/LoadWarnings";
import { getLoadWarnings } from "@/lib/loadWarnings";
import { SPACE } from "@/lib/tokens";

export const metadata: Metadata = { title: "매출분석 — lifestyle" };

// Full Route Cache 방지 — 매 요청마다 최신 데이터 사용.
// 없으면 빌드 시점 스냅샷이 계속 서빙되어 신규 부문·복종·브랜드가 안 보임.
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** 한 데이터셋 로드 실패가 페이지 전체를 죽이지 않도록 격리 (실패 시 null → 해당 탭만 빈 상태) */
// R4: 실패를 삼키지 않고 화면 경고로 — 예전엔 "데이터 없음"처럼만 보였다.
async function safe<T>(label: string, warnings: string[], fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (e) {
    console.error(`[sales] ${label} 로드 실패:`, e);
    warnings.push(`${label}을(를) 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ histYear?: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const OFFLINE_DIVISIONS = ["패션", "F&B", "기타"];
  const params = await searchParams;

  // 각 데이터셋을 독립적으로 로드 — 하나가 실패해도 나머지 탭은 정상(실패 사유는 경고 배너).
  const warnings: string[] = [];
  const warn = (m: string) => { warnings.push(m); };
  const [online, onlineCum, offData, lifestyle, histData] = await Promise.all([
    // 온라인(당월) — 최신 월 + 전년동월
    safe("온라인 당월", warnings, async () => {
      const meta = await getOnlineMeta();
      if (!meta.hasData) return null;
      const ym = meta.yms[0];
      const prevYm = `${Number(ym.slice(0, 4)) - 1}${ym.slice(4)}`;
      const o = await getOnlineMonth(ym, prevYm);
      return { ...o, ym: o.ym, prevYm: o.prevYm };
    }),
    // 온라인(누적) — 최신 연 + 전년 누적
    safe("온라인 누적", warnings, async () => {
      const meta = await getOnlineCumMeta();
      if (!meta.hasData) return null;
      const year = meta.years[0];
      const prevYear = String(Number(year) - 1);
      const c = await getOnlineCumulative(year, prevYear);
      return { ...c, ym: `${year} 누적`, prevYm: `${prevYear} 누적` };
    }),
    // 오프라인 누적·당월 (온라인 부문 제외)
    safe("오프라인 누적·당월", warnings, async () => {
      const offMeta = await getOfflineMeta();
      // 누적 마감월 = 누적 테이블에 저장된 through_ym 우선, 없으면 당월 최신 ym로 폴백.
      // 이렇게 하지 않으면 당월(7월)이 앞서 적재됐을 때 6월 누적을 7로 나누는 회귀가 남.
      const throughYm = offMeta.cumThroughYm ?? offMeta.monthYm;
      let offCum = null, offMonth = null;
      if (offMeta.cumYear) {
        const py = String(Number(offMeta.cumYear) - 1);
        const c = await getOfflineCum(offMeta.cumYear, py, OFFLINE_DIVISIONS, cumDays(offMeta.cumYear, throughYm));
        offCum = { ...c, periodLabel: `${offMeta.cumYear} 누적`, prevLabel: `${py} 누적` };
      }
      if (offMeta.monthYm) {
        const pym = `${Number(offMeta.monthYm.slice(0, 4)) - 1}${offMeta.monthYm.slice(4)}`;
        const m = await getOfflineMonth(offMeta.monthYm, pym, OFFLINE_DIVISIONS);
        offMonth = { ...m, periodLabel: offMeta.monthYm, prevLabel: pym };
      }
      return { offCum, offMonth, monthYm: offMeta.monthYm, cumYear: offMeta.cumYear, cumThroughYm: offMeta.cumThroughYm };
    }),
    // 라이프스타일 부문 리포트 (당월·누적) — 성장 분해
    safe("라이프스타일 리포트", warnings, async () => {
      const [month, cum, trend] = await Promise.all([
        getLifestyleReport("month", warn),
        getLifestyleReport("cum", warn),
        // 월별 추이(U6)는 이력 테이블 미적용이어도 리포트 본문은 살린다
        getLifestyleTrend().catch((e) => {
          console.error("[sales] 라이프스타일 추이 로드 실패:", e);
          warn(`라이프스타일 월별 추이를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
          return null;
        }),
      ]);
      return { month, cum, trend };
    }),
    // 오프라인 월별 이력 — 누적탭 하위 [월별 서브탭]. 선택 연도(?histYear) 기본 최신.
    safe("오프라인 월별 이력", warnings, async () => {
      const meta = await getOfflineHistMeta();
      if (!meta.hasData) return null;
      const selectedYear = params.histYear && meta.years.includes(params.histYear) ? params.histYear : meta.latestYear!;
      const monthsOfYear = meta.months[selectedYear] ?? [];
      const throughMonth = monthsOfYear.length > 0 ? Number(monthsOfYear[monthsOfYear.length - 1].slice(5, 7)) : 1;
      const prevYear = String(Number(selectedYear) - 1);
      const bundle = await getOfflineHistYearBundle(selectedYear, prevYear, throughMonth, OFFLINE_DIVISIONS);
      return { meta, bundle };
    }),
  ]);

  const offCum = offData?.offCum ?? null;
  const offMonth = offData?.offMonth ?? null;
  const offMeta = { monthYm: offData?.monthYm ?? null, cumYear: offData?.cumYear ?? null, cumThroughYm: offData?.cumThroughYm ?? null };

  // 오프라인 월별 이력 — 누적탭 하위 서브탭용
  const hist = histData ? (() => {
    const { meta, bundle } = histData;
    const year = bundle.year;
    const prevYear = bundle.prevYear;
    const cum = { periodLabel: `${year} 누적(1~${bundle.throughMonth}월)`, prevLabel: `${prevYear} 누적(1~${bundle.throughMonth}월)`, ...bundle.cum };
    const byMonth: Record<string, typeof cum> = {};
    for (const ym of bundle.months) {
      const b = bundle.byMonth[ym];
      const pym = `${Number(ym.slice(0, 4)) - 1}${ym.slice(4)}`;
      byMonth[ym] = { periodLabel: ym, prevLabel: pym, ...b };
    }
    return { year, prevYear, throughMonth: bundle.throughMonth, months: bundle.months, cum, byMonth, availableYears: meta.years };
  })() : null;

  // 누적 개월수 — 누적 테이블의 through_ym(마감월)을 우선 사용. legacy 데이터는 monthYm 폴백.
  // 예: through_ym "2026-06" → 6개월로 나눠 월평균 계산.
  const cumMonths = (() => {
    const src = offMeta.cumThroughYm ?? offMeta.monthYm ?? "";
    const digits = src.replace(/[^0-9]/g, "");
    const m = Number(digits.slice(4, 6));
    return m >= 1 && m <= 12 ? m : 1;
  })();

  // 당월 활성 키 — 누적엔 매출 있지만 당월에 빠진(이탈) 건 판정용
  const monthActive = offMonth ? {
    brands: offMonth.brands.filter((b) => b.s > 0).map((b) => b.key),
    stores: offMonth.stores.filter((s) => s.s > 0).map((s) => s.key),
    detail: offMonth.detailBrands.filter((d) => d.s > 0).map((d) => `${d.division ?? ""}|${d.cat ?? ""}|${d.key}`),
  } : null;
  // 온라인 당월 활성 키 — 온라인 누적 탭의 이탈 판정용
  const onlineMonthActive = online ? {
    brands: online.brands.filter((b) => b.s > 0).map((b) => b.key),
    stores: online.stores.filter((s) => s.s > 0).map((s) => s.key),
  } : null;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        crumbs={[{ label: "대시보드", href: "/dashboard" }, { label: "매출분석" }]}
      />
      <main className={`flex-1 overflow-y-auto ${SPACE.pageX} ${SPACE.pageY}`}>
        <div className={`${SPACE.pageMaxW} ${SPACE.sectionGap} flex flex-col`}>
          <PageHeader
            eyebrow="SALES ANALYTICS"
            title="매출분석"
            subtitle="오프라인·온라인 실적을 부문·복종·지점·브랜드로 분석. 신규·퇴점·이탈 자동 표시."
            meta={offCum ? `누적 ${offCum.year} · 지점 ${offCum.stores.length}개 · 브랜드 ${offCum.brands.length}개` : "데이터 없음"}
            action={<DataFreshnessBadge monthYm={offMeta.monthYm} />}
          />
          <LoadWarnings warnings={[...warnings, ...getLoadWarnings()]} />

        <SalesTabsShell online={online} onlineCum={onlineCum} offCum={offCum} offMonth={offMonth} monthActive={monthActive} onlineMonthActive={onlineMonthActive} cumMonths={cumMonths} lifestyleMonth={lifestyle?.month ?? null} lifestyleCum={lifestyle?.cum ?? null} lifestyleTrend={lifestyle?.trend ?? null} hist={hist} />

          <p className="text-[10px] font-bold uppercase tracking-wider text-[#0a0a0a]/55">
            Supabase 라이브 데이터 · 오프라인(특정) 누적{offMeta.cumYear ? ` ${offMeta.cumYear}` : ""}·당월{offMeta.monthYm ? ` ${offMeta.monthYm}` : ""} + 온라인 · 부문/복종/지점/브랜드 · 월 1회 갱신
          </p>

          <AppFooter />
        </div>
      </main>
    </div>
  );
}
