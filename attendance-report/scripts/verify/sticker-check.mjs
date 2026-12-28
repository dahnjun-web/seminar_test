// 초등반 숙제 쪽지 · 칭찬스티커 점검 — 진짜 PostgreSQL 위에서 (verify.sh 와 같은 tapp DB).
//   실행: TESTDB=tapp node scripts/verify/sticker-check.mjs      전부 가짜 학생입니다.
process.env.SMS_KEY = "k-teacher"; delete process.env.GH_DISPATCH_TOKEN;
const { start } = await import("./app-server.mjs");
const { insert, select, patch, remove } = await import("../../lib/db.js");
const H = await import("../../lib/homework.js");
const { kstNow } = await import("../../lib/time.js");
let fail = 0;
const check = (label, cond, detail) => { console.log(`${cond ? "  ok " : "FAIL "} ${label}${cond ? "" : "  → " + JSON.stringify(detail)}`); if (!cond) fail++; };

// ── 쪽지 나누기 ──
const p = H.parseMessage("12/21 월요일 숙제(리딩)\n\n1. 워크북 단어 DAY 8 외우기\n2. 클래스 카드 Day 8 단어 암기,리콜\n3, 클래스카드 day 8 본문\n이어 쓴 줄\n4.3과 본문 해석", "2026-12-21");
check("번호 · 쉼표 번호 · 이어 쓴 줄", p.items.length === 4 && p.items[2] === "클래스카드 day 8 본문 이어 쓴 줄" && p.items[3] === "3과 본문 해석" && p.subject === "리딩", p);
check("숙제가 아닌 쪽지는 버린다", H.parseMessage("네 알겠습니다", "2026-12-21") === null);
check("해가 바뀔 때", H.parseMessage("1/2 문법\n1. 풀기", "2026-12-31").date === "2027-01-02");
check("활동 이름만 있어도 클래스카드", H.taskGroup("Grammar 2 4과 단어 암기, 리콜, 테스트 200%") === "classcard" && H.taskGroup("보카 쓰기 5번") === "homework");
check("단어시험 2개까지", H.dayStatus([], { voca_score: "18/20" }, []).vocab.state === "ready" && H.dayStatus([], { voca_score: "17/20" }, []).vocab.state === "miss" && H.dayStatus([], { voca_score: "18" }, []).vocab.state === "none");

const od = H.classOrder([{ homework_class: "Dream", time: "16:00" }, { homework_class: "Bridge", time: "14:45" }, { homework_class: "Bridge", time: "15:20" }, { homework_class: "Bridge", time: "15:20" }]);
check("수업이 이른 반부터 · 반 시각은 가장 많은 시각", od.map((c) => c.name + c.time).join() === "Bridge15:20,Dream16:00", od);
check("수업 없는 날은 평소 시각", H.classTime({ 월: "15:20", 화: "" }, "2026-12-29") === "15:20" && H.classTime({ 월: "15:20", 화: "9:00" }, "2026-12-29") === "09:00");

const mk = (id, cls, time, grade) => ({ id, homework_class: cls, grade, schedule: { 월: time } });
const gr = H.classGroups([mk(1, null, "17:15", "중1"), mk(2, "Bridge", "15:20", "초5"), mk(3, "Bridge", "15:20", "초4"), mk(4, "Bridge", "14:45", "초5"), mk(5, "Dream", "14:00", "초3"), mk(6, null, "", "고1"), mk(7, null, "17:15", "초6")], "2026-12-28");
check("선생님앱 묶음: 이른 반부터 · 반 이름 없으면 시각으로 · 시간표 없으면 맨 뒤", gr.map((g) => `${g.name}${g.time}[${g.students.map((s) => s.id)}]${g.grades}`).join(" ") === "Dream14:00[5]초3 Bridge15:20[4,2,3]초4,초5 17:15[1,7]초6,중1 [6]고1", gr);

// ── 서버 ──
const srv = await start(4377), day = kstNow().date, md = Number(day.slice(5, 7)) + "/" + Number(day.slice(8));
const post = async (path, body, headers = {}) => { const r = await fetch("http://localhost:4377" + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }); return { code: r.status, body: await r.json() }; };
const T = (action, body) => post("/api/stickers", { action, ...body }, { "x-sms-key": "k-teacher" });
// GitHub 증명서 흉내: 가짜 열쇠쌍으로 서명하고, 공개 열쇠 주소만 가로챕니다
const { generateKeyPairSync, sign } = await import("node:crypto");
const good = generateKeyPairSync("rsa", { modulusLength: 2048 }), evil = generateKeyPairSync("rsa", { modulusLength: 2048 }), realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => String(u).startsWith("https://token.actions.githubusercontent.com") ? Promise.resolve(Response.json({ keys: [{ ...good.publicKey.export({ format: "jwk" }), kid: "t" }] })) : realFetch(u, o);
const jwt = (over = {}, key = good) => {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url"), now = Math.floor(Date.now() / 1000), R = "dahnjun-web/classcard-auto";
  const m = enc({ alg: "RS256", kid: "t" }) + "." + enc({ iss: "https://token.actions.githubusercontent.com", aud: "academy-homework-sync", exp: now + 300, nbf: now - 5, repository: R, ref: "refs/heads/main", job_workflow_ref: `${R}/.github/workflows/homework-sync.yml@refs/heads/main`, ...over });
  return { authorization: `Bearer ${m}.${sign("RSA-SHA256", Buffer.from(m), key.privateKey).toString("base64url")}` };
};
const sync = (classes) => post("/api/homework-sync", { classes }, jwt());
for (const [why, h] of [["다른 저장소", jwt({ repository: "x/y" })], ["다른 가지", jwt({ ref: "refs/heads/x" })], ["다른 작업", jwt({ job_workflow_ref: "x" })], ["지난 증명서", jwt({ exp: 1 })], ["다른 용도", jwt({ aud: "x" })], ["가짜 서명", jwt({}, evil)]])
  check(`★ 숙제 창구 거절: ${why}`, (await post("/api/homework-sync", { classes: [] }, h)).code === 401);
const kid = (n, phone) => ({ name: n, student_code: "stk" + n, pin: "7777", phone, status: "재원" });
await remove("students", "pin=eq.7777"); await remove("homework_imports", "class_name=neq.x");
const [a, b, twin] = await insert("students", [kid("가나", "010-0000-0001"), kid("다라", "01000000002"), kid("동명", "01000000003")]);
const text = `${md} 리딩\n1. 본문 해석\n2. 워크북 풀기\n3. 클래스카드 3과 암기`;
const load = [{ name: "Dream", students: [{ name: "가나", phones: ["01000000001"] }, { name: "동명", phones: ["01099999999"] }], messages: [{ date: day, text }] }, { name: "Bridge", students: [{ name: "다라", phones: ["01000000002"] }], messages: [] }];

check("★ 열쇠 없이는 승인 화면이 안 열린다", (await post("/api/stickers", { action: "board" })).code === 401);
check("★ 열쇠 없이는 숙제를 못 넣는다", (await post("/api/homework-sync", { classes: load })).code === 401);
let r = await sync(load);
check("쪽지 → 과제 3개", r.code === 200 && r.body.classes[0].added === 3, r.body);
check("★ 전화번호가 다른 동명이인에게는 안 간다", r.body.classes[0].unmatched === 1 && !(await select("tasks", `student_id=eq.${twin.id}`)).length, r.body);
const mine = () => select("tasks", `student_id=eq.${a.id}&order=created_at.asc`);
let ts = await mine();
check("쪽지에 적은 순서대로", ts.map((t) => t.title).join("|") === "본문 해석|워크북 풀기|클래스카드 3과 암기", ts);
await remove("tasks", `id=eq.${ts[1].id}`);
r = await sync(load);
check("★ 다시 읽어도 겹치지 않고, 지운 과제가 안 살아난다", r.body.classes[0].added === 0 && (await mine()).length === 2, r.body);

const S = (action, body) => post("/api/student", { action, code: "stk가나", pin: "7777", ...body });
ts = await mine();
await S("toggle-task", { task_id: ts[0].id, done: true });
r = await T("board", { date: day });
check("숙제만 다 하면 숙제만 승인 대기", r.body.pending.length === 1 && r.body.pending[0].kind === "homework", r.body.pending);
r = await S("home");
check("★ 체크만으로는 스티커가 안 붙는다", r.body.stickers.total === 0 && r.body.stickers.waiting === 1, r.body.stickers);
check("학생앱 과제에 구분이 붙는다", r.body.tasks.map((t) => t.group).join() === "homework,classcard", r.body.tasks);
check("★ 학생은 승인할 수 없다", (await S("approve", { items: [{ student_id: a.id, date: day, kind: "homework" }] })).code === 400);
const it = { student_id: a.id, date: day, kind: "homework" };
await T("approve", { items: [it] }); await T("approve", { items: [it, it] });
r = await S("home"); check("승인하면 한 장 (두 번 눌러도 한 장)", r.body.stickers.total === 1 && r.body.stickers.waiting === 0, r.body.stickers);
await T("set-student", { student_id: a.id, homework_class: "Dream", sticker_start: 12 });
r = await S("home"); check("종이 통장 장수를 더한다", r.body.stickers.total === 13, r.body.stickers);
await insert("daily_records", { student_id: a.id, date: day, voca_score: "19/20" });
r = await T("board", { date: day }); check("단어시험 1개 틀림 → 승인 대기", r.body.pending.some((x) => x.kind === "vocab"), r.body.pending);
await T("redo", it); r = await S("home");
check("다시 하기 → 체크가 풀리고 스티커도 빠진다", r.body.stickers.total === 12 && r.body.tasks.every((t) => !t.done), r.body);
await T("approve", { items: [it] }); await T("cancel", it);
r = await S("home"); check("떼기", r.body.stickers.total === 12, r.body.stickers);
check("이상한 값은 거절", (await T("approve", { items: [{ ...it, date: "2026-02-31" }] })).code === 400 && (await T("set-student", { student_id: a.id, sticker_start: -1 })).code === 400);
r = await post("/api/student", { action: "home", code: "stk동명", pin: "7777" });
check("다른 반 학생에게는 통장이 없다", r.code === 200 && r.body.stickers === null, r.body);
r = await sync([{ name: "Dream", students: [{ name: "없음", phones: [] }], messages: [] }]);
check("시트에서 빠진 학생은 반에서 빠진다", !(await select("students", `id=eq.${a.id}`))[0].homework_class);

if (!process.env.KEEP) { await remove("students", "pin=eq.7777"); await remove("homework_imports", "class_name=neq.x"); }
srv.close();
console.log(fail ? `\n❌ ${fail}개 실패` : "\n✅ 스티커 점검 통과");
process.exit(fail ? 1 : 0);
