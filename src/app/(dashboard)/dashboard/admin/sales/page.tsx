import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import TopBar from "@/components/layout/TopBar";
import PageHeader from "@/components/ui/PageHeader";
import AppFooter from "@/components/ui/AppFooter";
import { SPACE } from "@/lib/tokens";
import { createServiceClient } from "@/lib/supabase/service";
import SalesIngestClient from "./_components/SalesIngestClient";
import IngestHistoryPanel, { type IngestLogRow } from "./_components/IngestHistoryPanel";

/** E2: 업로드 이력 (sales_ingest_log) — 관리자 확인 후 service_role 로 읽는다. */
async function loadIngestLog(): Promise<{ logs: IngestLogRow[]; error: string | null }> {
  try {
    const sb = createServiceClient();
    const { data, error } = await sb
      .from("sales_ingest_log")
      .select("id, table_name, row_count, action, actor, created_at")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) return { logs: [], error: `업로드 이력을 불러오지 못했습니다: ${error.message}` };
    const ids = [...new Set((data ?? []).map((r) => r.actor).filter(Boolean))] as string[];
    const names = new Map<string, string>();
    if (ids.length) {
      const { data: ps } = await sb.from("profiles").select("id, full_name, email").in("id", ids);
      for (const p of ps ?? []) names.set(p.id as string, (p.full_name as string | null) || String(p.email ?? "").split("@")[0]);
    }
    return {
      logs: (data ?? []).map((r) => ({
        id: Number(r.id), table: String(r.table_name), rows: Number(r.row_count) || 0,
        action: String(r.action), at: String(r.created_at),
        actor: r.actor ? names.get(r.actor as string) ?? null : null,
      })),
      error: null,
    };
  } catch (e) {
    return { logs: [], error: `업로드 이력을 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export const metadata: Metadata = { title: "매출 데이터 갱신 — lifestyle" };

export default async function AdminSalesPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // 관리자(owner/admin)만 — admin/users 와 동일한 게이트
  const { data: me } = await supabase
    .from("organization_members")
    .select("role")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (!me || (me.role !== "owner" && me.role !== "admin")) {
    redirect("/dashboard");
  }

  const ingest = await loadIngestLog();

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar crumbs={[{ label: "관리" }, { label: "매출 데이터 갱신" }]} />
      <main className={`flex-1 overflow-y-auto ${SPACE.pageX} ${SPACE.pageY}`}>
        <div className={`${SPACE.pageMaxW} ${SPACE.sectionGap} flex flex-col`}>
          <PageHeader
            eyebrow="SALES DATA REFRESH"
            title="매출 데이터 갱신"
            subtitle="ERP 익스포트 4개(5·6·8·9번)를 올려 매출분석 데이터를 통째로 교체합니다. 로컬 스크립트 없이 브라우저에서 바로 반영."
          />
          <SalesIngestClient />
          <IngestHistoryPanel logs={ingest.logs} error={ingest.error} />
          <AppFooter />
        </div>
      </main>
    </div>
  );
}
