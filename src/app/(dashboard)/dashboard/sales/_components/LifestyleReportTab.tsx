"use client";

import { Fragment, useMemo, useState } from "react";
import type { LifestyleReport, LifestyleReportPair, LifestyleStoreLine, LifestyleBrandLine, LifestyleScope } from "@/lib/sales/lifestyleReport";
import DecompositionView from "./DecompositionView";
import { MatrixView, MoversView } from "./LifestyleMatrix";
import { CommentButton, CommentEditor } from "./LifestyleComments";
import type { LifestyleTrendPair } from "@/lib/sales/lifestyleReport";
import { commentKey, computeProjection, monthSalesFromTrend, trendPeriods, type LifestyleTrend, type MonthProjection, type ReportComment, type WeekDelta } from "@/lib/sales/lifestyleReportCore";
import { daysInMonth } from "@/lib/sales/periods";
import { LIFESTYLE_COLORS, lifestyleExportFilename, renderLifestyleHtml } from "@/lib/sales/export-lifestyle-html";
import { renderWeeklyReportHtml } from "@/lib/sales/weekly-report-html";

const eok = (n: number) => (n / 1e8).toFixed(1);            // 억 (1자리)
const eokS = (n: number) => `${n >= 0 ? "+" : ""}${(n / 1e8).toFixed(1)}`;
const mil = (n: number) => Math.round(n / 1e6).toLocaleString("ko-KR"); // 백만
const won = (n: number) => Math.round(n).toLocaleString("ko-KR");
const pctS = (n: number) => `${n >= 0 ? "+" : ""}${n}%`;
const KIND_LABEL: Record<LifestyleStoreLine["kind"], string> = { existing: "기존", new: "신규", closed: "퇴점" };
const KIND_RANK: Record<LifestyleStoreLine["kind"], number> = { new: 0, existing: 1, closed: 2 };

// 3버킷 재분류: 면적확대(평수증가)는 신규출점으로 합산, 좌판효율은 '기존점 매출'로.
//   신규출점 = 신규점 매출 + 기존점 면적효과 / 기존점 매출 = 기존점 효율효과 / 퇴점 = 그대로.
//   합 = ΔS 그대로 유지.
function regroup(d: LifestyleReport["decomposition"]) {
  return {
    newExpand: d.newStore + d.existingArea, // 신규출점(평수증가 포함)
    existingSales: d.existingEff,           // 기존점 매출(동일면적 성장)
    closed: d.closedStore,
    total: d.total,
  };
}

/** 콜아웃 첫 문장 (U1) — 매출이 줄었는데 "증가 중"이라 쓰지 않도록 방향별 문구. */
function headline(t: LifestyleReport["totals"]): { verb: string; delta: string } {
  if (t.salesDelta > 0) return { verb: "증가", delta: `${eokS(t.salesDelta)}억` };
  if (t.salesDelta < 0) return { verb: "감소", delta: `${eok(-t.salesDelta)}억` };
  return { verb: "변동 없음", delta: "0억" };
}

type StoreFilter = "all" | "existing" | "new" | "closed" | "down" | "check";
const STORE_FILTERS: [StoreFilter, string][] = [
  ["all", "전체"], ["existing", "기존"], ["new", "신규"], ["closed", "퇴점"], ["down", "일평당 하락"], ["check", "면적 확인필요"],
];

type SortKey = "store" | "kind" | "areaCur" | "areaDelta" | "dppCur" | "dppGrowthPct" | "salesCur" | "areaEffect" | "effEffect";
type BrandSortKey = "brand" | "storesCur" | "salesCur" | "salesGrowthPct" | "newExpand" | "existing" | "closed" | "dppCur" | "dppGrowthPct";

export default function LifestyleReportTab({ month, cum, trend }: { month: LifestyleReportPair | null; cum: LifestyleReportPair | null; trend: LifestyleTrendPair | null }) {
  const [scope, setScope] = useState<LifestyleScope>(month ? "month" : "cum");
  // U4: 모던하우스 제외 보기 — 부문 매출 대부분을 차지해 나머지 브랜드 성장이 묻히므로
  const [exModern, setExModern] = useState(false);
  const pair = scope === "month" ? month : cum;
  const report = pair ? (exModern ? pair.exModern : pair.all) : null;
  const trendView = trend ? (exModern ? trend.exModern : trend.all) : null;
  // U7: 지점표 필터·검색
  const [kindFilter, setKindFilter] = useState<StoreFilter>("all");
  const [q, setQ] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("salesCur");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [expanded, setExpanded] = useState<string | null>(null);
  // U3: 지점별 / 브랜드별 보기
  const [view, setView] = useState<"store" | "brand" | "matrix" | "movers">("store");
  // V6: 코멘트 (당월·누적) — 편집 중인 대상 키
  const [editing, setEditing] = useState<string | null>(null);
  const [bSortKey, setBSortKey] = useState<BrandSortKey>("salesCur");
  const [bDir, setBDir] = useState<"asc" | "desc">("desc");

  const scopeTabs = (
    <div className="flex flex-wrap items-center gap-1.5">
      <ScopeBtn active={scope === "month"} disabled={!month} onClick={() => setScope("month")}>📅 당월</ScopeBtn>
      <ScopeBtn active={scope === "cum"} disabled={!cum} onClick={() => setScope("cum")}>🏆 누적</ScopeBtn>
      <span className="mx-1 h-5 w-px bg-[#0a0a0a]/20" />
      <ScopeBtn active={exModern} disabled={!pair} onClick={() => { setExModern((v) => !v); setExpanded(null); }}>
        {exModern ? "☑" : "☐"} 모던하우스 제외
      </ScopeBtn>
    </div>
  );

  const sortedBrands = useMemo(() => {
    const arr = [...(report?.brands ?? [])];
    const mul = bDir === "asc" ? 1 : -1;
    arr.sort((a, b) => bSortKey === "brand"
      ? a.brand.localeCompare(b.brand, "ko") * mul
      : ((a[bSortKey] as number) - (b[bSortKey] as number)) * mul);
    return arr;
  }, [report, bSortKey, bDir]);

  const sortedStores = useMemo(() => {
    const arr = (report?.stores ?? []).filter((s) => {
      if (q && !s.store.includes(q)) return false;
      if (kindFilter === "down") return s.kind === "existing" && s.dppPrev > 0 && s.dppGrowthPct < 0;
      if (kindFilter === "check") return s.areaUnknown || s.unmatchedPct >= 5;
      return kindFilter === "all" || s.kind === kindFilter;
    });
    const mul = dir === "asc" ? 1 : -1;
    arr.sort((a, b) => {
      if (sortKey === "store") return a.store.localeCompare(b.store, "ko") * mul;
      if (sortKey === "kind") return (KIND_RANK[a.kind] - KIND_RANK[b.kind]) * mul;
      return ((a[sortKey] as number) - (b[sortKey] as number)) * mul;
    });
    return arr;
  }, [report, sortKey, dir, kindFilter, q]);

  if (!report) {
    return (
      <div className="space-y-3">
        {scopeTabs}
        <div className="border-[2px] border-dashed border-slate-300 p-10 text-center text-[13px] text-slate-400">
          라이프스타일(기타) 부문 {scope === "month" ? "당월" : "누적"} 데이터가 없습니다.
        </div>
      </div>
    );
  }
  const { totals: t, decomposition: d } = report;
  const g = regroup(d);
  const h = headline(t);
  // 코멘트: 당월은 기준월, 누적은 연도 키 (누적 마감 피드백)
  const storeCols = 9 + (report.week ? 1 : 0) + 1;
  const cmap = new Map((report.comments ?? []).map((c) => [commentKey(c.targetType, c.targetKey), c]));
  const commentCtx: CommentCtx = { scope: report.scope, ym: report.period, map: cmap, editing, setEditing };
  const unmatchedShare = t.salesCur > 0 ? Math.round((t.unmatchedCur / t.salesCur) * 1000) / 10 : 0;

  function toggle(k: SortKey) {
    if (sortKey === k) setDir((x) => (x === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setDir(k === "store" ? "asc" : "desc"); }
  }
  const arrow = (k: SortKey) => (sortKey === k ? (dir === "asc" ? " ▲" : " ▼") : "");
  function bToggle(k: BrandSortKey) {
    if (bSortKey === k) setBDir((x) => (x === "asc" ? "desc" : "asc"));
    else { setBSortKey(k); setBDir(k === "brand" ? "asc" : "desc"); }
  }
  const bArrow = (k: BrandSortKey) => (bSortKey === k ? (bDir === "asc" ? " ▲" : " ▼") : "");

  /** V5: 주간 보고서(당월) / 마감 보고서(누적) — 새 탭에서 바로 읽고, 필요할 때만 그 안의 버튼으로 PDF 저장 */
  function openWeeklyReport() {
    const variant = exModern ? "모던하우스 제외" : "전체";
    const html = renderWeeklyReportHtml({ report: report!, trend: trendView, variant, generatedAt: new Date().toISOString() });
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const win = window.open(url, "_blank");
    if (!win) { window.location.href = url; return; }   // 팝업 차단 시 현재 탭에서
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function download() {
    // U8: 내려받는 순간 생성(스냅샷 시각 정확) — 화면과 같은 보기(당월/누적 · 전체/모던하우스 제외)
    const variant = exModern ? "모던하우스 제외" : "전체";
    const html = renderLifestyleHtml({ report: report!, trend: trendView, variant, generatedAt: new Date().toISOString() });
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = lifestyleExportFilename(report!, variant);
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {/* 스코프 토글 (당월 / 누적) */}
      {scopeTabs}

      {/* 헤더 + 내보내기 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-extrabold text-[#0a0a0a]">라이프스타일 부문 실적 리포트 · {scope === "month" ? "당월" : "누적"}{exModern ? " · 모던하우스 제외" : ""}</h3>
          <p className="text-[11px] font-bold text-[#0a0a0a]/55">
            {report.prevLabel} → {report.curLabel} · <span className="bg-yellow-300 px-1 text-[#0a0a0a]">{report.periodNote}</span> · 일평당매출 = 매출 ÷ (면적 × {report.dayNoun})
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        <button
          onClick={openWeeklyReport}
          className="border-[2px] border-[#0a0a0a] bg-[#0a0a0a] px-3 py-1.5 text-[12px] font-extrabold text-white shadow-[2px_2px_0_0_#facc15] transition-all hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-none"
        >
          📄 {scope === "month" ? "주간 보고서" : "마감 보고서"}
        </button>
        <button
          onClick={download}
          className="border-[2px] border-[#0a0a0a] bg-yellow-300 px-3 py-1.5 text-[12px] font-extrabold shadow-[2px_2px_0_0_#0a0a0a] transition-all hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-none"
        >
          ⬇ HTML 내보내기
        </button>
        </div>
      </div>

      {/* 반박 콜아웃 — 성장의 질 */}
      <div className="border-[3px] border-[#0a0a0a] bg-yellow-100 p-4 shadow-[4px_4px_0_0_#0a0a0a]">
        <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#0a0a0a]/70">성장의 질 — 신규출점(평수증가) vs 기존점 매출</p>
        <p className="mt-1.5 text-[13.5px] font-bold text-[#0a0a0a] leading-relaxed">
          매출 <b>{h.delta}</b>({pctS(t.salesGrowthPct)}) {h.verb} —
          신규출점(평수증가 포함) <b>{eokS(g.newExpand)}억</b> ·{" "}
          <span className="bg-yellow-300 px-1">기존점 매출 {eokS(g.existingSales)}억</span>
          {g.closed ? ` · 퇴점 ${eokS(g.closed)}억` : ""}.
        </p>
        <p className="mt-1.5 text-[12px] font-medium text-[#0a0a0a]/75">
          기존점({d.existingCount - d.areaUnknownCount}곳) 동일면적 매출 <b>{pctS(d.existingDppGrowthPct)}</b>{" "}
          {d.existingDppGrowthPct >= 0 ? "성장 — 면적 확대와 무관한 순수 매출 성장." : "감소 — 면적과 무관하게 좌판효율이 떨어짐."}
          {g.existingSales > 0 && t.salesDelta > 0 && ` 전체 증가의 ${Math.round((g.existingSales / t.salesDelta) * 100)}%가 기존점 매출 기여.`}
        </p>
      </div>

      {/* KPI 3장 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi title="매출" cur={`${eok(t.salesCur)}억`} prev={`${eok(t.salesPrev)}억`} pct={t.salesGrowthPct} />
        <Kpi title="전용면적" cur={`${t.areaCur.toLocaleString()}평`} prev={`${t.areaPrev.toLocaleString()}평`} pct={t.areaGrowthPct} sub={`${t.areaDelta >= 0 ? "+" : ""}${t.areaDelta.toLocaleString()}평`} />
        <Kpi title="일평당매출 (원/평·일)" cur={won(t.dppCur)} prev={won(t.dppPrev)} pct={t.dppGrowthPct} highlight />
        <Kpi title="지점 수" cur={`${t.storeCur}곳`} prev={`${t.storePrev}곳`}
          pct={t.storePrev ? Math.round(((t.storeCur - t.storePrev) / t.storePrev) * 1000) / 10 : 0}
          sub={`신규 ${t.storeNew} · 퇴점 ${t.storeClosed}`} />
      </div>

      {/* 데이터 품질 안내 (D3·D4) — 해당될 때만 */}
      {(unmatchedShare >= 0.5 || d.areaUnknownCount > 0) && (
        <div className="border-[2px] border-amber-500 bg-amber-50 px-3 py-2 text-[11.5px] font-bold text-amber-900">
          {unmatchedShare >= 0.5 && (
            <p>⚠ 면적이 매칭되지 않은 매출 {eok(t.unmatchedCur)}억({unmatchedShare}%)은 일평당매출 계산에서 제외했습니다. 증감은 기존점 매출에 포함됩니다.</p>
          )}
          {d.areaUnknownCount > 0 && (
            <p>⚠ 면적이 확인되지 않은 기존점 {d.areaUnknownCount}곳은 면적/효율 분해 없이 증감 전체를 기존점 매출로 집계했습니다(표의 ‘면적?’ 표시).</p>
          )}
        </div>
      )}

      {/* 성장 분해 막대 (3버킷) */}
      <Waterfall g={g} />

      {/* U6: 월별 추이 */}
      {scope === "month" && report.series && (
        <WeeklyPanel r={report} ctx={commentCtx}
          proj={computeProjection(report, daysInMonth(report.curLabel), monthSalesFromTrend(trendView, report.prevLabel))} />
      )}
      {scope === "cum" && <ClosingPanel r={report} ctx={commentCtx} trend={trendView} />}

      {trendView && <TrendChart t={trendView} />}

      {/* U3: 보기 전환 */}
      <div className="flex flex-wrap gap-1.5">
        <ScopeBtn active={view === "store"} onClick={() => setView("store")}>🏬 지점별 ({report.stores.length})</ScopeBtn>
        <ScopeBtn active={view === "brand"} onClick={() => setView("brand")}>🏷 브랜드별 ({report.brands.length})</ScopeBtn>
        <ScopeBtn active={view === "matrix"} onClick={() => setView("matrix")}>🔲 브랜드×지점</ScopeBtn>
        <ScopeBtn active={view === "movers"} onClick={() => setView("movers")}>📈 성장·하락 TOP</ScopeBtn>
      </div>

      {view === "matrix" && <MatrixView r={report} />}
      {view === "movers" && <MoversView r={report} />}

      {view === "brand" && (
        <BrandTable rows={sortedBrands} toggle={bToggle} arrow={bArrow} week={report.week?.brands} ctx={commentCtx} />
      )}

      {/* U7: 지점표 필터·검색 */}
      {view === "store" && (
        <div className="flex flex-wrap items-center gap-1.5">
          {STORE_FILTERS.map(([k, label]) => (
            <button key={k} onClick={() => { setKindFilter(k); setExpanded(null); }}
              className={`border-[2px] border-[#0a0a0a] px-2.5 py-1 text-[11.5px] font-bold transition ${kindFilter === k ? "bg-yellow-300 shadow-[2px_2px_0_0_#0a0a0a]" : "bg-white hover:bg-yellow-50"}`}>
              {label}
            </button>
          ))}
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value.trim()); setExpanded(null); }} placeholder="지점 검색"
            className="ml-1 w-40 border-[2px] border-[#0a0a0a] bg-white px-2 py-1 text-[12px] outline-none" />
          <span className="text-[11px] font-bold text-[#0a0a0a]/50">{sortedStores.length}/{report.stores.length}곳</span>
        </div>
      )}

      {/* 지점별 표 — 전 컬럼 정렬 */}
      {view === "store" && (
      <div className="overflow-x-auto border-[2px] border-[#0a0a0a]">
        <table className="w-full min-w-[760px] text-[12px]">
          <thead className="bg-[#0a0a0a] text-white select-none">
            <tr>
              {([
                ["store", "지점", "text-left"], ["kind", "구분", "text-center"],
                ["areaCur", "면적(전→당)", "text-right"], ["areaDelta", "면적증감", "text-right"],
                ["dppCur", "일평당(전→당)", "text-right"], ["dppGrowthPct", "일평당증감", "text-right"],
                ["salesCur", "매출(백만)", "text-right"], ["areaEffect", "평수증가효과", "text-right"], ["effEffect", "기존점매출", "text-right"],
              ] as [SortKey, string, string][]).map(([k, label, align]) => (
                <th key={k} onClick={() => toggle(k)}
                  className={`px-2 py-2 cursor-pointer hover:bg-white/10 whitespace-nowrap ${align}`}>
                  {label}{arrow(k)}
                </th>
              ))}
              {report.week && <th className="px-2 py-2 text-right whitespace-nowrap" title="직전 업로드 대비 누적 전년비 변화">지난주 대비</th>}
              <th className="px-2 py-2 text-center">💬</th>
            </tr>
          </thead>
          <tbody>
            {sortedStores.length === 0 && (
              <tr><td colSpan={storeCols} className="px-3 py-8 text-center text-slate-400">조건에 맞는 지점이 없습니다</td></tr>
            )}
            {sortedStores.map((s) => {
              const canExpand = !!s.decomposition;
              const isOpen = expanded === s.store;
              return (
                <Fragment key={s.store}>
                  <tr
                    onClick={() => canExpand && setExpanded(isOpen ? null : s.store)}
                    className={`border-b border-slate-100 ${s.kind === "closed" ? "opacity-55" : ""} ${canExpand ? "cursor-pointer hover:bg-yellow-50" : ""} ${isOpen ? "bg-yellow-100" : ""}`}
                  >
                    <td className="px-3 py-1.5 font-bold text-[#0a0a0a] whitespace-nowrap">
                      {canExpand && <span className="mr-1 text-[10px] text-[#0a0a0a]/60">{isOpen ? "▾" : "▸"}</span>}
                      {s.store}
                      {s.areaUnknown && <span className="ml-1 border border-amber-500 px-1 text-[9px] font-extrabold text-amber-700" title="면적 미확인 — 면적/효율 분해 불가">면적?</span>}
                      {s.unmatchedPct >= 5 && <span className="ml-1 border border-amber-500 px-1 text-[9px] font-extrabold text-amber-700" title="면적 미매칭 매출 비중 — 일평당 계산에서 제외">미매칭 {s.unmatchedPct}%</span>}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <span className={`border-[1.5px] border-[#0a0a0a] px-1 py-0 text-[9px] font-extrabold ${s.kind === "new" ? "bg-violet-200" : s.kind === "closed" ? "bg-rose-200" : "bg-white"}`}>{KIND_LABEL[s.kind]}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-600 whitespace-nowrap">{s.areaPrev.toLocaleString()}→{s.areaCur.toLocaleString()}</td>
                    <td className="px-2 py-1.5 text-right font-mono" style={{ color: s.areaDelta > 0 ? "#0d9e6e" : s.areaDelta < 0 ? "#e53e3e" : "#94a3b8" }}>{s.areaDelta > 0 ? "+" : ""}{s.areaDelta.toLocaleString()}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-600 whitespace-nowrap">{won(s.dppPrev)}→{won(s.dppCur)}</td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold" style={{ color: s.kind === "new" ? "#7c3aed" : s.dppGrowthPct >= 0 ? "#0d9e6e" : "#e53e3e" }}>{s.kind === "new" ? "신규" : pctS(s.dppGrowthPct)}</td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold">{mil(s.salesCur)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-500">{s.kind === "existing" ? mil(s.areaEffect) : "—"}</td>
                    <td className="px-2 py-1.5 text-right font-mono" style={{ color: s.kind !== "existing" ? "#94a3b8" : s.effEffect >= 0 ? "#0d9e6e" : "#e53e3e" }}>{s.kind === "existing" ? mil(s.effEffect) : "—"}</td>
                    {report.week && <WeekCell d={report.week.stores[s.store]} />}
                    {commentCtx && (
                      <td className="px-2 py-1.5 text-center">
                        <CommentButton has={cmap.has(commentKey("store", s.store))} open={editing === commentKey("store", s.store)}
                          onClick={() => setEditing(editing === commentKey("store", s.store) ? null : commentKey("store", s.store))} />
                      </td>
                    )}
                  </tr>
                  {commentCtx && (editing === commentKey("store", s.store) || cmap.has(commentKey("store", s.store))) && (
                    <CommentRow ctx={commentCtx} type="store" k={s.store} cols={storeCols} />
                  )}
                  {isOpen && s.decomposition && (
                    <tr className="bg-[#FAF7EC]">
                      <td colSpan={storeCols} className="px-3 py-2">
                        <DecompositionView decomp={s.decomposition} subLabel="브랜드" defaultOpen />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      <p className="text-[10px] font-medium text-[#0a0a0a]/55">
        평수증가효과 = (당기−전기 면적) × 평균 평당매출(→ 신규출점으로 합산) · 기존점매출 = 평균 면적 × (당기−전기 평당매출).
        대칭(Shapley) 분해라 합은 정확히 매출 증감과 일치. 신규점·평수증가는 모두 신규출점으로 집계. 금액 단위: 억/백만.
        {view === "brand" && " 브랜드별은 지점×브랜드 단위로 분해해 합산 — 지점별 합계와 버킷 배분이 조금 다를 수 있으나 각각 합은 매출 증감과 일치."}
      </p>
    </div>
  );
}

function BrandTable({ rows, toggle, arrow, week, ctx }: {
  rows: LifestyleBrandLine[];
  toggle: (k: BrandSortKey) => void;
  arrow: (k: BrandSortKey) => string;
  week?: Record<string, WeekDelta>;
  ctx?: CommentCtx;
}) {
  const nCols = 9 + (week ? 1 : 0) + (ctx ? 1 : 0);
  const cols: [BrandSortKey, string, string][] = [
    ["brand", "브랜드", "text-left"], ["storesCur", "지점(전→당)", "text-right"],
    ["salesCur", "매출(백만)", "text-right"], ["salesGrowthPct", "전년비", "text-right"],
    ["newExpand", "신규출점", "text-right"], ["existing", "기존점매출", "text-right"], ["closed", "퇴점", "text-right"],
    ["dppCur", "일평당(전→당)", "text-right"], ["dppGrowthPct", "일평당증감", "text-right"],
  ];
  const signed = (n: number) => (n === 0 ? "—" : `${n > 0 ? "+" : ""}${mil(n)}`);
  const tone = (n: number) => (n > 0 ? "#0d9e6e" : n < 0 ? "#e53e3e" : "#94a3b8");
  return (
    <div className="overflow-x-auto border-[2px] border-[#0a0a0a]">
      <table className="w-full min-w-[820px] text-[12px]">
        <thead className="bg-[#0a0a0a] text-white select-none">
          <tr>
            {cols.map(([k, label, align]) => (
              <th key={k} onClick={() => toggle(k)} className={`px-2 py-2 cursor-pointer hover:bg-white/10 whitespace-nowrap ${align}`}>
                {label}{arrow(k)}
              </th>
            ))}
            {week && <th className="px-2 py-2 text-right whitespace-nowrap" title="직전 업로드 대비 누적 전년비 변화">지난주 대비</th>}
            {ctx && <th className="px-2 py-2 text-center">💬</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <Fragment key={b.brand}>
            <tr className={`border-b border-slate-100 ${b.salesCur <= 0 ? "opacity-55" : ""}`}>
              <td className="px-3 py-1.5 font-bold text-[#0a0a0a] whitespace-nowrap">{b.brand}</td>
              <td className="px-2 py-1.5 text-right font-mono text-slate-600">{b.storesPrev}→{b.storesCur}</td>
              <td className="px-2 py-1.5 text-right font-mono font-bold">{mil(b.salesCur)}</td>
              <td className="px-2 py-1.5 text-right font-mono font-bold" style={{ color: b.salesPrev <= 0 ? "#7c3aed" : tone(b.salesGrowthPct) }}>
                {b.salesPrev <= 0 ? "신규" : pctS(b.salesGrowthPct)}
              </td>
              <td className="px-2 py-1.5 text-right font-mono" style={{ color: b.newExpand ? "#7c3aed" : "#94a3b8" }}>{signed(b.newExpand)}</td>
              <td className="px-2 py-1.5 text-right font-mono" style={{ color: tone(b.existing) }}>{signed(b.existing)}</td>
              <td className="px-2 py-1.5 text-right font-mono" style={{ color: tone(b.closed) }}>{signed(b.closed)}</td>
              <td className="px-2 py-1.5 text-right font-mono text-slate-600 whitespace-nowrap">{won(b.dppPrev)}→{won(b.dppCur)}</td>
              <td className="px-2 py-1.5 text-right font-mono font-bold" style={{ color: b.dppPrev ? tone(b.dppGrowthPct) : "#94a3b8" }}>
                {b.dppPrev ? pctS(b.dppGrowthPct) : "—"}
              </td>
              {week && <WeekCell d={week[b.brand]} />}
              {ctx && (
                <td className="px-2 py-1.5 text-center">
                  <CommentButton has={ctx.map.has(commentKey("brand", b.brand))} open={ctx.editing === commentKey("brand", b.brand)}
                    onClick={() => ctx.setEditing(ctx.editing === commentKey("brand", b.brand) ? null : commentKey("brand", b.brand))} />
                </td>
              )}
            </tr>
            {ctx && (ctx.editing === commentKey("brand", b.brand) || ctx.map.has(commentKey("brand", b.brand))) && (
              <CommentRow ctx={ctx} type="brand" k={b.brand} cols={nCols} />
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScopeBtn({ active, disabled, onClick, children }: { active: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`border-[2px] border-[#0a0a0a] px-3 py-1.5 text-[12px] font-extrabold transition-all ${
        active
          ? "bg-yellow-300 text-[#0a0a0a] shadow-[2px_2px_0_0_#0a0a0a]"
          : disabled
            ? "cursor-not-allowed border-slate-300 bg-white text-slate-300"
            : "bg-white text-[#0a0a0a]/60 hover:text-[#0a0a0a]"
      }`}
    >
      {children}
    </button>
  );
}

function Kpi({ title, cur, prev, pct, sub, highlight }: { title: string; cur: string; prev: string; pct: number; sub?: string; highlight?: boolean }) {
  const up = pct >= 0;
  return (
    <div className={`border-[2px] border-[#0a0a0a] px-4 py-3 shadow-[3px_3px_0_0_#0a0a0a] ${highlight ? "bg-yellow-50" : "bg-white"}`}>
      <p className="text-[10px] font-extrabold uppercase tracking-[.12em] text-[#0a0a0a]/60">{title}</p>
      <p className="mt-1 font-mono text-[22px] font-extrabold tabular-nums text-[#0a0a0a]">{cur}</p>
      <p className="mt-0.5 text-[11px] font-bold text-[#0a0a0a]/55">
        전년 {prev} <span style={{ color: up ? "#0d9e6e" : "#e53e3e" }} className="font-extrabold">({pctS(pct)})</span>
        {sub ? <span className="ml-1 text-[#0a0a0a]/45">{sub}</span> : null}
      </p>
    </div>
  );
}

function Waterfall({ g }: { g: ReturnType<typeof regroup> }) {
  const parts = [
    { label: "신규출점(평수증가 포함)", v: g.newExpand, color: LIFESTYLE_COLORS.newExpand },
    { label: "기존점 매출", v: g.existingSales, color: LIFESTYLE_COLORS.existing },
    ...(g.closed ? [{ label: "퇴점", v: g.closed, color: LIFESTYLE_COLORS.closed }] : []),
  ];
  const max = Math.max(1, ...parts.map((p) => Math.abs(p.v)));
  return (
    <div className="border-[2px] border-[#0a0a0a] bg-white p-4 shadow-[3px_3px_0_0_#0a0a0a]">
      <p className="mb-3 text-[11px] font-extrabold uppercase tracking-wider text-[#0a0a0a]/65">매출 증감 분해 (총 {eokS(g.total)}억)</p>
      <div className="space-y-2">
        {parts.map((p) => (
          <div key={p.label} className="flex items-center gap-2">
            <span className="w-36 shrink-0 text-[11px] font-bold text-[#0a0a0a]/70">{p.label}</span>
            <div className="relative h-4 flex-1 border-[1.5px] border-[#0a0a0a] bg-white">
              <div className="absolute inset-y-0 left-0" style={{ width: `${(Math.abs(p.v) / max) * 100}%`, background: p.color }} />
            </div>
            <span className="w-20 shrink-0 text-right font-mono text-[11.5px] font-extrabold tabular-nums text-[#0a0a0a]">{eokS(p.v)}억</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** U6 월별 추이 — 전년(회색)·당년(검정) 매출 막대 + 아래 일평당 전년비. 월별 이력 테이블 기준. */
function TrendChart({ t }: { t: LifestyleTrend }) {
  const max = Math.max(1, ...t.months.map((m) => Math.max(m.s1 ?? 0, m.s0 ?? 0)));
  const yoy = (m: LifestyleTrend["months"][number]) =>
    m.dpp1 != null && m.dpp0 ? Math.round(((m.dpp1 - m.dpp0) / m.dpp0) * 1000) / 10 : null;
  return (
    <div className="border-[2px] border-[#0a0a0a] bg-white p-4 shadow-[3px_3px_0_0_#0a0a0a]">
      <p className="mb-3 text-[11px] font-extrabold uppercase tracking-wider text-[#0a0a0a]/65">
        월별 매출 추이 — {t.prevYear} vs {t.year} <span className="normal-case font-bold text-[#0a0a0a]/45">(월별 이력 기준)</span>
      </p>
      <div className="grid h-36 grid-cols-12 items-end gap-1 border-b-[2px] border-[#0a0a0a] px-0.5">
        {t.months.map((m) => (
          <div key={m.m} className="flex h-full items-end gap-[2px]"
            title={`${m.m}월 · 전년 ${m.s0 == null ? "-" : `${eok(m.s0)}억`} / 당년 ${m.s1 == null ? "-" : `${eok(m.s1)}억`}`}>
            <div className="flex-1 bg-slate-300" style={{ height: `${((m.s0 ?? 0) / max) * 100}%` }} />
            <div className="flex-1 bg-[#0a0a0a]" style={{ height: `${((m.s1 ?? 0) / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-12 gap-1 px-0.5 pt-1 text-center text-[10px] font-bold text-[#0a0a0a]/55">
        {t.months.map((m) => {
          const y = yoy(m);
          return (
            <div key={m.m}>
              {m.m}월
              <span className="block font-mono tabular-nums" style={{ color: y == null ? "#94a3b8" : y >= 0 ? "#0d9e6e" : "#e53e3e" }}>
                {y == null ? "—" : pctS(y)}
              </span>
            </div>
          );
        })}
      </div>
      <p className="mt-1.5 text-[10.5px] font-bold text-[#0a0a0a]/50">
        <span className="mr-1 inline-block h-2.5 w-2.5 border border-[#0a0a0a] bg-slate-300 align-[-1px]" />전년
        <span className="ml-3 mr-1 inline-block h-2.5 w-2.5 border border-[#0a0a0a] bg-[#0a0a0a] align-[-1px]" />당년 · 아래 숫자 = 일평당매출 전년비
      </p>
    </div>
  );
}

/** 지난주(직전 업로드) 대비 누적 전년비 변화 %p — 개선 초록 / 악화 빨강 (V1) */
function WeekCell({ d }: { d?: WeekDelta }) {
  if (!d || (d.yoyBefore === 0 && d.yoyNow === 0) || (d.yoyBefore === -100 && d.yoyNow === -100)) return <td className="px-2 py-1.5 text-right font-mono text-slate-300">—</td>;
  const v = d.yoyDeltaPp;
  return (
    <td className="px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap"
      style={{ color: v > 0 ? "#0d9e6e" : v < 0 ? "#e53e3e" : "#94a3b8" }}
      title={`전년비 ${pctS(d.yoyBefore)} → ${pctS(d.yoyNow)} · 이번 주 매출 ${mil(d.weekCur)}백만(전년 같은 구간 ${mil(d.weekPrev)}백만)`}>
      {v > 0 ? "▲" : v < 0 ? "▼" : ""}{Math.abs(v).toFixed(1)}%p
    </td>
  );
}

/** V1 주간 변화 — 직전 업로드(N일) → 이번(M일). 같은 달 업로드가 1번뿐이면 안내만. */
function WeeklyPanel({ r, ctx, proj }: { r: LifestyleReport; ctx?: CommentCtx; proj: MonthProjection }) {
  const w = r.week;
  const series = r.series ?? [];
  const summary = ctx?.map.get(commentKey("summary", ""));
  return (
    <div className="border-[2px] border-[#0a0a0a] bg-white p-4 shadow-[3px_3px_0_0_#0a0a0a]">
      <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[#0a0a0a]/65">주간 변화 — 같은 달 업로드 스냅샷 기준</p>
      {ctx && (
        <div className="mb-3 border-[2px] border-dashed border-[#0a0a0a]/30 bg-[#FAF7EC] px-3 py-2">
          <p className="mb-1 text-[10.5px] font-extrabold text-[#0a0a0a]/60">이번 주 총평 (주간 보고서 첫 줄에 들어갑니다 · 비우면 자동 문장)</p>
          <CommentEditor scope={ctx.scope} ym={ctx.ym} targetType="summary" targetKey="" existing={summary}
            placeholder="예: 모던하우스 겨울 시즌 상품 입고 지연으로 1주차 부진, 2주차 회복 중" />
        </div>
      )}
      {w ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <p className="text-[10.5px] font-bold text-[#0a0a0a]/55">이번 주 매출 ({w.beforeDays + 1}~{w.nowDays}일)</p>
            <p className="font-mono text-[20px] font-extrabold tabular-nums">{eok(w.total.weekCur)}억</p>
            <p className="text-[11px] font-bold text-[#0a0a0a]/55">
              전년 같은 구간 {eok(w.total.weekPrev)}억{" "}
              <span style={{ color: w.total.weekGrowthPct >= 0 ? "#0d9e6e" : "#e53e3e" }}>({pctS(w.total.weekGrowthPct)})</span>
            </p>
          </div>
          <div>
            <p className="text-[10.5px] font-bold text-[#0a0a0a]/55">누적 전년비 (1~{w.beforeDays}일 → 1~{w.nowDays}일)</p>
            <p className="font-mono text-[20px] font-extrabold tabular-nums">{pctS(w.total.yoyBefore)} → {pctS(w.total.yoyNow)}</p>
            <p className="text-[11px] font-bold" style={{ color: w.total.yoyDeltaPp >= 0 ? "#0d9e6e" : "#e53e3e" }}>
              {w.total.yoyDeltaPp >= 0 ? "개선" : "악화"} {Math.abs(w.total.yoyDeltaPp).toFixed(1)}%p
            </p>
          </div>
          <div>
            <p className="text-[10.5px] font-bold text-[#0a0a0a]/55">일평당매출 (누적)</p>
            <p className="font-mono text-[20px] font-extrabold tabular-nums">{won(w.dppBefore)} → {won(w.dppNow)}</p>
            <p className="text-[11px] font-bold text-[#0a0a0a]/55">원/평·일</p>
          </div>
        </div>
      ) : (
        <p className="text-[12px] font-bold text-[#0a0a0a]/55">이번 달 업로드가 한 번뿐입니다. 다음 주에 업로드하면 지난주 대비가 표시됩니다.</p>
      )}
      {proj.days < proj.monthDays && <ProjectionRow p={proj} />}
      {series.length > 1 && (
        <table className="mt-3 w-full text-[11.5px]">
          <thead className="bg-[#F1ECDB] text-[#0a0a0a]">
            <tr>
              <th className="px-2 py-1 text-left">누적 구간</th>
              <th className="px-2 py-1 text-right">매출</th><th className="px-2 py-1 text-right">전년</th><th className="px-2 py-1 text-right">전년비</th>
              <th className="px-2 py-1 text-right">일평당</th><th className="px-2 py-1 text-right">일평당 전년비</th>
            </tr>
          </thead>
          <tbody>
            {series.map((p) => (
              <tr key={p.days} className="border-t border-slate-100">
                <td className="px-2 py-1 font-bold">1~{p.days}일</td>
                <td className="px-2 py-1 text-right font-mono">{eok(p.salesCur)}억</td>
                <td className="px-2 py-1 text-right font-mono text-slate-500">{eok(p.salesPrev)}억</td>
                <td className="px-2 py-1 text-right font-mono font-bold" style={{ color: p.growthPct >= 0 ? "#0d9e6e" : "#e53e3e" }}>{pctS(p.growthPct)}</td>
                <td className="px-2 py-1 text-right font-mono">{won(p.dppCur)}</td>
                <td className="px-2 py-1 text-right font-mono" style={{ color: p.dppGrowthPct >= 0 ? "#0d9e6e" : "#e53e3e" }}>{pctS(p.dppGrowthPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * 누적 마감 피드백 — 연도 단위 총평(마감 보고서 첫 줄) + 분기·반기 실적.
 * 총평·브랜드·지점 코멘트는 연도 키로 저장돼 1~11월 → 1~12월 갱신 후에도 남는다.
 */
function ClosingPanel({ r, ctx, trend }: { r: LifestyleReport; ctx: CommentCtx; trend: LifestyleTrend | null }) {
  const summary = ctx.map.get(commentKey("summary", ""));
  const isClosed = r.through?.endsWith("-12") ?? false;
  const rows = trend && trend.year === r.period ? trendPeriods(trend) : [];
  const notes = (r.comments ?? []).filter((c) => c.targetType !== "summary").length;
  return (
    <div className="border-[2px] border-[#0a0a0a] bg-white p-4 shadow-[3px_3px_0_0_#0a0a0a]">
      <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[#0a0a0a]/65">
        {r.period}년 {isClosed ? "연간 마감" : "누적"} 피드백{" "}
        <span className="normal-case font-bold text-[#0a0a0a]/45">
          — {r.periodNote}{!isClosed && " · 12월 마감 파일을 올리면 같은 코멘트가 그대로 이어집니다"}
        </span>
      </p>
      <div className="mb-3 border-[2px] border-dashed border-[#0a0a0a]/30 bg-[#FAF7EC] px-3 py-2">
        <p className="mb-1 text-[10.5px] font-extrabold text-[#0a0a0a]/60">
          {r.period}년 총평 (마감 보고서 첫 줄 · 비우면 자동 문장) · 브랜드·지점 코멘트 {notes}건은 아래 표의 💬로
        </p>
        <CommentEditor scope={ctx.scope} ym={ctx.ym} targetType="summary" targetKey="" existing={summary}
          placeholder="예: 신규 3개점 출점으로 면적 +8%, 기존점은 하반기 모던하우스 리뉴얼 효과로 일평당 회복. 27년 과제: 하위 지점 MD 개편" />
      </div>
      {rows.length > 0 ? (
        <table className="w-full text-[11.5px]">
          <thead className="bg-[#F1ECDB] text-[#0a0a0a]">
            <tr>
              <th className="px-2 py-1 text-left">기간</th>
              <th className="px-2 py-1 text-right">{trend!.year} 매출</th>
              <th className="px-2 py-1 text-right">{trend!.prevYear} 같은 달</th>
              <th className="px-2 py-1 text-right">증감</th>
              <th className="px-2 py-1 text-right">전년비</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.label} className={`border-t border-slate-100 ${p.label === "연간" ? "bg-yellow-100 font-extrabold" : p.label.endsWith("반기") ? "bg-[#FAF7EC]" : ""}`}>
                <td className="px-2 py-1 font-bold">
                  {p.label}
                  {p.partial && <span className="ml-1 text-[10px] font-bold text-[#0a0a0a]/45">({p.months[0]}~{p.months[p.months.length - 1]}월)</span>}
                </td>
                <td className="px-2 py-1 text-right font-mono tabular-nums">{eok(p.s1)}억</td>
                <td className="px-2 py-1 text-right font-mono tabular-nums text-slate-500">{eok(p.s0)}억</td>
                <td className="px-2 py-1 text-right font-mono tabular-nums">{eokS(p.s1 - p.s0)}억</td>
                <td className="px-2 py-1 text-right font-mono font-bold tabular-nums"
                  style={{ color: p.growthPct == null ? "#94a3b8" : p.growthPct >= 0 ? "#0d9e6e" : "#e53e3e" }}>
                  {p.growthPct == null ? "—" : pctS(p.growthPct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[11.5px] font-bold text-[#0a0a0a]/55">
          분기·반기 실적은 &lsquo;오프라인 월별 이력(5·M)&rsquo; 파일을 올리면 표시됩니다.
        </p>
      )}
      <p className="mt-2 text-[10px] font-medium text-[#0a0a0a]/45">
        분기·반기는 월별 이력 기준(같은 달끼리 비교). 위 KPI·분해는 누적 파일 기준이라 금액이 조금 다를 수 있습니다.
      </p>
    </div>
  );
}

/** 코멘트 편집 상태 공유 (V6) */
interface CommentCtx {
  scope: LifestyleScope;
  /** 당월 'YYYY-MM' / 누적 'YYYY' */
  ym: string;
  map: Map<string, ReportComment>;
  editing: string | null;
  setEditing: (k: string | null) => void;
}

/** 표 아래 한 줄: 편집 중이면 편집기, 아니면 저장된 코멘트 표시 */
function CommentRow({ ctx, type, k, cols }: { ctx: CommentCtx; type: "brand" | "store"; k: string; cols: number }) {
  const key = commentKey(type, k);
  const existing = ctx.map.get(key);
  const open = ctx.editing === key;
  return (
    <tr className="bg-[#FFFBEA]">
      <td colSpan={cols} className="px-3 py-1.5">
        {open
          ? <CommentEditor scope={ctx.scope} ym={ctx.ym} targetType={type} targetKey={k} existing={existing} onClose={() => ctx.setEditing(null)} />
          : <p className="text-[11.5px] font-bold text-[#0a0a0a]/75">💬 {existing?.body}</p>}
      </td>
    </tr>
  );
}

/** V7 월말 예상 — 단순 추정과 전년 패턴 보정, 전년 같은 달 실적 대비 */
function ProjectionRow({ p }: { p: MonthProjection }) {
  return (
    <div className="mt-3 border-t-[2px] border-dashed border-[#0a0a0a]/20 pt-2.5">
      <p className="mb-1 text-[10.5px] font-extrabold text-[#0a0a0a]/60">
        월말 예상 ({p.days}일 경과 / {p.monthDays}일) — 참고용 추정
      </p>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px] font-bold">
        <span>전년 패턴 보정 <b className="font-mono text-[15px]">{p.pattern != null ? `${(p.pattern / 1e8).toFixed(1)}억` : "—"}</b>
          {p.patternYoy != null && <span className="ml-1 font-mono" style={{ color: p.patternYoy >= 0 ? "#0d9e6e" : "#e53e3e" }}>({p.patternYoy >= 0 ? "+" : ""}{p.patternYoy}%)</span>}
        </span>
        <span className="text-[#0a0a0a]/60">단순 일평균 <b className="font-mono">{(p.simple / 1e8).toFixed(1)}억</b>
          {p.simpleYoy != null && <span className="ml-1 font-mono">({p.simpleYoy >= 0 ? "+" : ""}{p.simpleYoy}%)</span>}
        </span>
        <span className="text-[#0a0a0a]/60">전년 같은 달 실적 <b className="font-mono">{p.prevFull != null ? `${(p.prevFull / 1e8).toFixed(1)}억` : "월별 이력 없음"}</b></span>
      </div>
      <p className="mt-1 text-[10px] font-medium text-[#0a0a0a]/45">
        전년 패턴 보정 = 누적 매출 × (전년 같은 달 월 전체 ÷ 전년 같은 구간). 월말·주말 쏠림을 반영하지만 올해 프로모션·휴점 등은 반영하지 못합니다.
      </p>
    </div>
  );
}
