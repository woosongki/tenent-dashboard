"use server";

// 매출분석 > 라이프스타일 리포트 서버 액션 — 담당자 코멘트(V6).
// 인증·승인은 세션으로 확인하고, 쓰기는 service_role(RLS 우회) — 코멘트 테이블은 정책 없음.

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { COMMENT_SCOPE, isValidCommentPeriod, type LifestyleScope } from "@/lib/sales/lifestyleReportCore";

type Result = { ok: true } | { ok: false; error: string };
const TARGETS = new Set(["summary", "brand", "store"]);

/**
 * 코멘트 저장(덮어쓰기). body 가 비면 삭제.
 * scope: 당월(ym='YYYY-MM') / 누적(ym='YYYY' — 연도 단위라 1~11월 → 1~12월 갱신 후에도 유지). 생략 시 당월.
 */
export async function saveReportComment(input: {
  scope?: LifestyleScope; ym: string; targetType: "summary" | "brand" | "store"; targetKey: string; body: string;
}): Promise<Result> {
  const scope: LifestyleScope = input.scope === "cum" ? "cum" : "month";
  const { user, isApproved, role } = await getSessionContext();
  if (!user) return { ok: false, error: "로그인이 필요합니다." };
  if (!isApproved && role !== "owner" && role !== "admin") return { ok: false, error: "승인된 사용자만 코멘트를 남길 수 있습니다." };
  if (!isValidCommentPeriod(scope, input.ym)) return { ok: false, error: scope === "cum" ? "기준 연도 형식이 올바르지 않습니다." : "기준월 형식이 올바르지 않습니다." };
  if (!TARGETS.has(input.targetType)) return { ok: false, error: "코멘트 대상이 올바르지 않습니다." };
  const targetKey = input.targetType === "summary" ? "" : input.targetKey.trim().slice(0, 200);
  if (input.targetType !== "summary" && !targetKey) return { ok: false, error: "대상 이름이 비었습니다." };
  const body = input.body.trim();
  if (body.length > 1000) return { ok: false, error: "코멘트는 1,000자 이내로 적어주세요." };

  const svc = createServiceClient();
  const key = { scope: COMMENT_SCOPE[scope], ym: input.ym, target_type: input.targetType, target_key: targetKey };
  if (!body) {
    const { error } = await svc.from("sales_report_comments").delete().match(key);
    if (error) return { ok: false, error: `삭제 실패: ${error.message}` };
  } else {
    const authorName = (user.user_metadata?.name as string | undefined) ?? user.email ?? null;
    const { error } = await svc.from("sales_report_comments").upsert(
      { ...key, body, author_id: user.id, author_name: authorName, updated_at: new Date().toISOString() },
      { onConflict: "scope,ym,target_type,target_key" },
    );
    if (error) {
      const hint = /relation .* does not exist/i.test(error.message) ? " — supabase/sales_weekly_v3.sql 을 먼저 실행하세요." : "";
      return { ok: false, error: `저장 실패: ${error.message}${hint}` };
    }
  }
  revalidatePath("/dashboard/sales");
  return { ok: true };
}
