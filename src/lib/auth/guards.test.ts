// E3: API 가드 — 미로그인 401 / 미승인 403 / 역할 부족 403 / owner·admin 은 승인 무관 통과
import { describe, it, expect, vi, beforeEach } from "vitest";

const ctx = vi.hoisted(() => ({ value: { user: null as unknown, isApproved: false, role: null as string | null, hiddenMenus: [] as string[] } }));
vi.mock("./session", () => ({ getSessionContext: async () => ctx.value }));

import { requireApproved, requireRole, requireUser } from "./guards";

const user = { id: "u1" };
const set = (v: Partial<typeof ctx.value>) => { ctx.value = { user: null, isApproved: false, role: null, hiddenMenus: [], ...v }; };

describe("guards", () => {
  beforeEach(() => set({}));

  it("requireUser: 미로그인 401", async () => {
    const g = await requireUser();
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.response.status).toBe(401);
  });

  it("requireApproved: 로그인했지만 미승인이면 403", async () => {
    set({ user, isApproved: false, role: "member" });
    const g = await requireApproved();
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.response.status).toBe(403);
  });

  it("requireApproved: 승인 사용자 통과", async () => {
    set({ user, isApproved: true, role: "member" });
    expect((await requireApproved()).ok).toBe(true);
  });

  it("requireRole: member 는 admin 전용 라우트에서 403", async () => {
    set({ user, isApproved: true, role: "member" });
    const g = await requireRole("owner", "admin");
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.response.status).toBe(403);
  });

  it("requireRole: admin 은 승인 플래그가 없어도 통과", async () => {
    set({ user, isApproved: false, role: "admin" });
    expect((await requireRole("owner", "admin")).ok).toBe(true);
  });
});
