"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { decodeVacancyCsv, parseVacancyCsv, type VacancyParsed } from "@/lib/vacancyParse";
import { resetVacancyDataset, saveVacancyDataset } from "../_actions";

// E1: 공실 CSV 를 브라우저에서 바로 파싱 → 미리보기 → 저장(app_datasets).
// 예전: 로컬 scripts/import-vacancy.mjs → src/data/vacancy.json 커밋 → 재배포.

export default function VacancyDatasetUpload({ current }: { current: { origin: "db" | "static"; source: string; importedAt: string; count: number } }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<VacancyParsed | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function onPick(f: File | null) {
    setFile(f); setParsed(null); setErr(null);
    if (!f) return;
    try {
      const text = decodeVacancyCsv(await f.arrayBuffer());
      const p = parseVacancyCsv(text);
      if (p.records.length === 0) throw new Error("데이터 행이 없습니다.");
      setParsed(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  function save() {
    if (!parsed || !file) return;
    if (!window.confirm(`공실 데이터 ${parsed.records.length}건으로 교체합니다. 진행할까요?`)) return;
    start(async () => {
      const res = await saveVacancyDataset(parsed.records, file.name);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(`공실 데이터 ${res.count}건 저장 — 공실해결 화면에 바로 반영됩니다`);
      setFile(null); setParsed(null);
      router.refresh();
    });
  }

  function reset() {
    if (!window.confirm("업로드한 공실 데이터를 지우고 저장소 기본값으로 되돌립니다. 진행할까요?")) return;
    start(async () => {
      const res = await resetVacancyDataset();
      if (!res.ok) { toast.error(res.error); return; }
      toast.success("저장소 기본값으로 되돌렸습니다");
      router.refresh();
    });
  }

  const stageCount = parsed
    ? parsed.records.reduce<Record<string, number>>((a, r) => { if (r.stage) a[r.stage] = (a[r.stage] ?? 0) + 1; return a; }, {})
    : null;

  return (
    <div className="border-[2px] border-[#0a0a0a] bg-[#FAF7EC] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[12.5px] font-extrabold">공실해결 (공실N월N주.CSV)</p>
        <p className="font-mono text-[10.5px] tabular-nums text-[#0a0a0a]/65">
          현재: {current.origin === "db" ? "업로드본" : "저장소 기본값"} · {current.source} · {current.count.toLocaleString("ko-KR")}건 ·{" "}
          {new Date(current.importedAt).toLocaleString("ko-KR")}
        </p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => onPick(e.target.files?.[0] ?? null)}
          className="text-[11.5px] file:mr-2 file:border-[2px] file:border-[#0a0a0a] file:bg-white file:px-2 file:py-1 file:text-[11px] file:font-extrabold"
        />
        <button
          type="button"
          disabled={!parsed || pending}
          onClick={save}
          className="border-[2px] border-[#0a0a0a] bg-yellow-300 px-3 py-1 text-[11.5px] font-extrabold shadow-[3px_3px_0_0_#0a0a0a] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {pending ? "저장 중…" : "저장(교체)"}
        </button>
        {current.origin === "db" && (
          <button type="button" disabled={pending} onClick={reset} className="border-[2px] border-[#0a0a0a] bg-white px-2 py-1 text-[11px] font-extrabold hover:bg-rose-100 disabled:opacity-40">
            ↶ 저장소 기본값으로
          </button>
        )}
      </div>
      {err && <p className="mt-2 border-[2px] border-rose-500 bg-rose-50 px-2 py-1 text-[11.5px] font-bold text-rose-700">⚠ {err}</p>}
      {parsed && (
        <p className="mt-2 text-[11px] font-bold text-[#0a0a0a]/70">
          미리보기: <b className="font-mono tabular-nums text-[#0a0a0a]">{parsed.records.length}</b>건 · KPI 해결(리징·리빙×3·4단계){" "}
          <b className="font-mono tabular-nums text-[#0a0a0a]">{parsed.resolvedCount}</b>건 ·{" "}
          {Object.entries(stageCount ?? {}).sort().map(([k, v]) => `${k} ${v}`).join(" · ")}
        </p>
      )}
    </div>
  );
}
