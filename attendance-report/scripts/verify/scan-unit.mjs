// 시험지 사진 → OMR 초안 점검. 진짜 Claude 를 부르지 않습니다 (가짜 응답).
//   실행: node scripts/verify/scan-unit.mjs
process.env.ANTHROPIC_API_KEY = "fake"; process.env.ANTHROPIC_BASE_URL = "https://fake-claude";
let reply = null, sentBody = null;
globalThis.fetch = async (url, opts) => { sentBody = JSON.parse(opts.body); return typeof reply === "function" ? reply() : { ok: true, status: 200, json: async () => reply, text: async () => JSON.stringify(reply) }; };
const { parsePage, mergePages, parseGrades } = await import("../../lib/scan.js");
const { installFakeDb } = await import("./exam-fakedb.mjs");
const claudeFetch = globalThis.fetch; const T = installFakeDb(); const dbFetch = globalThis.fetch;
globalThis.fetch = (url, opts) => (String(url).startsWith("https://fake-claude") ? claudeFetch(url, opts) : dbFetch(url, opts));
const handler = (await import("../../api/exam-scan.js")).default;
const call = async (body, method = "POST") => { const r = { code: 0, body: null, setHeader() {} }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; await handler({ method, body }, r); return r; };
let fail = 0;
const check = (label, cond, detail) => { console.log(`${cond ? "  ok " : "FAIL "} ${label}${cond ? "" : "  → " + JSON.stringify(detail)}`); if (!cond) fail++; };
const q = (no, answer, sure = true, type = "mc", choices = 5) => ({ no, type, choices, answer, sure });
const text = (obj) => ({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "```json\n" + JSON.stringify(obj) + "\n```" }] });

let p = parsePage('앞말 {"kind":"exam","title":" 1학기 중간 ","questions":[{"no":1,"type":"mc","choices":5,"answer":3,"sure":true},{"no":2,"type":"mc","choices":5,"answer":9,"sure":true},{"no":"x","answer":1},{"no":3,"type":"written","answer":2,"sure":true}]} 뒷말');
check("JSON 앞뒤 글은 버리고 읽는다", p.title === "1학기 중간" && p.questions.length === 3, p);
check("범위 밖 답은 0 · 확신 없음", p.questions[1].answer === 0 && p.questions[1].sure === false, p.questions[1]);
check("서술형은 답 0", p.questions[2].type === "written" && p.questions[2].answer === 0, p.questions[2]);
let threw = ""; try { parsePage("죄송합니다"); } catch (e) { threw = e.message; }
check("JSON 이 없으면 한국어 안내", /다시 올려/.test(threw), threw);

let d = mergePages([
  { kind: "exam", title: "", questions: [q(1, 3), q(2, 1, false), q(3, 0, false)] },
  { kind: "exam", title: "고1 기말", questions: [q(3, 4), q(5, 2), q(1, 0, false, "written")] },
]);
check("두 장을 합친다 (1~5번)", d.num_questions === 5 && d.answers.join("") === "31402" && d.title === "고1 기말", d);
check("확신 낮은 문항 · 빠진 문항을 따로 알려 준다", d.unsure.join() === "2" && d.missing.join() === "4", d);
check("같은 번호는 확신 있는 쪽", d.answers[2] === 4);
check("서술형은 OMR 번호와 따로 모은다", d.written.length === 1 && d.written[0].label === "서술형 1" && d.from_key === false, d);
const w = (no, label, text, sure = true) => ({ no, type: "written", label, text, sure });
p = parsePage(JSON.stringify({ kind: "exam", title: "", questions: [w(2, " [서답형  2] ", "  It is  important\nto read. "), w(3, "", ""), w(4, "서답형 4", "x".repeat(900))] }));
check("서술형: 이름표·모범답안을 다듬는다", p.questions[0].label === "서답형 2" && p.questions[0].text === "It is important to read." && p.questions[0].sure === true, p.questions[0]);
check("서술형: 이름표가 없으면 번호로 · 답이 없으면 확신 없음", p.questions[1].label === "서술형 3" && p.questions[1].sure === false && p.questions[2].text.length === 600, p.questions);
d = mergePages([
  { kind: "exam", title: "", questions: [q(1, 3), w(2, "서답형 2", "second"), w(1, "서답형 1", "", false)] },
  { kind: "exam", title: "", questions: [q(2, 4), w(1, "서답형1", "first"), w(3, "서답형 3", "third", false)] },
]);
check("두 장의 서술형을 번호 순서로 합친다 (객관식 1번과 서답형 1은 다른 문항)", d.num_questions === 2 && d.answers.join("") === "34" && d.written.map((x) => x.answer).join() === "first,second,third", d);
check("서술형도 확신 낮은 것을 표시한다", d.written[2].sure === false && d.written[0].sure === true, d.written);
d = mergePages([{ kind: "exam", title: "", questions: [q(1, 3), w(1, "서답형 1", "solved")] }, { kind: "answer_key", title: "", questions: [q(1, 2), w(1, "서답형 1", "from key", false)] }]);
check("서술형도 정답표 사진이 앞선다", d.written[0].answer === "from key" && d.written[0].sure === true && d.from_key === true, d);
d = mergePages([{ kind: "exam", title: "", questions: [w(1, "서답형 1", "only")] }]);
check("서술형만 있는 사진도 버리지 않는다", d.num_questions === 0 && d.written.length === 1, d);
d = mergePages([{ kind: "exam", title: "", questions: [q(1, 3), q(2, 1)] }, { kind: "answer_key", title: "", questions: [q(1, 2, false), q(2, 1, false)] }]);
check("정답표 사진이 푼 답보다 앞선다", d.answers.join("") === "21" && d.unsure.length === 0, d);
d = mergePages([{ kind: "answer_key", title: "", questions: [q(1, 2, true, "mc", 4), q(2, 1, true, "mc", 4)] }]);
check("4지선다 · 정답표만 올린 경우", d.num_choices === 4 && d.from_key === true, d);
check("문항이 없으면 0문항", mergePages([{ kind: "exam", title: "", questions: [] }]).num_questions === 0);

const IMG = "data:image/jpeg;base64," + "A".repeat(400);
reply = text({ kind: "exam", title: "t", questions: [q(1, 3), q(2, 5)] });
let r = await call({ action: "page", image: IMG });
check("사진 한 장 → 문항 2개", r.code === 200 && r.body.page.questions.length === 2, r.body);
check("Claude 에 사진과 지침을 보낸다 (모델 · 사진 블록)", sentBody.model === "claude-opus-5-5" && sentBody.messages[0].content[0].type === "image" && sentBody.messages[0].content[0].source.media_type === "image/jpeg" && !("thinking" in sentBody) && !("temperature" in sentBody), sentBody.model);
r = await call({ action: "page", image: "data:text/html;base64,AAAA" });
check("사진이 아니면 400", r.code === 400, r.body);
r = await call({ action: "page", image: "data:image/jpeg;base64," + "A".repeat(4_100_000) });
check("너무 큰 사진은 400", r.code === 400 && /너무 큽니다/.test(r.body.error), r.body);
reply = { stop_reason: "refusal", content: [] };
r = await call({ action: "page", image: IMG });
check("거절 응답은 안내와 함께 502", r.code === 502 && /거절/.test(r.body.error), r.body);
reply = () => ({ ok: false, status: 401, text: async () => '{"type":"error","error":{"type":"authentication_error","message":"x"}}' });
r = await call({ action: "page", image: IMG });
check("키 오류는 사람이 읽을 말로", r.code === 502 && /ANTHROPIC_API_KEY/.test(r.body.error) && !/authentication_error/.test(r.body.error), r.body);
r = await call({ action: "merge", pages: [{ kind: "exam", title: "<b>", questions: [q(1, 3), { no: 2, type: "mc", choices: 5, answer: "7; drop", sure: true }] }] });
check("합치기는 화면이 보낸 값을 다시 다듬는다", r.code === 200 && r.body.draft.answers.join("") === "30" && r.body.draft.missing.join() === "2", r.body);
r = await call({ action: "merge", pages: [{ kind: "exam", title: "", questions: [q(1, 3), { no: 1, type: "written", label: "<b>서답형 1</b>", text: "ok", sure: true }] }] });
check("합치기: 서술형 이름표의 꺾쇠를 버린다", r.body.draft.written[0].label === "b서답형 1/b" && r.body.draft.written[0].answer === "ok", r.body);
// ── 종이 답안지의 서술형 채점 ──
const W = [{ label: "서답형 1", answer: "model", points: 5 }, { label: "서답형 2", answer: "", points: 4 }, { label: "서답형 3", answer: "m3", points: 3 }];
let gr = parseGrades('결과 {"items":[{"label":"서답형1","text":" He  go ","score":9,"note":"n","sure":true},{"label":"서답형 2","text":"x","score":2.3,"sure":true}]}', W);
check("채점: 배점을 넘는 점수는 깎고 0.5 단위로", gr[0].score === 5 && gr[0].text === "He go" && gr[1].score === 2.5, gr);
check("채점: 모범답안이 없으면 확인 필요 · 빠진 문항은 못 찾음", gr[1].sure === false && gr[2].score === 0 && gr[2].sure === false && /찾지 못/.test(gr[2].note), gr);
T.exams.push({ id: "e-w", title: "t", num_questions: 1, num_choices: 5, answers: [1], points: [], status: "진행", written: W });
T.exams.push({ id: "e-n", title: "t", num_questions: 1, num_choices: 5, answers: [1], points: [], status: "진행", written: [] });
reply = text({ items: [{ label: "서답형 1", text: "ans", score: 4, note: "", sure: true }, { label: "서답형 2", text: "", score: 0, sure: false }, { label: "서답형 3", text: "z", score: 3, sure: true }] });
r = await call({ action: "written", id: "e-w", images: [IMG, IMG] });
check("서술형 채점 → 문항별 글과 점수", r.code === 200 && r.body.written.map((x) => x.score).join() === "4,0,3" && r.body.written[0].text === "ans", r.body);
check("Claude 에 사진 2장 + 모범답안·배점을 보낸다 (모범답안은 DB 에서)", sentBody.messages[0].content.filter((c) => c.type === "image").length === 2 && /"모범답안":"model"/.test(sentBody.messages[0].content[2].text) && /"배점":5/.test(sentBody.messages[0].content[2].text) && /채점/.test(sentBody.system), sentBody.messages[0].content[2]);
r = await call({ action: "written", id: "e-n", images: [IMG] });
check("서술형 없는 시험은 400", r.code === 400, r.body);
r = await call({ action: "written", id: "nope", images: [IMG] });
check("없는 시험은 404", r.code === 404, r.body);
r = await call({ action: "written", id: "e-w", images: [] });
check("사진이 없으면 400", r.code === 400, r.body);
// ── 학생이 답안지 사진과 함께 내기 → 서술형 AI 가채점 ──
const student = (await import("../../api/student.js")).default;
const stu = async (code, pin, body) => { const r2 = { code: 0, body: null, setHeader() {} }; r2.status = (c) => { r2.code = c; return r2; }; r2.json = (b) => { r2.body = b; return r2; }; await student({ method: "POST", body: { code, pin, ...body } }, r2); return r2; };
r = await stu("ben01", "1111", { action: "exam-submit", exam_id: "e-w", answers: [1], images: [IMG] });
check("사진과 함께 내면 서술형 가채점: 객관식 88 + 4 + 0 + 3 = 95", r.code === 200 && r.body.result.score === 95 && r.body.result.written[0].ai === true && r.body.result.written[0].graded === false && /가채점/.test(r.body.written_note), r.body);
check("가채점한 글과 이유가 학생 결과에", r.body.result.written[0].text === "ans" && T.exam_submissions[0].source === "사진", r.body.result.written);
r = await stu("ben03", "3333", { action: "exam-submit", exam_id: "e-w", answers: [1] });
check("사진 없이 내면 객관식만 · 서술형은 선생님 채점 안내", r.body.result.score === 88 && r.body.result.written[0].ai === false && /선생님이 채점/.test(r.body.written_note), r.body);
reply = () => ({ ok: false, status: 500, text: async () => "boom" });
r = await stu("ben02", "2222", { action: "exam-submit", exam_id: "e-w", answers: [1], images: [IMG] });
check("AI 가 실패해도 객관식은 채점해 저장", r.code === 200 && r.body.result.score === 88 && /읽지 못했어요/.test(r.body.written_note), r.body);
const examApi = (await import("../../api/exam.js")).default;
const r3 = { code: 0, body: null, setHeader() {} }; r3.status = (c) => { r3.code = c; return r3; }; r3.json = (b) => { r3.body = b; return r3; };
await examApi({ method: "POST", body: { action: "set-written", id: T.exam_submissions[0].id, written: [{ score: 5 }, { score: 0 }, { score: 3 }] } }, r3);
check("선생님이 확정하면 가채점 표시가 사라진다 (96점)", Number(r3.body.submission.score) === 96 && r3.body.submission.written[0].graded === true && r3.body.submission.written[0].ai === false, r3.body);
p = parsePage(JSON.stringify({ kind: "exam", title: "", questions: [{ no: 1, type: "mc", choices: 5, answer: 2, sure: true, kind: "빈칸", level: "상", point: " 연결어  고르기 " }, { no: 2, type: "mc", choices: 5, answer: 1, sure: true }] }));
d = mergePages([p, { kind: "answer_key", title: "", questions: [q(1, 3), q(2, 4), q(3, 5)] }]);
check("문항 분석은 문제지에서, 정답은 정답표에서", d.answers.join("") === "345" && d.analysis.length === 3 && d.analysis[0].kind === "빈칸" && d.analysis[0].point === "연결어 고르기" && d.analysis[1].kind === "", d);
check("분석이 전혀 없으면 빈 배열", mergePages([{ kind: "answer_key", title: "", questions: [q(1, 3)] }]).analysis.length === 0);
r = await call({}, "GET");
check("GET 은 405", r.code === 405);
delete process.env.ANTHROPIC_API_KEY;
r = await call({ action: "page", image: IMG });
check("키가 없으면 503 안내", r.code === 503, r.body);

console.log(fail ? `\n❌ 실패 ${fail}건` : "\n✅ 전부 통과");
process.exit(fail ? 1 : 0);
