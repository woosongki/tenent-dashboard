import { NextResponse } from "next/server";
import { syncAll } from "@/lib/notion/sync";
import { requireApproved } from "@/lib/auth/guards";
import { rateLimit } from "@/lib/rate-limit";

/**
 * Notion → Supabase 동기화 라우트.
 *
 * 인증 방식 (둘 중 하나):
 * 1. Vercel Cron — Authorization: Bearer ${CRON_SECRET}
 * 2. 로그인된 사용자가 수동 트리거 — Supabase 세션 쿠키
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300; // 5분 (Vercel hobby 제한 고려)

/** 인증 주체 — "cron" 또는 사용자 id. 실패면 null. */
async function authorize(req: Request): Promise<string | null> {
  // Cron 인증
  const auth = req.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (secret && auth === `Bearer ${secret}`) return "cron";

  // 사용자 인증 + 승인
  const g = await requireApproved();
  return g.ok ? g.user.id : null;
}

export async function GET(req: Request) {
  const who = await authorize(req);
  if (!who) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // R5: 수동 트리거는 노션 API 호출이 많다 — 사용자별 5분에 2회 (Cron 은 제외)
  if (who !== "cron") {
    const limited = await rateLimit(`notion-sync:${who}`, { limit: 2, windowMs: 300_000 });
    if (limited) return NextResponse.json({ error: limited.message }, { status: 429 });
  }

  if (!process.env.NOTION_API_KEY) {
    return NextResponse.json({
      error: "NOTION_API_KEY not configured",
      hint: "Vercel 환경변수에 NOTION_API_KEY를 설정하고 노션 통합을 3개 DB에 share 하세요.",
    }, { status: 503 });
  }

  try {
    const start = Date.now();
    const results = await syncAll();
    const duration = Date.now() - start;
    return NextResponse.json({
      ok: true,
      duration_ms: duration,
      results,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}

export async function POST(req: Request) { return GET(req); }
