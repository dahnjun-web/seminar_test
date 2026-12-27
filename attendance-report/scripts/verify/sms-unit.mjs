// 문자 보내기(api/sms.js · lib/sms.js · sms-rules.js) 단위 점검 — DB 와 솔라피는 가짜로. 진짜 문자는 나가지 않습니다.
//   node scripts/verify/sms-unit.mjs
// 보는 것: 열쇠 없이는 안 되나 · 받는 번호가 명단의 번호인가 · 학생 정보가 사람마다 들어가나 · 두 번 눌러도 한 번만 나가나
//          · 시험 번호 말고는 막히나 · 하루 한도 · 결과 맞추기 · 예약은 켜야만 되나
process.env.SUPABASE_URL = "https://fake"; process.env.SUPABASE_SERVICE_KEY = "fake";
process.env.SOLAPI_API_KEY = "k"; process.env.SOLAPI_API_SECRET = "s"; process.env.SOLAPI_SENDER = "01000000000";   // 가짜 번호 (점검용)
process.env.SMS_KEY = "test-key";   // 가짜 열쇠 (점검용)
process.env.SMS_DAILY_LIMIT = "6";
process.env.TPL_DAILY = "TPL_fake_daily";   // 가짜 틀 ID (점검용)

// ── 가짜 DB (PostgREST 흉내: eq · gte · lte · in · order · limit) ──
const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const T = {
  students: [
    { id: "s1", name: "김가짜", student_code: "ben01", phone: "010-0000-0001", student_phone: "010-0000-0011", grade: "중1", school: "샘플중", teacher: "가선생", status: "재원" },   // 가짜 번호 (점검용)
    { id: "s2", name: "김가짜동생", student_code: "ben02", phone: "010-0000-0001", grade: "초6", school: "샘플초", teacher: "가선생", status: "재원" },   // 가짜 번호 (점검용, 형제)
    { id: "s3", name: "이가짜", student_code: "ben03", phone: "", grade: "고1", school: "", teacher: "나선생", status: "재원" },
    { id: "s4", name: "박가짜", student_code: "ben04", phone: "010-0000-0004", grade: "고1", school: "샘플고", teacher: "나선생", status: "재원" },   // 가짜 번호 (점검용)
    { id: "s9", name: "퇴원생", student_code: "ben09", phone: "010-0000-0009", grade: "고1", school: "샘플고", teacher: "나선생", status: "퇴원" },   // 가짜 번호 (점검용)
  ],
  daily_records: [{ id: "d1", student_id: "s1", date: today, lateness: "지각", attitude: "상", homework: "중", voca_score: "18/20" }],
  sms_templates: [], sms_messages: [], sms_message_recipients: [],
};
let kakaoList = [];
let seq = 0, solapiCalls = [], solapi = { mode: "ok", failTo: "" }, listed = {};
const ops = { eq: (a, b) => a === b, gte: (a, b) => new Date(a) >= new Date(b), lte: (a, b) => new Date(a) <= new Date(b), in: (a, b) => b.slice(1, -1).split(",").includes(a) };
const reply = (status, data) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  if (u.hostname === "api.solapi.com") {
    const body = opts.body ? JSON.parse(opts.body) : null;
    solapiCalls.push({ path: u.pathname, method: opts.method, body, query: u.search });
    if (u.pathname === "/messages/v4/send-many") {
      if (solapi.mode === "down") throw new Error("network down");
      if (solapi.mode === "reject") return reply(400, { errorCode: "SenderNotFound", errorMessage: "발신번호 미등록" });
      const failed = body.messages.filter((m) => m.to === solapi.failTo).map((m) => ({ to: m.to, reason: "phone invalid" }));
      return reply(200, { groupInfo: { groupId: "G" + ++seq }, failedMessageList: failed });
    }
    if (u.pathname === "/messages/v4/list") return reply(200, { messageList: listed[u.searchParams.get("groupId")] || {} });
    if (u.pathname.endsWith("/schedule")) return solapi.mode === "nocancel" ? reply(400, { errorCode: "TooLate", errorMessage: "already sent" }) : reply(200, {});
    if (u.pathname === "/kakao/v2/templates") return reply(200, { templateList: kakaoList });
    if (u.pathname === "/storage/v1/files") return reply(200, { fileId: "ST01FZ_fake" });
    return reply(404, {});
  }
  const table = u.pathname.replace("/rest/v1/", ""), rows = T[table];
  if (!rows) return reply(404, { code: "PGRST205", message: `Could not find the table '${table}'` });
  const filters = [], q = { order: null, limit: null };
  for (const [k, v] of u.searchParams) {
    if (k === "order") q.order = v; else if (k === "limit") q.limit = Number(v);
    else if (k !== "select") { const m = /^(eq|gte|lte|in)\.(.*)$/.exec(v); if (m) filters.push([k, m[1], m[2]]); }
  }
  const match = (r) => filters.every(([c, op, v]) => ops[op](String(r[c] ?? ""), v));
  const method = opts.method || "GET", body = opts.body ? JSON.parse(opts.body) : null;
  if (method === "GET") {
    let r = rows.filter(match);
    if (q.order) for (const part of q.order.split(",").reverse()) { const [col, dir] = part.split("."); r = [...r].sort((a, b) => String(a[col] ?? "").localeCompare(String(b[col] ?? "")) * (dir === "desc" ? -1 : 1)); }
    return reply(200, q.limit ? r.slice(0, q.limit) : r);
  }
  if (method === "POST") {
    const out = [];
    for (const x of body) {
      if (table === "sms_messages" && rows.some((r) => r.request_key === x.request_key)) return reply(409, { code: "23505", message: "duplicate key value violates unique constraint" });
      const row = { id: "g" + ++seq, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), starred: false, ...x }; rows.push(row); out.push(row);
    }
    return reply(200, out);
  }
  if (method === "PATCH") { const hit = rows.filter(match); hit.forEach((r) => Object.assign(r, body)); return reply(200, hit); }
  if (method === "DELETE") { for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i])) rows.splice(i, 1); return reply(200, true); }
  throw new Error("unhandled " + method);
};

const { default: handler, reconcile } = await import("../../api/sms.js");
const R = await import("../../lib/sms.js");

let n = 0, bad = 0;
const ck = (t, ok, d) => { n++; if (!ok) { bad++; console.log("  FAIL " + t + " → " + JSON.stringify(d)); } else console.log("  ok  " + t); };
async function call(body, key = "test-key", method = "POST") {
  solapiCalls = [];
  let status = 0, out = null;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(j) { out = j; return this; } };
  await handler({ method, body, headers: key ? { "x-sms-key": key } : {} }, res);
  return { status, out };
}
const sent = () => solapiCalls.filter((c) => c.path === "/messages/v4/send-many");
let k = 0; const rk = () => "req-key-" + String(++k).padStart(4, "0");

console.log("규칙");
ck("한글 2 · 영문 1 byte", R.byteLen("가a\n") === 4, R.byteLen("가a\n"));
ck("90byte 까지 단문, 넘으면 장문", R.kindOf("가".repeat(45)) === "SMS" && R.kindOf("가".repeat(45) + "a") === "LMS");
ck("사진이 있으면 MMS", R.kindOf("a", true) === "MMS");
ck("학생 정보가 들어간다", R.render("[[이름]]([[학년]])", { name: "김가짜", grade: "중1" }).text === "김가짜(중1)");
ck("비어 있는 정보와 모르는 이름을 알려준다", (() => { const r = R.render("[[학교]] [[별명]]", { name: "x" }); return r.empty[0] === "학교" && r.unknown[0] === "별명" && r.text === " [[별명]]"; })());
ck("휴대전화만 받는다", R.normPhone("010-0000-0005") === "01000000005" && R.normPhone("055-123-4567") === "" && R.normPhone("0101234") === "");
ck("여러 번호를 나눈다", (() => { const r = R.splitPhones("010-0000-0001, 01000000002\n010-0000-0001 abc"); return r.ok.length === 2 && r.bad[0] === "abc"; })());
ck("이모지를 찾아낸다", R.badChars("안녕😀").length === 1 && R.badChars("안녕 ▶ ★").length === 0);
ck("❤️ ⭐ ✅ 처럼 작은 그림 이모티콘도 찾아낸다", R.badChars("❤️").length === 1 && R.badChars("⭐✅⏰").length === 3);
ck("문자용 이모티콘은 전부 문자로 보낼 수 있다", R.badChars(R.SMS_SYMBOLS.join(" ")).length === 0, R.badChars(R.SMS_SYMBOLS.join(" ")));
ck("밤 9시~아침 8시(한국)", R.isNight("2026-01-01T12:00:00Z") === true && R.isNight("2026-01-01T03:00:00Z") === false);
ck("상태 코드", R.statusOf("4000") === "sent" && R.statusOf("3000") === "pending" && R.statusOf("3010") === "failed");

console.log("열쇠");
let r = await call({ action: "status" }, "");
ck("열쇠가 없으면 401", r.status === 401 && r.out.code === "key", r);
r = await call({ action: "send", requestKey: rk(), body: "x", phones: ["01000000004"] }, "wrong");
ck("열쇠가 틀리면 보내지 않는다", r.status === 401 && sent().length === 0, r);
r = await call({ action: "status" }, "test-key", "GET");
ck("GET 은 받지 않는다", r.status === 405, r);
r = await call({ action: "status" });
ck("상태: 발신번호·한도·예약 꺼짐", r.status === 200 && r.out.sender === "010-0000-0000" && r.out.limit === 6 && r.out.reserve === false && r.out.today === 0, r);
ck("열쇠는 응답에 없다", !JSON.stringify(r.out).includes("test-key"), r.out);

console.log("명단");
r = await call({ action: "students" });
ck("재원생만, 명단 순서로", r.out.students.length === 4 && r.out.students[0].name === "김가짜", r.out);
ck("번호는 숫자만, 없으면 빈 글자", r.out.students[0].phone === "01000000001" && r.out.students[2].phone === "", r.out.students);
r = await call({ action: "students", status: "퇴원" });
ck("퇴원생 보기", r.out.students.length === 1 && r.out.students[0].name === "퇴원생", r.out);
r = await call({ action: "students" });
ck("명단에 학생 본인 번호도 나온다 (없으면 빈 글자)", r.out.students[0].studentPhone === "01000000011" && r.out.students[1].studentPhone === "", r.out.students);   // 가짜 번호 (점검용)
r = await call({ action: "preview", body: "[[이름]] 안녕", studentIds: ["s1"], selfIds: ["s1", "s3"] });
ck("학부모와 학생 본인에게 따로 한 건씩 (학생 번호 없는 학생은 뺀다)", r.out.items.length === 2 && r.out.items[1].phone === "01000000011" && r.out.items[1].label === "김가짜 · 학생" && r.out.items[1].text === "김가짜 안녕", r.out);
r = await call({ action: "preview", body: "안녕", selfIds: ["s1"] });
ck("학생 본인에게만 보낼 수도 있다", r.out.items.length === 1 && r.out.items[0].phone === "01000000011", r.out);   // 가짜 번호 (점검용)

console.log("저장한 글");
r = await call({ action: "template-save", title: "성적표", body: "[[이름]] 학생 성적표를 보냈습니다." });
const tid = r.out.template && r.out.template.id;
ck("저장", r.status === 200 && !!tid, r);
r = await call({ action: "template-save", title: "", body: "x" });
ck("제목 없이는 저장하지 않는다", r.status === 400, r);
r = await call({ action: "template-save", id: tid, title: "성적표 안내", body: "고친 글" });
ck("고치기", r.status === 200 && T.sms_templates.length === 1 && T.sms_templates[0].title === "성적표 안내", T.sms_templates);
r = await call({ action: "template-star", id: tid, starred: true });
r = await call({ action: "templates" });
ck("목록과 즐겨찾기", r.out.templates.length === 1 && r.out.templates[0].starred === true, r.out);
r = await call({ action: "template-delete", id: tid });
ck("지우기", T.sms_templates.length === 0, T.sms_templates);

console.log("미리 보기");
const body1 = "[[이름]] 학생 출결: [[출결]], 단어: [[단어점수]]";
r = await call({ action: "preview", body: body1, studentIds: ["s1", "s2", "s3", "s4"], phones: ["010-0000-0007", "bad"], dedupe: true });   // 가짜 번호 (점검용)
ck("형제는 한 번만, 번호 없는 학생은 빠진다", r.out.items.length === 3 && r.out.dropped === 1, r.out);
ck("오늘 수업 정보가 그 학생 것으로 들어간다", r.out.items[0].text === "김가짜 학생 출결: 지각, 단어: 18/20", r.out.items[0]);
ck("오늘 기록이 없으면 빈칸이고 알려준다", r.out.items[1].text === "박가짜 학생 출결: , 단어: " && r.out.items[1].warn.length === 1, r.out.items[1]);
ck("직접 넣은 번호는 이름이 비고 알려준다", r.out.items[2].label === "직접 넣음" && r.out.items[2].warn[0].includes("이름"), r.out.items[2]);
ck("미리 보기는 문자를 보내지 않는다", sent().length === 0 && T.sms_messages.length === 0);
r = await call({ action: "preview", body: body1, studentIds: ["s1", "s2"], dedupe: false });
ck("한 번만을 끄면 둘 다", r.out.items.length === 2 && r.out.counts.total === 2, r.out);

console.log("보내기");
const key1 = rk();
r = await call({ action: "send", requestKey: key1, body: "[[이름]] 학생 안내", studentIds: ["s1", "s4"], phones: [], mode: "direct", sentBy: "시험선생" });
ck("2명에게 보낸다", r.status === 200 && r.out.total === 2 && r.out.status === "done", r);
ck("솔라피에 한 번, 사람마다 다른 글로", sent().length === 1 && sent()[0].body.messages[0].text === "김가짜 학생 안내" && sent()[0].body.messages[1].text === "박가짜 학생 안내", sent());
ck("받는 번호는 명단의 번호, 보내는 번호는 학원 번호", sent()[0].body.messages[0].to === "01000000001" && sent()[0].body.messages[0].from === "01000000000", sent()[0].body);
ck("표에 적힌다 (보낸 사람·묶음 번호·기다리는 중)", T.sms_messages.length === 1 && T.sms_messages[0].sent_by === "시험선생" && /^G/.test(T.sms_messages[0].group_id) && T.sms_message_recipients.every((x) => x.status === "pending"), T.sms_messages);
r = await call({ action: "send", requestKey: key1, body: "[[이름]] 학생 안내", studentIds: ["s1", "s4"], mode: "direct" });
ck("같은 보내기를 두 번 누르면 한 번만", r.status === 409 && r.out.code === "duplicate" && sent().length === 0 && T.sms_messages.length === 1, r);
r = await call({ action: "send", requestKey: rk(), body: "x", studentIds: ["s1"], phones: ["010-9999-9999"], mode: "direct" });   // 가짜 번호 (점검용)
ck("브라우저가 학생 번호를 바꿔 보낼 수 없다 (학생은 id 로만)", sent()[0].body.messages[0].to === "01000000001", sent()[0] && sent()[0].body);
r = await call({ action: "send", requestKey: rk(), body: "", studentIds: ["s1"], mode: "direct" });
ck("글이 없으면 보내지 않는다", r.status === 400 && r.out.code === "no_body" && sent().length === 0, r);
r = await call({ action: "send", requestKey: rk(), body: "x", studentIds: ["s3"], mode: "direct" });
ck("받는 사람이 없으면 보내지 않는다", r.status === 400 && r.out.code === "no_recipients", r);
r = await call({ action: "send", requestKey: rk(), body: "안녕😀", studentIds: ["s1"], mode: "direct" });
ck("이모지가 있으면 보내지 않는다", r.status === 400 && r.out.code === "bad_char" && sent().length === 0, r);
r = await call({ action: "send", body: "x", studentIds: ["s1"], mode: "direct" });
ck("requestKey 없이는 보내지 않는다", r.status === 400 && sent().length === 0, r);
r = await call({ action: "send", requestKey: rk(), body: "x", studentIds: ["s1"], mode: "reserve", at: new Date(Date.now() + 3600e3).toISOString() });
ck("예약은 켜기 전에는 받지 않는다", r.status === 400 && r.out.code === "reserve_off" && sent().length === 0, r);
r = await call({ action: "send", requestKey: rk(), body: "x", studentIds: ["s1"], isAd: true, mode: "direct" });
ck("수신거부 번호 없이는 광고를 보내지 않는다", r.status === 400 && r.out.code === "no_optout" && sent().length === 0, r);

console.log("하루 한도 · 시험 번호");
r = await call({ action: "status" });
ck("오늘 보낸 건수", r.out.today === 4, r.out);
r = await call({ action: "send", requestKey: rk(), body: "x", studentIds: ["s1", "s4"], phones: ["010-0000-0007"], mode: "direct" });   // 가짜 번호 (점검용)
ck("한도를 넘으면 통째로 보내지 않는다", r.status === 400 && r.out.code === "daily_limit" && sent().length === 0, r);
process.env.SMS_DAILY_LIMIT = "100";
process.env.SMS_TEST_ONLY = "010-0000-0004";   // 가짜 번호 (점검용)
r = await call({ action: "send", requestKey: rk(), body: "x", studentIds: ["s1", "s4"], mode: "direct" });
ck("시험 중: 다른 번호가 섞이면 통째로 거절", r.status === 400 && r.out.code === "test_only" && sent().length === 0, r);
r = await call({ action: "send", requestKey: rk(), body: "x", studentIds: ["s4"], mode: "direct" });
ck("시험 중: 정해 둔 번호로는 나간다", r.status === 200 && sent().length === 1 && sent()[0].body.messages.length === 1, r);
delete process.env.SMS_TEST_ONLY;

console.log("솔라피가 이상할 때");
solapi.failTo = "01000000001";
r = await call({ action: "send", requestKey: rk(), body: "y", studentIds: ["s1", "s4"], mode: "direct" });
ck("한 건만 거절되면 그 줄만 실패", r.status === 200 && r.out.failed === 1 && T.sms_message_recipients.filter((x) => x.rendered_body === "y" && x.status === "failed").length === 1, r);
solapi.failTo = ""; solapi.mode = "reject";
r = await call({ action: "send", requestKey: rk(), body: "z", studentIds: ["s4"], mode: "direct" });
ck("통째로 거절되면 실패로 적고 까닭을 알려준다", r.status === 502 && /발신번호/.test(r.out.error) && T.sms_message_recipients.find((x) => x.rendered_body === "z").status === "failed", r);
solapi.mode = "down";
const keyDown = rk();
r = await call({ action: "send", requestKey: keyDown, body: "w", studentIds: ["s4"], mode: "direct" });
ck("답을 못 받으면 '기다리는 중'으로 두고 다시 보내지 말라고 한다", r.status === 200 && /다시 보내지/.test(r.out.note) && T.sms_message_recipients.find((x) => x.rendered_body === "w").status === "pending", r);
solapi.mode = "ok";
r = await call({ action: "send", requestKey: keyDown, body: "w", studentIds: ["s4"], mode: "direct" });
ck("그 뒤 같은 것을 다시 눌러도 나가지 않는다", r.status === 409 && sent().length === 0, r);

console.log("보낸 내역 · 결과 맞추기");
r = await call({ action: "sent", from: today, to: today });
ck("오늘 보낸 내역이 보인다", r.status === 200 && r.out.rows.length === T.sms_message_recipients.length && r.out.rows[0].by !== undefined, r.out.rows.length);
ck("보내는 번호와 학생ID 도 같이 온다", r.out.rows.every((x) => x.sender === "01000000000") && r.out.rows.some((x) => x.code === "ben04") && r.out.rows.every((x) => x.image === false), r.out.rows[0]);
r = await call({ action: "sent", from: today, to: today, q: "박가짜" });
ck("이름으로 찾기", r.out.rows.length > 0 && r.out.rows.every((x) => x.label.includes("박가짜")), r.out.rows);
r = await call({ action: "sent", from: "2020-01-01", to: "2020-01-02" });
ck("다른 기간은 비어 있다", r.out.rows.length === 0, r.out);
const first = T.sms_messages[0];
listed[first.group_id] = { M1: { messageId: "M1", to: "01000000001", statusCode: "4000", reason: "정상 처리", type: "SMS", dateReceived: "2026-01-01T00:00:00Z" }, M2: { messageId: "M2", to: "01000000004", statusCode: "3010", reason: "잘못된 번호", type: "SMS" } };
r = await call({ action: "refresh" });
const mine = T.sms_message_recipients.filter((x) => x.message_id === first.id);
ck("결과를 받아 온다 (받음 1 · 실패 1)", r.out.updated === 2 && mine[0].status === "sent" && mine[0].provider_id === "M1" && mine[1].status === "failed" && mine[1].fail_reason === "잘못된 번호", mine);
ck("cron 이 부를 함수도 같다", (await reconcile()) === 0);

console.log("예약");
process.env.SMS_RESERVE_OK = "1";
r = await call({ action: "send", requestKey: rk(), body: "예약 글", studentIds: ["s4"], mode: "reserve", at: new Date(Date.now() - 1000).toISOString() });
ck("지난 시각으로는 예약하지 않는다", r.status === 400 && r.out.code === "past", r);
const at = new Date(Date.now() + 3600e3).toISOString();
r = await call({ action: "send", requestKey: rk(), body: "예약 글", studentIds: ["s4"], mode: "reserve", at });
ck("예약하면 솔라피에 시각을 넘긴다", r.status === 200 && r.out.status === "scheduled" && sent()[0].body.scheduledDate === at, r);
r = await call({ action: "reserved" });
const rid = r.out.rows[0] && r.out.rows[0].id;
ck("예약 목록에 보인다", r.out.rows.length === 1 && r.out.rows[0].total === 1 && r.out.rows[0].first.includes("박가짜"), r.out);
r = await call({ action: "sent", from: today, to: today, q: "예약 글" });
ck("예약한 것은 보낸 내역에 아직 없다", r.out.rows.length === 0, r.out);
solapi.mode = "nocancel";
r = await call({ action: "cancel", id: rid });
ck("솔라피가 취소를 못 하면 우리도 취소로 적지 않는다", r.status === 409 && T.sms_messages.find((m) => m.id === rid).status === "scheduled", r);
solapi.mode = "ok";
r = await call({ action: "cancel", id: rid });
ck("예약 취소", r.status === 200 && T.sms_messages.find((m) => m.id === rid).status === "cancelled" && T.sms_message_recipients.find((x) => x.message_id === rid).status === "cancelled", r);
r = await call({ action: "cancel", id: rid });
ck("이미 취소한 것은 다시 못 한다", r.status === 409, r);
r = await call({ action: "send", requestKey: rk(), body: "예약 글2", studentIds: ["s4"], mode: "reserve", at });
const rid2 = T.sms_messages[T.sms_messages.length - 1].id;
r = await call({ action: "send-now", id: rid2 });
ck("예약을 지금 보내기: 취소한 뒤 바로 보낸다", r.status === 200 && solapiCalls[0].method === "DELETE" && sent().length === 1 && !sent()[0].body.scheduledDate && T.sms_messages.find((m) => m.id === rid2).status === "done", { r, solapiCalls });

console.log("사진");
r = await call({ action: "image", type: "image/png", data: "AAAA", name: "a.png" });
ck("JPG 가 아니면 받지 않는다", r.status === 400 && r.out.code === "bad_image", r);
r = await call({ action: "image", type: "image/jpeg", data: "A".repeat(400000), name: "big.jpg" });
ck("200KB 를 넘으면 받지 않는다", r.status === 400, r);
r = await call({ action: "image", type: "image/jpeg", data: "AAAA", name: "a.jpg" });
ck("올리면 사진 번호를 준다", r.status === 200 && r.out.imageId === "ST01FZ_fake" && solapiCalls[0].body.type === "MMS", r);
r = await call({ action: "send", requestKey: rk(), body: "사진 글", studentIds: ["s4"], mode: "direct", imageId: "ST01FZ_fake" });
ck("사진을 붙이면 MMS 로 적고 솔라피에 사진 번호를 넘긴다", r.status === 200 && sent()[0].body.messages[0].imageId === "ST01FZ_fake" && T.sms_message_recipients.find((x) => x.rendered_body === "사진 글").msg_type === "MMS", r);

console.log("알림톡");
r = await call({ action: "status" });
ck("채널이 없으면 알림톡은 꺼져 있다", r.out.kakao === false, r.out);
r = await call({ action: "preview", channel: "kakao", templateId: "TPL_fake_daily", studentIds: ["s4"] });
ck("채널이 없으면 알림톡 미리 보기도 거절", r.status === 400 && r.out.code === "kakao_off", r);
process.env.SOLAPI_PFID = "KA01PF_fake";   // 가짜 채널 (점검용)
r = await call({ action: "kakao-templates" });
ck("솔라피 목록이 비면 앱에 등록된 틀을 보여준다", r.out.templates.length === 1 && r.out.templates[0].id === "TPL_fake_daily" && r.out.templates[0].variables.includes("학생이름"), r.out);
kakaoList = [
  { templateId: "KA01TP_a", name: "결석 안내", content: "#{학생이름} 학생이 #{날짜} 결석했습니다.", status: "APPROVED", channelId: "KA01PF_fake", variables: [{ name: "#{학생이름}" }, { name: "#{날짜}" }] },
  { templateId: "KA01TP_other", name: "남의 채널", content: "x", channelId: "KA01PF_zzz" },
];
r = await call({ action: "kakao-templates" });
ck("솔라피의 틀 목록 (내 채널 것만, 칸 이름은 #{} 를 뗀 것)", r.out.templates.length === 1 && r.out.templates[0].variables.join() === "학생이름,날짜", r.out);
const kv = { 학생이름: "[[이름]]", 날짜: "12/27" };
r = await call({ action: "preview", channel: "kakao", templateId: "KA01TP_a", vars: kv, studentIds: ["s1", "s4"] });
ck("알림톡 미리 보기: 틀의 문장에 사람마다 값이 들어간다", r.status === 200 && r.out.items[0].text === "김가짜 학생이 12/27 결석했습니다." && r.out.items[0].kind === "ATA" && r.out.counts.ATA === 2 && sent().length === 0, r.out);
r = await call({ action: "send", requestKey: rk(), channel: "kakao", templateId: "KA01TP_a", vars: kv, studentIds: ["s4"], phones: ["010-0000-0007"], mode: "direct" });   // 가짜 번호 (점검용)
ck("빈칸이 생기면(직접 넣은 번호엔 이름이 없음) 통째로 보내지 않는다", r.status === 400 && r.out.code === "kakao_empty" && sent().length === 0, r);
r = await call({ action: "send", requestKey: rk(), channel: "kakao", templateId: "KA01TP_nope", vars: kv, studentIds: ["s4"], mode: "direct" });
ck("목록에 없는 틀로는 보내지 않는다", r.status === 400 && r.out.code === "kakao_template" && sent().length === 0, r);
r = await call({ action: "send", requestKey: rk(), channel: "kakao", templateId: "KA01TP_a", vars: kv, studentIds: ["s4"], mode: "direct", body: "아무 글", isAd: true });
const km = sent()[0] && sent()[0].body.messages[0];
ck("알림톡 보내기: 틀 ID · 채널 · 칸 값이 넘어가고 글은 안 넘어간다", r.status === 200 && km.kakaoOptions.templateId === "KA01TP_a" && km.kakaoOptions.pfId === "KA01PF_fake" && km.kakaoOptions.variables["#{학생이름}"] === "박가짜" && km.kakaoOptions.variables["#{날짜}"] === "12/27" && km.text === undefined && km.to === "01000000004", km);
ck("기본은 카톡이 안 가면 문자로 대신", km.kakaoOptions.disableSms === false, km);
const kr = T.sms_message_recipients[T.sms_message_recipients.length - 1];
ck("표에 알림톡으로 적힌다 (틀 ID · 칸 값 · 보인 글)", kr.msg_type === "ATA" && kr.rendered_body === "박가짜 학생이 12/27 결석했습니다." && kr.kakao_vars["#{학생이름}"] === "박가짜" && T.sms_messages[T.sms_messages.length - 1].kakao_template_id === "KA01TP_a", kr);
r = await call({ action: "send", requestKey: rk(), channel: "kakao", templateId: "KA01TP_a", vars: kv, studentIds: ["s4"], mode: "direct", disableSms: true });
ck("문자로 대신 보내기를 끄면 그대로 넘어간다", r.status === 200 && sent()[0].body.messages[0].kakaoOptions.disableSms === true, sent()[0]);
r = await call({ action: "send", requestKey: rk(), channel: "kakao", templateId: "KA01TP_a", vars: { 학생이름: "[[이름]] 😊", 날짜: "12/27 👍" }, studentIds: ["s4"], mode: "direct" });
ck("알림톡 칸에는 그림 이모티콘을 넣어도 나간다", r.status === 200 && sent()[0].body.messages[0].kakaoOptions.variables["#{학생이름}"] === "박가짜 😊", r);
process.env.SMS_TEST_ONLY = "010-0000-0001";   // 가짜 번호 (점검용)
r = await call({ action: "send", requestKey: rk(), channel: "kakao", templateId: "KA01TP_a", vars: kv, studentIds: ["s4"], mode: "direct" });
ck("시험 중에는 알림톡도 정해 둔 번호로만", r.status === 400 && r.out.code === "test_only" && sent().length === 0, r);
delete process.env.SMS_TEST_ONLY;

console.log(`\n${n - bad}/${n} 통과`);
if (bad) process.exit(1);
