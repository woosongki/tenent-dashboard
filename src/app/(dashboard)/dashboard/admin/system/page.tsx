import { redirect } from "next/navigation";
import type { Metadata } from "next";
import TopBar from "@/components/layout/TopBar";
import PageHeader from "@/components/ui/PageHeader";
import AppFooter from "@/components/ui/AppFooter";
import { SPACE } from "@/lib/tokens";
import SectionCard from "@/components/ui/SectionCard";
import { getSessionContext } from "@/lib/auth/session";
import { loadRecentErrors, runHealthChecks, type CheckStatus } from "@/lib/health";
import { loadVacancy } from "@/lib/vacancy.server";
import VacancyDatasetUpload from "./_components/VacancyDatasetUpload";

export const metadata: Metadata = { title: "시스템·데이터셋 — lifestyle" };
export const dynamic = "force-dynamic";

// E1·E6·E7 관리자 화면: 상태 점검 / 최근 서버 오류 / 데이터셋 갱신

const TONE: Record<CheckStatus, string> = {
  ok: "bg-emerald-200",
  warn: "bg-yellow-300",
  fail: "bg-rose-300",
};
const LABEL: Record<CheckStatus, string> = { ok: "정상", warn: "주의", fail: "실패" };

export default async function AdminSystemPage() {
  const { user, role } = await getSessionContext();
  if (!user) redirect("/login");
  if (role !== "owner" && role !== "admin") redirect("/dashboard");

  const [health, errors, vacancy] = await Promise.all([runHealthChecks(), loadRecentErrors(30), loadVacancy()]);
  const groups = [...new Set(health.checks.map((c) => c.group))];
  const failCount = health.checks.filter((c) => c.status === "fail").length;
  const warnCount = health.checks.filter((c) => c.status === "warn").length;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar crumbs={[{ label: "관리" }, { label: "시스템·데이터셋" }]} />
      <main className={`flex-1 overflow-y-auto ${SPACE.pageX} ${SPACE.pageY}`}>
        <div className={`${SPACE.pageMaxW} ${SPACE.sectionGap} flex flex-col`}>
          <PageHeader
            eyebrow="SYSTEM"
            title="시스템·데이터셋"
            subtitle="배포 후 상태 점검(환경변수·테이블·데이터 신선도), 최근 서버 오류, 정적 데이터셋 갱신을 한 곳에서."
            meta={`점검 ${new Date(health.at).toLocaleString("ko-KR")} · 실패 ${failCount} · 주의 ${warnCount}`}
          />

          <SectionCard
            eyebrow="HEALTH"
            title="상태 점검"
            size="compact"
            action={<span className={`border-[2px] border-[#0a0a0a] px-2 py-0.5 text-[11px] font-extrabold ${health.ok ? "bg-emerald-200" : "bg-rose-300"}`}>{health.ok ? "필수 항목 정상" : `실패 ${failCount}건`}</span>}
          >
            <div className="grid gap-4 lg:grid-cols-2">
              {groups.map((g) => (
                <div key={g}>
                  <p className="mb-1 text-[11px] font-extrabold text-[#0a0a0a]/60">{g}</p>
                  <ul className="divide-y divide-[#0a0a0a]/10 border-[2px] border-[#0a0a0a]">
                    {health.checks.filter((c) => c.group === g).map((c) => (
                      <li key={c.name} className="flex items-center gap-2 px-2 py-1 text-[11.5px]">
                        <span className={`w-10 shrink-0 border-[1.5px] border-[#0a0a0a] text-center text-[10px] font-extrabold ${TONE[c.status]}`}>{LABEL[c.status]}</span>
                        <span className="font-mono">{c.name}</span>
                        <span className="ml-auto text-right font-mono text-[10.5px] tabular-nums text-[#0a0a0a]/65">{c.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10.5px] font-bold text-[#0a0a0a]/55">같은 결과를 JSON 으로: /api/health (관리자 로그인 상태에서)</p>
          </SectionCard>

          <SectionCard eyebrow="ERRORS" title="최근 서버 오류 (30일 보관)" size="compact" action={<span className="font-mono text-[10.5px] tabular-nums">{errors.rows.length}건</span>}>
            {errors.error && <p className="mb-2 border-[2px] border-amber-500 bg-amber-50 px-2 py-1 text-[11.5px] font-bold text-amber-900">⚠ {errors.error}</p>}
            {errors.rows.length === 0 ? (
              <p className="text-[11.5px] font-bold text-[#0a0a0a]/55">기록된 오류가 없습니다.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="bg-[#0a0a0a] text-white">
                    <tr>
                      <th className="px-2 py-1 text-left">일시</th>
                      <th className="px-2 py-1 text-left">종류</th>
                      <th className="px-2 py-1 text-left">경로</th>
                      <th className="px-2 py-1 text-left">메시지</th>
                    </tr>
                  </thead>
                  <tbody>
                    {errors.rows.map((r) => (
                      <tr key={r.id} className="border-t border-[#0a0a0a]/15 align-top">
                        <td className="whitespace-nowrap px-2 py-1 font-mono tabular-nums">{new Date(r.at).toLocaleString("ko-KR")}</td>
                        <td className="px-2 py-1">{r.kind ?? "—"}</td>
                        <td className="px-2 py-1 font-mono">{r.method} {r.path}</td>
                        <td className="px-2 py-1 break-all">{r.message}{r.digest ? <span className="ml-1 text-[#0a0a0a]/45">#{r.digest}</span> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <SectionCard eyebrow="DATASETS" title="데이터셋 갱신" size="compact">
            <p className="mb-3 text-[11.5px] font-bold text-[#0a0a0a]/65">
              원본 파일을 올리면 바로 반영됩니다(재배포 불필요). 업로드본이 없으면 저장소에 들어 있는 기본값을 씁니다.
            </p>
            <VacancyDatasetUpload current={vacancy.meta} />
          </SectionCard>

          <AppFooter />
        </div>
      </main>
    </div>
  );
}
