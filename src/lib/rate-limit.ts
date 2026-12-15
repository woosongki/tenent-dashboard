// 레이트 리미터 (외부 유료 API 비용·남용 보호용)
//
// R5 (2026-12): 전역 제한 지원.
//   · UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN 이 있으면 Upstash Redis(REST)로 전역 카운트
//     — Vercel 서버리스 인스턴스가 여러 개여도 한 사용자 한도가 공유된다.
//   · 없거나 Redis 호출이 실패하면 인메모리(인스턴스별)로 폴백 — 같은 인스턴스 연속 폭주(burst)는 막는다.
//   SDK 없이 REST 파이프라인(fetch) 1회만 쓴다.
//
// 사용:
//   const limited = await rateLimit(`meetings-candidates:${userId}`, { limit: 30, windowMs: 60_000 });
//   if (limited) return Response.json({ error: limited.message }, { status: 429 });

interface Bucket {
  count: number;
  resetAt: number; // epoch ms
}

const buckets = new Map<string, Bucket>();
let lastSweep = 0;

export interface RateLimitOptions {
  /** 윈도 내 허용 횟수 */
  limit: number;
  /** 윈도 길이 (ms) */
  windowMs: number;
}

export interface RateLimitResult {
  /** 남은 호출 가능 횟수 */
  remaining: number;
  /** 윈도 리셋까지 남은 초 */
  retryAfter: number;
  /** 사용자 표시용 메시지 */
  message: string;
}

function limited(retryAfter: number): RateLimitResult {
  const s = Math.max(1, retryAfter);
  return { remaining: 0, retryAfter: s, message: `요청이 너무 잦습니다. ${s}초 후 다시 시도해주세요.` };
}

/** 인메모리(인스턴스별) — 폴백 겸 테스트용으로 export */
export function rateLimitLocal(key: string, opts: RateLimitOptions, now = Date.now()): RateLimitResult | null {
  // 만료된 버킷 주기적 정리 (1분에 한 번, 메모리 누수 방지)
  if (now - lastSweep > 60_000) {
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(k);
    }
    lastSweep = now;
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
    return null;
  }

  bucket.count += 1;
  if (bucket.count > opts.limit) return limited(Math.ceil((bucket.resetAt - now) / 1000));
  return null;
}

/** Upstash REST: INCR + (첫 호출이면) PEXPIRE + PTTL 을 파이프라인 1회로. 실패 시 null(→ 폴백). */
async function rateLimitRedis(key: string, opts: RateLimitOptions): Promise<RateLimitResult | null | "fallback"> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return "fallback";
  const k = `rl:${key}`;
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify([
        ["INCR", k],
        ["PEXPIRE", k, String(opts.windowMs), "NX"],
        ["PTTL", k],
      ]),
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return "fallback";
    const out = (await res.json()) as { result?: unknown; error?: string }[];
    const count = Number(out?.[0]?.result);
    const pttl = Number(out?.[2]?.result);
    if (!Number.isFinite(count)) return "fallback";
    if (count > opts.limit) return limited(Math.ceil((pttl > 0 ? pttl : opts.windowMs) / 1000));
    return null;
  } catch {
    return "fallback";
  }
}

/**
 * 호출 시 카운트를 1 증가시키고, 한도를 초과하면 RateLimitResult를 반환한다.
 * 한도 이내면 null을 반환한다 (= 통과).
 */
export async function rateLimit(key: string, opts: RateLimitOptions): Promise<RateLimitResult | null> {
  const r = await rateLimitRedis(key, opts);
  if (r !== "fallback") return r;
  return rateLimitLocal(key, opts);
}
