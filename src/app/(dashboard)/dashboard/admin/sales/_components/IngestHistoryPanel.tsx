"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { restoreLastUpload, type RestorableTable } from "../_actions";

// E2 업로드 이력 + E5 직전 업로드로 되돌리기.
// 이력은 sales_ingest_log (swap/restore 때 DB 함수가 기록).

export interface IngestLogRow {
  id: number;
  table: string;
  rows: number;
  action: string;
  at: string;
  actor: string | null;
}

const TABLE_LABEL: Record<string, string> = {
  sales_offline_month: "6. 오프라인 당월",
  sales_offline_cum: "5. 오프라인 누적",
  sales_offline_monthly_hist: "5·M. 오프라인 월별 이력",
  sales_online_monthly: "9. 온라인 당월",
  sales_online_cum: "8. 온라인 누적",
};
const RESTORABLE: RestorableTable[] = [
  "sales_offline_month", "sales_offline_cum", "sales_offline_monthly_hist", "sales_online_monthly", "sales_online_cum",
];

function fmt(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export default function IngestHistoryPanel({ logs, error }: { logs: IngestLogRow[]; error: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  // 테이블별 마지막 기록 — 마지막이 swap 일 때만 되돌리기 의미가 있다
  const last = new Map<string, IngestLogRow>();
  for (const l of logs) if (!last.has(l.table)) last.set(l.table, l);

  function restore(table: RestorableTable) {
    const label = TABLE_LABEL[table] ?? table;
    const msg =
      `${label} 을(를) 직전 업로드 이전 데이터로 되돌립니다.\n` +
      (table === "sales_offline_month" ? "마지막 업로드가 만든 주간 스냅샷도 함께 정리됩니다.\n" : "") +
      (table === "sales_offline_monthly_hist" ? "마지막 업로드가 교체한 연도만 되돌립니다.\n" : "") +
      "\n진행할까요?";
    if (!window.confirm(msg)) return;
    setBusy(table);
    start(async () => {
      const res = await restoreLastUpload(table);
      setBusy(null);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(`${label} 되돌리기 완료 · ${res.count.toLocaleString("ko-KR")}행`);
      router.refresh();
    });
  }

  return (
    <section className="border-[2px] border-[#0a0a0a] bg-white shadow-[3px_3px_0_0_#0a0a0a]">
      <header className="flex items-center justify-between border-b-[2px] border-[#0a0a0a] bg-[#F1ECDB] px-4 py-2">
        <h2 className="text-[12px] font-extrabold uppercase tracking-[.12em]">업로드 이력 · 되돌리기</h2>
        <span className="text-[10.5px] font-bold text-[#0a0a0a]/60">최근 {logs.length}건</span>
      </header>

      {error && (
        <p className="border-b-[2px] border-amber-500 bg-amber-50 px-4 py-2 text-[11.5px] font-bold text-amber-900">⚠ {error}</p>
      )}

      <div className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-5">
        {RESTORABLE.map((t) => {
          const l = last.get(t);
          const canUndo = l?.action === "swap";
          return (
            <div key={t} className="border-[2px] border-[#0a0a0a] bg-[#FAF7EC] p-2">
              <p className="text-[11px] font-extrabold">{TABLE_LABEL[t]}</p>
              <p className="mt-0.5 font-mono text-[10.5px] tabular-nums text-[#0a0a0a]/70">
                {l ? `${fmt(l.at)} · ${l.action === "swap" ? "업로드" : "되돌림"} ${l.rows.toLocaleString("ko-KR")}행` : "기록 없음"}
              </p>
              <button
                type="button"
                disabled={!canUndo || pending}
                onClick={() => restore(t)}
                title={canUndo ? "직전 업로드 이전 데이터로 되돌립니다" : "되돌릴 업로드가 없습니다(마지막 기록이 업로드일 때만)"}
                className="mt-1.5 w-full border-[2px] border-[#0a0a0a] bg-white px-2 py-1 text-[10.5px] font-extrabold hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy === t ? "되돌리는 중…" : "↶ 직전 업로드 되돌리기"}
              </button>
            </div>
          );
        })}
      </div>

      {logs.length > 0 && (
        <div className="overflow-x-auto border-t-[2px] border-[#0a0a0a]">
          <table className="w-full text-[11px]">
            <thead className="bg-[#0a0a0a] text-white">
              <tr>
                <th className="px-3 py-1.5 text-left">일시</th>
                <th className="px-3 py-1.5 text-left">데이터셋</th>
                <th className="px-3 py-1.5 text-left">작업</th>
                <th className="px-3 py-1.5 text-right">행수</th>
                <th className="px-3 py-1.5 text-left">실행자</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="border-t border-[#0a0a0a]/15">
                  <td className="px-3 py-1 font-mono tabular-nums">{fmt(l.at)}</td>
                  <td className="px-3 py-1">{TABLE_LABEL[l.table] ?? l.table}</td>
                  <td className="px-3 py-1">
                    <span className={`border-[1.5px] border-[#0a0a0a] px-1 text-[9.5px] font-extrabold ${l.action === "swap" ? "bg-yellow-300" : "bg-rose-200"}`}>
                      {l.action === "swap" ? "업로드" : "되돌림"}
                    </span>
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums">{l.rows.toLocaleString("ko-KR")}</td>
                  <td className="px-3 py-1">{l.actor ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
