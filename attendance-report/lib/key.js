// 열쇠 비교 — 둘 중 하나라도 비어 있으면 언제나 거절합니다.
import crypto from "node:crypto";
const h = (v) => crypto.createHash("sha256").update(v).digest();
export function sameKey(want, got) {
  const a = String(want || "").trim(), b = String(got || "").trim();
  return Boolean(a && b) && crypto.timingSafeEqual(h(a), h(b));
}
