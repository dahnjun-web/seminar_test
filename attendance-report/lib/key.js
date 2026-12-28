// 열쇠 비교 — 둘 중 하나라도 비어 있으면 언제나 거절합니다.
import crypto from "node:crypto";
const h = (v) => crypto.createHash("sha256").update(v).digest();
export function sameKey(want, got) {
  const a = String(want || "").trim(), b = String(got || "").trim();
  return Boolean(a && b) && crypto.timingSafeEqual(h(a), h(b));
}

// ── GitHub Actions 가 보낸 요청인지 확인 (비밀값을 나눠 갖지 않는 방식) ──
//   GitHub 이 실행할 때마다 서명해 주는 5분짜리 증명서(OIDC)를 받아, GitHub 의 공개 열쇠로 서명을 확인하고
//   **우리 저장소의 main 에서 그 작업이 돌고 있는지**까지 봅니다. 하나라도 다르면 거절합니다.
const ISSUER = "https://token.actions.githubusercontent.com";
export async function fromGithubWorkflow(token, { audience, repository, workflow }) {
  try {
    const [head, body, sig] = String(token || "").split(".");
    const json = (v) => JSON.parse(Buffer.from(v, "base64url").toString("utf8"));
    const { alg, kid } = json(head);
    if (alg !== "RS256" || !kid || !sig) return false;
    const c = json(body), now = Date.now() / 1000;
    if (c.iss !== ISSUER || c.aud !== audience || !(c.exp > now) || c.nbf > now + 60) return false;
    if (c.repository !== repository || c.ref !== "refs/heads/main") return false;
    if (c.job_workflow_ref !== `${repository}/.github/workflows/${workflow}@refs/heads/main`) return false;
    const r = await fetch(`${ISSUER}/.well-known/jwks`);
    const jwk = r.ok && (await r.json()).keys.find((k) => k.kid === kid);
    if (!jwk) return false;
    return crypto.verify("RSA-SHA256", Buffer.from(`${head}.${body}`), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sig, "base64url"));
  } catch { return false; }
}
