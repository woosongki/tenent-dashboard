import type { Instrumentation } from "next";

// E7: 서버 오류 기록 — 사용자 제보 전에 관리자 '시스템·데이터셋' 화면에서 확인.
//   Supabase app_error_log(ops_hardening_v4.sql)에 REST 로 1행 insert. SDK 없이 fetch 만 → node/edge 공용.
//   개인정보 보호: 쿼리스트링·헤더·요청 본문은 기록하지 않는다. 메시지는 1,000자로 자른다.
//   기록 실패는 무시(오류 처리 중 오류로 응답을 막지 않기 위해).

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  const e = err as { message?: unknown; digest?: unknown };
  const row = {
    path: String(request.path ?? "").split("?")[0].slice(0, 300),
    method: String(request.method ?? "").slice(0, 10),
    route: String(context.routePath ?? "").slice(0, 300),
    kind: String(context.routeType ?? ""),
    message: String(e?.message ?? err).slice(0, 1000) || "(no message)",
    digest: e?.digest ? String(e.digest).slice(0, 100) : null,
  };
  try {
    await fetch(`${url.replace(/\/$/, "")}/rest/v1/app_error_log`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // 무시
  }
};
