// 레벨테스트 관리 API — 따로 떠 있는 레벨테스트 앱을 **학원앱 안에서** 다루게 이어 준다.
//
// 왜 이렇게: 레벨테스트 앱(신청 폼·응시 화면·결과지)은 학부모·학생이 여는 별도 주소입니다.
//   선생님 화면만 여기로 옮겨서, 관리 열쇠를 사람이 외우거나 옮겨 적지 않게 했습니다.
//   열쇠는 Vercel 환경변수에만 있고 브라우저로는 절대 내려가지 않습니다.
//
// 환경변수 (둘 다 있어야 켜집니다 · 없으면 화면이 "아직 연결되지 않았습니다" 라고만 합니다):
//   LT_BASE_URL   레벨테스트 앱 주소 (예: https://내레벨테스트.vercel.app)
//   LT_ADMIN_KEY  그 앱의 선생님 화면 열쇠
//
// POST {action:"list"}                       → 신청·응시 현황
// POST {action:"add", name, grade, phone, …} → 전화·방문 신청을 직접 추가
// POST {action:"issue", id, level}           → 응시 코드 발급
// POST {action:"status", id, status}         → 상태 바꾸기
// POST {action:"remove", id}                 → 신청·응시·결과 지우기
// POST {action:"send-test", id}              → 응시 링크를 학부모에게 **문자로 바로**
// POST {action:"send-result", id}            → 결과지 링크를 학부모에게 문자로
//
// ★ 문자 내용은 **서버가 만듭니다.** 브라우저가 보낸 글을 그대로 내보내면
//   이 주소가 아무 글이나 뿌리는 문자 발송기가 됩니다.

import { sendSms, smsConfigured } from "../lib/solapi.js";

const BASE = String(process.env.LT_BASE_URL || "").trim().replace(/\/+$/, "");
const KEY = String(process.env.LT_ADMIN_KEY || "").trim();
const PASS = ["list", "add", "issue", "status", "remove"];

async function lt(action, body) {
  const r = await fetch(BASE + "/api/lt", {
    method: "POST",
    // 레벨테스트 앱은 자기 주소에서 온 요청만 받습니다 — 서버끼리는 Origin 을 맞춰 줍니다.
    headers: { "Content-Type": "application/json", Origin: BASE, "x-admin-key": KEY },
    body: JSON.stringify({ ...body, action }),
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

// 학부모에게 나가는 글. 고치려면 여기 두 곳만.
// 긴 문자의 제목 (20자 안쪽)
export const SMS_SUBJECT = "헤럴드 벤티쳐 레벨테스트";
export function testText(name, total, url) {
  return `안녕하세요 헤럴드 벤 티쳐 입니다. ${name} 학생 레벨 테스트 링크 보내드립니다!^^\n${url}\n${total}문항이고, 제한 시간이 있습니다. 조용한 곳에서 한 번에 풀게 해주세요!\n감사합니다!`;
}
export function resultText(name, url) {
  return `${name} 레벨테스트 결과지입니다 ^^\n${url}\n자세한 내용은 상담 때 말씀드릴게요.`;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST 로 불러 주세요." });
  if (!BASE || !KEY) {
    return res.status(503).json({ code: "not_configured", error: "레벨테스트가 아직 연결되지 않았습니다. Vercel 환경변수 LT_BASE_URL · LT_ADMIN_KEY 를 넣고 Redeploy 해주세요." });
  }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const action = String(body.action || "");
  try {
    if (PASS.includes(action)) {
      const out = await lt(action, body);
      if (action === "list" && out.status === 200) {
        out.data.base = BASE;            // 화면이 응시·결과 링크를 만들 때 씁니다 (공개 주소)
        out.data.sms = smsConfigured();  // 문자 버튼을 켤지
      }
      return res.status(out.status).json(out.data);
    }
    if (action === "send-test" || action === "send-result") {
      const out = await lt("list", {});
      if (out.status !== 200) return res.status(out.status).json(out.data);
      const a = (out.data.apps || []).find((x) => x.id === body.id);
      if (!a) return res.status(404).json({ code: "not_found" });
      const t = a.attempt;
      let text;
      if (action === "send-test") {
        if (!a.code || !t) return res.status(400).json({ code: "no_code", error: "먼저 응시 코드를 발급해 주세요." });
        if (t.state === "done") return res.status(400).json({ code: "already_done", error: "이미 응시를 마친 학생입니다." });
        text = testText(a.name, t.total, `${BASE}/test.html?code=${a.code}`);
      } else {
        if (!t || t.state !== "done" || !t.token) return res.status(400).json({ code: "not_done", error: "아직 응시가 끝나지 않았습니다." });
        text = resultText(a.name, `${BASE}/report.html?t=${t.token}`);
      }
      const sent = await sendSms(a.phone, text, SMS_SUBJECT);
      if (sent.success) return res.status(200).json({ ok: true });
      return res.status(502).json({ code: "sms_failed", error: sent.reason || "문자를 보내지 못했습니다." });
    }
    return res.status(404).json({ code: "unknown_action" });
  } catch (e) {
    console.error("leveltest", action, e);
    return res.status(502).json({ code: "lt_unreachable", error: "레벨테스트 앱에 닿지 못했습니다. 잠시 뒤 다시 눌러 주세요." });
  }
}
