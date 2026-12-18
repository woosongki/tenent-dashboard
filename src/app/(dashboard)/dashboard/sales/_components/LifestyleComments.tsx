"use client";

// 담당자 코멘트(V6) — 요약·브랜드·지점 단위 원인 메모. 주간/마감 보고서에 자동 포함.
// 당월은 기준월(YYYY-MM), 누적은 연도(YYYY) 단위로 저장된다.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { CommentTarget, LifestyleScope, ReportComment } from "@/lib/sales/lifestyleReportCore";
import { saveReportComment } from "../_actions";

/** 💬 토글 버튼 — 코멘트가 있으면 노란색 */
export function CommentButton({ has, open, onClick }: { has: boolean; open: boolean; onClick: () => void }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      title={has ? "코멘트 보기/수정" : "코멘트 남기기"}
      className={`border-[1.5px] border-[#0a0a0a] px-1.5 text-[11px] leading-5 transition ${open ? "bg-[#0a0a0a] text-white" : has ? "bg-yellow-300" : "bg-white text-[#0a0a0a]/40 hover:text-[#0a0a0a]"}`}
    >
      💬
    </button>
  );
}

export function CommentEditor({ scope = "month", ym, targetType, targetKey, existing, onClose, placeholder }: {
  scope?: LifestyleScope; ym: string; targetType: CommentTarget; targetKey: string;
  existing?: ReportComment; onClose?: () => void; placeholder?: string;
}) {
  const router = useRouter();
  const [text, setText] = useState(existing?.body ?? "");
  const [pending, start] = useTransition();

  function save(body: string) {
    start(async () => {
      const res = await saveReportComment({ scope, ym, targetType, targetKey, body });
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(body.trim() ? `코멘트 저장 — ${scope === "cum" ? "마감" : "주간"} 보고서에 반영됩니다` : "코멘트 삭제");
      router.refresh();
      onClose?.();
    });
  }

  return (
    <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
      <textarea
        value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={2}
        placeholder={placeholder ?? "원인·조치 메모 (예: 리뉴얼 공사로 1주 휴점, 프로모션 종료 영향)"}
        className="w-full resize-y border-[2px] border-[#0a0a0a] bg-white px-2 py-1.5 text-[12px] outline-none"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <button onClick={() => save(text)} disabled={pending || text.trim() === (existing?.body ?? "")}
          className="border-[2px] border-[#0a0a0a] bg-yellow-300 px-2.5 py-0.5 text-[11.5px] font-extrabold shadow-[2px_2px_0_0_#0a0a0a] disabled:opacity-40">
          {pending ? "저장 중…" : "저장"}
        </button>
        {existing && (
          <button onClick={() => save("")} disabled={pending}
            className="border-[2px] border-rose-500 bg-white px-2.5 py-0.5 text-[11.5px] font-bold text-rose-600 disabled:opacity-40">
            삭제
          </button>
        )}
        {onClose && <button onClick={onClose} className="px-1 text-[11.5px] font-bold text-[#0a0a0a]/50 underline">닫기</button>}
        {existing && (
          <span className="text-[10.5px] text-[#0a0a0a]/45">
            {existing.authorName ?? "작성자"} · {new Date(existing.updatedAt).toLocaleString("ko-KR")}
          </span>
        )}
      </div>
    </div>
  );
}
