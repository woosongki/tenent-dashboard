import { requireRole } from "@/lib/auth/guards";
import { runHealthChecks } from "@/lib/health";
import { rateLimit } from "@/lib/rate-limit";

// E6 배포 후 상태 점검 (관리자 전용). 시크릿 값은 반환하지 않는다(설정 여부만).
//   200 = 필수 항목 정상, 503 = 실패 항목 있음.
export const dynamic = "force-dynamic";

export async function GET() {
  const g = await requireRole("owner", "admin");
  if (!g.ok) return g.response;
  const limited = await rateLimit(`health:${g.user.id}`, { limit: 20, windowMs: 60_000 });
  if (limited) return Response.json({ error: limited.message }, { status: 429 });
  const report = await runHealthChecks();
  return Response.json(report, { status: report.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
