// 레벨테스트 관리 API(api/leveltest.js) 단위 점검 — 레벨테스트 앱과 솔라피는 가짜로.
//   node scripts/verify/leveltest-unit.mjs
// 보는 것: 열쇠가 브라우저로 안 내려가나 · 문자 내용을 서버가 만드나 · 받는 번호가 신청서의 번호인가.
process.env.LT_BASE_URL = "https://lt.example/";   // 가짜 주소 (점검용)
process.env.LT_ADMIN_KEY = "test-key";             // 가짜 열쇠 (점검용)
process.env.SOLAPI_API_KEY = "k"; process.env.SOLAPI_API_SECRET = "s"; process.env.SOLAPI_SENDER = "01000000000";   // 가짜 번호 (점검용)
const { default: handler } = await import("../../api/leveltest.js");

let n = 0, bad = 0;
const ck = (t, ok, d) => { n++; if (!ok) { bad++; console.log("  FAIL " + t + " → " + JSON.stringify(d)); } else console.log("  ok  " + t); };

const apps = [
  { id: "a1", name: "김가짜", phone: "010-0000-0001", status: "issued", code: "ABCD2345", level: "L2", attempt: { state: "ready", total: 25, token: "" } },   // 가짜 번호 (점검용)
  { id: "a2", name: "이가짜", phone: "010-0000-0002", status: "done", code: "WXYZ6789", level: "L1", attempt: { state: "done", total: 20, token: "tok2", score: 15, band: "중" } },   // 가짜 번호 (점검용)
  { id: "a3", name: "박가짜", phone: "010-0000-0003", status: "new", code: "", attempt: null },   // 가짜 번호 (점검용)
];
let calls = [], solapi = { status: 200, body: { groupInfo: {} } };
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  calls.push({ url: String(url), headers: opts.headers, body });
  if (String(url).includes("solapi")) return { ok: solapi.status < 400, status: solapi.status, json: async () => solapi.body };
  if (opts.headers["x-admin-key"] !== "test-key") return { ok: false, status: 401, json: async () => ({ code: "admin_key" }) };
  if (body.action === "list") return { ok: true, status: 200, json: async () => ({ levels: [{ id: "L2", title: "중등", target: "중1~중3", total: 25 }], apps }) };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};
async function call(body, method = "POST") {
  calls = [];
  let status = 0, out = null;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(j) { out = j; return this; } };
  await handler({ method, body, headers: {} }, res);
  return { status, out };
}

let r = await call({ action: "list" });
ck("목록이 온다", r.status === 200 && r.out.apps.length === 3, r);
ck("주소 끝의 / 를 떼고 내려준다", r.out.base === "https://lt.example", r.out.base);
ck("문자 버튼을 켜라고 알려준다", r.out.sms === true, r.out.sms);
ck("열쇠는 응답에 없다", !JSON.stringify(r.out).includes("test-key"), r.out);
ck("레벨테스트 앱에 Origin·열쇠를 붙여 부른다", calls[0].url === "https://lt.example/api/lt" && calls[0].headers.Origin === "https://lt.example" && calls[0].headers["x-admin-key"] === "test-key", calls[0]);

r = await call({ action: "issue", id: "a3", level: "L2" });
ck("코드 발급을 그대로 넘긴다", r.status === 200 && calls[0].body.action === "issue" && calls[0].body.level === "L2", calls[0]);

r = await call({ action: "send-test", id: "a1", text: "아무 글", phone: "01099999999" });   // 가짜 번호 (점검용)
const m = (calls.find((c) => c.url.includes("solapi")) || {}).body?.messages?.[0] || {};
ck("응시 문자가 나간다", r.status === 200 && r.out.ok === true, r);
ck("받는 번호는 신청서의 번호 (브라우저가 준 번호 아님)", m.to === "01000000001", m);
ck("글은 서버가 만든다 (브라우저가 준 글 아님)", m.text && !m.text.includes("아무 글") && m.text.includes("https://lt.example/test.html?code=ABCD2345") && m.text.includes("25문항"), m);
ck("알림톡 옵션 없이 일반 문자로", !m.kakaoOptions && m.from === "01000000000", m);
ck("제목을 따로 넣는다 (본문 앞부분이 제목으로 잘려 나가지 않게)", m.subject === "헤럴드 벤티쳐 레벨테스트", m);
ck("응시 문자 글", m.text === "안녕하세요 헤럴드 벤 티쳐 입니다. 김가짜 학생 레벨 테스트 링크 보내드립니다!^^\nhttps://lt.example/test.html?code=ABCD2345\n25문항이고, 제한 시간이 있습니다. 조용한 곳에서 한 번에 풀게 해주세요!\n감사합니다!", m.text);

r = await call({ action: "send-test", id: "a3" });
ck("코드가 없으면 안 보낸다", r.status === 400 && r.out.code === "no_code" && !calls.some((c) => c.url.includes("solapi")), r);
r = await call({ action: "send-test", id: "a2" });
ck("응시를 마친 학생에게 응시 문자를 안 보낸다", r.status === 400 && !calls.some((c) => c.url.includes("solapi")), r);
r = await call({ action: "send-test", id: "없음" });
ck("없는 신청이면 404", r.status === 404, r);

r = await call({ action: "send-result", id: "a2" });
const m2 = (calls.find((c) => c.url.includes("solapi")) || {}).body?.messages?.[0] || {};
ck("결과 문자가 결과지 링크와 함께 나간다", r.status === 200 && m2.to === "01000000002" && m2.text.includes("https://lt.example/report.html?t=tok2"), m2);
r = await call({ action: "send-result", id: "a1" });
ck("응시 전이면 결과 문자를 안 보낸다", r.status === 400 && !calls.some((c) => c.url.includes("solapi")), r);

solapi = { status: 400, body: { errorCode: "E", errorMessage: "not enough balance" } };
r = await call({ action: "send-test", id: "a1" });
ck("솔라피가 거절하면 이유를 말해 준다", r.status === 502 && String(r.out.error).includes("잔액"), r);

r = await call({ action: "지어낸것" });
ck("모르는 동작은 404", r.status === 404, r);
r = await call({ action: "list" }, "GET");
ck("GET 은 안 받는다", r.status === 405, r);

console.log(bad ? `\n❌ ${bad}/${n} 실패` : `\n✅ ${n}가지 전부 통과`);
process.exit(bad ? 1 : 0);
