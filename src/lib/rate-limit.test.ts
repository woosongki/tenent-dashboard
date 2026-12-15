// R5: 레이트리밋 — 인메모리 폴백 동작 + Upstash 미설정 시 폴백
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rateLimit, rateLimitLocal } from "./rate-limit";

describe("rateLimitLocal", () => {
  it("윈도 안에서 limit 까지 통과, 초과하면 retryAfter 와 함께 막는다", () => {
    const k = `t-${Math.random()}`;
    const t0 = 1_000_000;
    expect(rateLimitLocal(k, { limit: 2, windowMs: 10_000 }, t0)).toBeNull();
    expect(rateLimitLocal(k, { limit: 2, windowMs: 10_000 }, t0 + 1)).toBeNull();
    const r = rateLimitLocal(k, { limit: 2, windowMs: 10_000 }, t0 + 2_000);
    expect(r?.remaining).toBe(0);
    expect(r?.retryAfter).toBe(8);
  });

  it("윈도가 지나면 다시 통과", () => {
    const k = `t-${Math.random()}`;
    const t0 = 2_000_000;
    rateLimitLocal(k, { limit: 1, windowMs: 1_000 }, t0);
    expect(rateLimitLocal(k, { limit: 1, windowMs: 1_000 }, t0 + 10)).not.toBeNull();
    expect(rateLimitLocal(k, { limit: 1, windowMs: 1_000 }, t0 + 1_001)).toBeNull();
  });
});

describe("rateLimit (전역/폴백)", () => {
  const env = { ...process.env };
  beforeEach(() => { delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN; });
  afterEach(() => { process.env = { ...env }; vi.restoreAllMocks(); });

  it("Upstash 미설정이면 인메모리로 동작", async () => {
    const k = `f-${Math.random()}`;
    expect(await rateLimit(k, { limit: 1, windowMs: 60_000 })).toBeNull();
    expect(await rateLimit(k, { limit: 1, windowMs: 60_000 })).not.toBeNull();
  });

  it("Upstash 응답의 카운트로 판정 (한도 초과 시 PTTL 기반 retryAfter)", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "x";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify([{ result: 5 }, { result: 0 }, { result: 30_000 }]), { status: 200 }),
    );
    const r = await rateLimit("u1", { limit: 4, windowMs: 60_000 });
    expect(r?.retryAfter).toBe(30);
  });

  it("Upstash 호출이 실패하면 인메모리로 폴백 (요청을 막지 않음)", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "x";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network"));
    expect(await rateLimit(`g-${Math.random()}`, { limit: 1, windowMs: 60_000 })).toBeNull();
  });
});
