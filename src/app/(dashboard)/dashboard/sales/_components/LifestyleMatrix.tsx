"use client";

// 라이프스타일 리포트 — 브랜드×지점 매트릭스(V3) · 성장·하락 TOP(V4).
// 숫자는 서버 계산(LifestyleReport.cells / topMovers)을 그대로 표시한다.

import { useMemo, useState } from "react";
import type { LifestyleReport, LifestyleCell, Mover, MoverLevel } from "@/lib/sales/lifestyleReportCore";
import { topMovers } from "@/lib/sales/lifestyleReportCore";
import { growthBg } from "@/lib/sales/export-lifestyle-html";

const mil = (n: number) => Math.round(n / 1e6).toLocaleString("ko-KR");
const milS = (n: number) => `${n > 0 ? "+" : ""}${mil(n)}`;
const won = (n: number) => Math.round(n).toLocaleString("ko-KR");
const pctS = (n: number) => `${n >= 0 ? "+" : ""}${n}%`;
const thousand = (n: number) => (n / 1000).toFixed(1);   // 일평당 천원 단위

type Metric = "dpp" | "sales" | "yoy";
type ColorBy = "sales" | "dpp";

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={`border-[2px] border-[#0a0a0a] px-2.5 py-1 text-[11.5px] font-bold transition ${on ? "bg-yellow-300 shadow-[2px_2px_0_0_#0a0a0a]" : "bg-white hover:bg-yellow-50"}`}>
      {children}
    </button>
  );
}

/** V3 브랜드×지점 매트릭스 — 행=브랜드, 열=지점, 칸 색=성장(초록)/하락(빨강) */
export function MatrixView({ r }: { r: LifestyleReport }) {
  const [metric, setMetric] = useState<Metric>("dpp");
  const [colorBy, setColorBy] = useState<ColorBy>("sales");
  const [allBrands, setAllBrands] = useState(false);
  const [picked, setPicked] = useState<LifestyleCell | null>(null);

  const { brands, stores, cellMap } = useMemo(() => {
    const cellMap = new Map(r.cells.map((c) => [`${c.brand}|${c.store}`, c]));
    const brands = r.brands.filter((b) => b.salesCur > 0 || b.salesPrev > 0).map((b) => b.brand);
    const stores = r.stores.filter((s) => s.salesCur > 0 || s.salesPrev > 0).map((s) => s.store);
    return { brands, stores, cellMap };
  }, [r]);
  const shownBrands = allBrands ? brands : brands.slice(0, 20);

  function cellText(c: LifestyleCell): string {
    if (c.kind === "closed") return "퇴점";
    if (metric === "sales") return mil(c.salesCur);
    if (metric === "yoy") return c.kind === "new" ? "신규" : pctS(c.salesGrowthPct);
    return c.dppCur ? thousand(c.dppCur) : "—";
  }
  const colorPct = (c: LifestyleCell) => (colorBy === "sales" ? c.salesGrowthPct : c.dppPrev > 0 && c.dppCur > 0 ? c.dppGrowthPct : null);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-extrabold text-[#0a0a0a]/60">칸 값</span>
        <Pill on={metric === "dpp"} onClick={() => setMetric("dpp")}>일평당(천원)</Pill>
        <Pill on={metric === "sales"} onClick={() => setMetric("sales")}>매출(백만)</Pill>
        <Pill on={metric === "yoy"} onClick={() => setMetric("yoy")}>매출 전년비</Pill>
        <span className="ml-2 text-[11px] font-extrabold text-[#0a0a0a]/60">색 기준</span>
        <Pill on={colorBy === "sales"} onClick={() => setColorBy("sales")}>매출 전년비</Pill>
        <Pill on={colorBy === "dpp"} onClick={() => setColorBy("dpp")}>일평당 전년비</Pill>
      </div>
      <p className="text-[10.5px] font-bold text-[#0a0a0a]/50">
        <span className="mr-1 inline-block h-2.5 w-4 align-[-1px]" style={{ background: growthBg(25) }} />성장
        <span className="ml-2 mr-1 inline-block h-2.5 w-4 align-[-1px]" style={{ background: growthBg(-25) }} />하락
        <span className="ml-2 mr-1 inline-block h-2.5 w-4 align-[-1px]" style={{ background: growthBg(null, "new") }} />신규
        <span className="ml-2 mr-1 inline-block h-2.5 w-4 align-[-1px]" style={{ background: growthBg(null, "closed") }} />퇴점
        · 진할수록 변화가 큼(±30%에서 최대) · 칸을 누르면 상세
      </p>
      <div className="overflow-auto border-[2px] border-[#0a0a0a] bg-white" style={{ maxHeight: 560 }}>
        <table className="border-collapse text-[11px]">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-[3] bg-[#0a0a0a] px-2 py-1.5 text-left text-white">브랜드 \ 지점</th>
              {stores.map((s) => (
                <th key={s} className="sticky top-0 z-[2] bg-[#0a0a0a] px-1.5 py-1.5 text-center font-bold text-white whitespace-nowrap">{s.replace(/점$/, "")}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shownBrands.map((b) => (
              <tr key={b}>
                <td className="sticky left-0 z-[1] border-b border-slate-100 bg-white px-2 py-1 font-bold whitespace-nowrap" title={b}>
                  {b.length > 14 ? `${b.slice(0, 14)}…` : b}
                </td>
                {stores.map((s) => {
                  const c = cellMap.get(`${b}|${s}`);
                  if (!c) return <td key={s} className="border-b border-l border-slate-100 px-1.5 py-1" />;
                  const on = picked?.brand === b && picked?.store === s;
                  return (
                    <td key={s} onClick={() => setPicked(on ? null : c)}
                      className={`cursor-pointer border-b border-l border-slate-100 px-1.5 py-1 text-right font-mono tabular-nums whitespace-nowrap ${on ? "outline outline-2 outline-[#0a0a0a]" : ""}`}
                      style={{ background: growthBg(colorPct(c), c.kind) }}
                      title={`${b} · ${s} — 매출 ${mil(c.salesCur)}백만(${c.kind === "new" ? "신규" : pctS(c.salesGrowthPct)}) · 일평당 ${won(c.dppCur)}원`}>
                      {cellText(c)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {brands.length > 20 && (
        <button onClick={() => setAllBrands((v) => !v)} className="text-[11px] font-bold text-[#0a0a0a]/60 underline">
          {allBrands ? "매출 상위 20개만 보기" : `브랜드 전체 보기 (${brands.length}개)`}
        </button>
      )}
      {picked && (
        <div className="border-[2px] border-[#0a0a0a] bg-[#FAF7EC] px-3 py-2 text-[12px] font-bold">
          {picked.brand} · {picked.store} —{" "}
          매출 {mil(picked.salesPrev)} → {mil(picked.salesCur)}백만 ({picked.kind === "new" ? "신규" : picked.kind === "closed" ? "퇴점" : pctS(picked.salesGrowthPct)})
          {" · "}일평당 {won(picked.dppPrev)} → {won(picked.dppCur)}원{picked.dppPrev > 0 && picked.dppCur > 0 ? ` (${pctS(picked.dppGrowthPct)})` : ""}
          {" · "}면적 {picked.areaPrev} → {picked.areaCur}평
        </div>
      )}
    </div>
  );
}

/** V4 성장·하락 TOP — 브랜드 / 지점 / 브랜드×지점 */
export function MoversView({ r }: { r: LifestyleReport }) {
  const [level, setLevel] = useState<MoverLevel>("brand");
  const m = useMemo(() => topMovers(r, level, 10), [r, level]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <Pill on={level === "brand"} onClick={() => setLevel("brand")}>브랜드</Pill>
        <Pill on={level === "store"} onClick={() => setLevel("store")}>지점</Pill>
        <Pill on={level === "cell"} onClick={() => setLevel("cell")}>브랜드×지점</Pill>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <MoverList title="▲ 매출 증가 TOP 10 (증감액)" rows={m.up} mode="delta" />
        <MoverList title="▼ 매출 감소 TOP 10 (증감액)" rows={m.down} mode="delta" />
        <MoverList title="▼ 일평당매출 하락 TOP 10" rows={m.dppDown} mode="dpp" />
        {r.week
          ? <MoverList title={`▼ 지난주 대비 전년비 악화 TOP 10 (1~${r.week.beforeDays}일 → 1~${r.week.nowDays}일)`} rows={m.weekWorse} mode="week" />
          : <div className="border-[2px] border-dashed border-slate-300 p-4 text-[12px] font-bold text-slate-400">지난주 대비 악화 목록은 같은 달 두 번째 업로드부터 표시됩니다.{level === "cell" ? " (브랜드·지점 단위만)" : ""}</div>}
      </div>
      <p className="text-[10.5px] font-bold text-[#0a0a0a]/50">일평당 하락·주간 악화는 규모가 작은 곳의 큰 %가 덮지 않도록 전년 매출이 부문의 {level === "cell" ? "0.1" : "0.5"}% 이상인 곳만 표시.</p>
    </div>
  );
}

function MoverList({ title, rows, mode }: { title: string; rows: Mover[]; mode: "delta" | "dpp" | "week" }) {
  return (
    <div className="border-[2px] border-[#0a0a0a] bg-white">
      <p className="border-b-[2px] border-[#0a0a0a] bg-[#F1ECDB] px-3 py-1.5 text-[11px] font-extrabold">{title}</p>
      {rows.length === 0 ? (
        <p className="px-3 py-4 text-[12px] text-slate-400">해당 없음</p>
      ) : (
        <table className="w-full text-[11.5px]">
          <tbody>
            {rows.map((x, i) => {
              const main = mode === "delta" ? `${milS(x.delta)}백만` : mode === "dpp" ? pctS(x.dppGrowthPct ?? 0) : `${(x.weekDeltaPp ?? 0).toFixed(1)}%p`;
              const v = mode === "delta" ? x.delta : mode === "dpp" ? (x.dppGrowthPct ?? 0) : (x.weekDeltaPp ?? 0);
              return (
                <tr key={x.key} className="border-b border-slate-100">
                  <td className="w-6 px-2 py-1 font-mono text-slate-400">{i + 1}</td>
                  <td className="px-1 py-1 font-bold">
                    {x.label}
                    {x.tag && <span className={`ml-1 border px-1 text-[9px] font-extrabold ${x.tag === "신규" ? "border-violet-400 text-violet-700" : "border-slate-400 text-slate-500"}`}>{x.tag}</span>}
                  </td>
                  <td className="px-2 py-1 text-right font-mono text-slate-500 whitespace-nowrap">{mil(x.salesPrev)}→{mil(x.salesCur)}</td>
                  <td className="px-2 py-1 text-right font-mono font-bold whitespace-nowrap" style={{ color: v >= 0 ? "#0d9e6e" : "#e53e3e" }}>{main}</td>
                  <td className="px-2 py-1 text-right font-mono text-[10.5px] text-slate-500 whitespace-nowrap">
                    {x.tag ? "" : `전년비 ${pctS(x.growthPct)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
