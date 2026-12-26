// OMR 시험 점검 — 채점 규칙과 두 API 를 가짜 DB 로 돌려 봅니다.
//   실행: node scripts/verify/exam-unit.mjs
import { installFakeDb } from "./exam-fakedb.mjs";
const T = installFakeDb();
const exam = (await import("../../api/exam.js")).default;
const student = (await import("../../api/student.js")).default;
const { grade, cleanExam, parseAnswers } = await import("../../lib/exam.js");

const mkRes = () => { const r = { code: 0, body: null, setHeader() {} }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
const call = async (h, req) => { const res = mkRes(); await h(req, res); return res; };
const GET = (query) => call(exam, { method: "GET", query, body: null });
const POST = (body) => call(exam, { method: "POST", query: {}, body });
const STU = (code, pin, body) => call(student, { method: "POST", query: {}, body: { code, pin, ...body } });
let fail = 0;
const check = (label, cond, detail) => { console.log(`${cond ? "  ok " : "FAIL "} ${label}${cond ? "" : "  → " + JSON.stringify(detail)}`); if (!cond) fail++; };

// ── 규칙 ──
check("정답표 글 → 배열 (띄어쓰기 무시)", JSON.stringify(parseAnswers("314 25\n1")) === "[3,1,4,2,5,1]");
let g = grade({ num_questions: 4, num_choices: 5, answers: [1, 2, 3, 4], points: [] }, [1, 2, 5, 0]);
check("채점: 4문항 중 2개 = 50점, 안 고른 문항은 오답", g.score === 50 && g.correct === 2 && g.full === 100 && g.marks.join() === "true,true,false,false", g);
g = grade({ num_questions: 3, num_choices: 5, answers: [1, 2, 3], points: [2, 3, 5] }, [1, 9, 3]);
check("배점이 있으면 배점대로 · 범위 밖 답은 안 고름", g.score === 7 && g.full === 10 && g.answers[1] === 0, g);
check("정답이 빈 시험은 열 수 없다", /정답이 비었거나/.test(cleanExam({ title: "t", num_questions: 3, answers: "12", status: "진행" }).error || ""));
check("준비 상태로는 정답 없이 저장된다", !cleanExam({ title: "t", num_questions: 3, answers: "", status: "준비" }).error);

// ── 선생님: 시험 만들기 ──
let r = await POST({ action: "save-exam", title: "고1 모의", num_questions: 5, num_choices: 5, answers: "3 1 4 2 5" });
check("시험 저장 (준비 상태)", r.code === 200 && r.body.exam.status === "준비" && r.body.exam.answers.join("") === "31425", r.body);
const id = r.body.exam.id;
r = await STU("ben01", "1111", { action: "exams" });
check("준비 중인 시험은 학생에게 안 보인다", r.code === 200 && r.body.exams.length === 0, r.body);
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: id, answers: [3, 1, 4, 2, 5] });
check("준비 중인 시험에는 낼 수 없다", r.code === 404, r.body);
r = await POST({ action: "set-status", id, status: "진행" });
check("시험 열기", r.code === 200 && r.body.exam.status === "진행", r.body);

// ── 학생: 응시 ──
r = await STU("ben01", "1111", { action: "exams" });
check("열린 시험이 학생에게 보인다", r.body.exams.length === 1 && r.body.exams[0].done === false, r.body);
check("★ 학생 목록에 정답표가 없다", !JSON.stringify(r.body).includes("answers"), r.body);
r = await STU("ben01", "0000", { action: "exams" });
check("출결번호가 틀리면 401", r.code === 401);
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: id, answers: [3, 1, 4, 5, 0] });
check("답 내기 → 바로 채점 (5문항 중 3개 = 60점)", r.code === 200 && r.body.result.score === 60 && r.body.result.correct === 3, r.body);
check("★ 정답 공개를 안 켜면 결과에 정답 번호가 없다", r.body.result.items.every((x) => x.answer === null), r.body.result.items);
check("문항별 ○✕ 가 맞다", r.body.result.items.map((x) => (x.ok ? "o" : "x")).join("") === "oooxx", r.body.result.items);
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: id, answers: [3, 1, 4, 2, 5] });
check("★ 두 번 낼 수 없다 (409 · 점수 그대로)", r.code === 409 && r.body.result.score === 60, r.body);
r = await STU("ben02", "2222", { action: "exam-result", exam_id: id });
check("안 본 학생은 결과를 볼 수 없다", r.code === 404, r.body);
r = await STU("ben02", "2222", { action: "exam-submit", exam_id: id, answers: [3, 1, 4, 2, 5] });
check("둘째 학생 100점", r.body.result.score === 100, r.body);
r = await STU("ben01", "1111", { action: "exam-result", exam_id: id });
check("★ 결과는 자기 것만 (첫째 학생은 여전히 60점)", r.body.result.score === 60, r.body);
r = await STU("ben09", "9999", { action: "exams" });
check("퇴원생은 로그인되지 않는다", r.code === 401);

// ── 선생님: 결과 ──
r = await GET({ action: "results", id });
check("결과: 2명 응시 / 재원생 3명 · 평균 80", r.body.summary.submitted === 2 && r.body.summary.total === 3 && r.body.summary.average === 80, r.body.summary);
check("명단은 학생ID 순, 퇴원생 제외", r.body.rows.map((x) => x.student_code).join() === "ben01,ben02,ben03", r.body.rows.map((x) => x.student_code));
check("문항별 정답률 (4번 50% · 많이 고른 오답 5번)", r.body.questions[3].rate === 50 && r.body.questions[3].top_wrong.choice === 5 && r.body.questions[0].rate === 100, r.body.questions);
r = await POST({ action: "submit-for", id, student_id: "s3", answers: [3, 1, 1, 1, 1] });
check("종이 답을 선생님이 넣기 (40점)", r.code === 200 && Number(r.body.submission.score) === 40 && r.body.submission.source === "선생님", r.body);
r = await POST({ action: "submit-for", id, student_id: "s3", answers: [3, 1, 4, 1, 1] });
check("다시 넣으면 덮어쓴다 (60점 · 한 줄)", Number(r.body.submission.score) === 60 && T.exam_submissions.filter((s) => s.student_id === "s3").length === 1, r.body);

// ── 정답 오류 고치기 → 다시 채점 ──
r = await POST({ action: "save-exam", id, title: "고1 모의", num_questions: 5, num_choices: 5, answers: "31455", status: "진행", show_answers: true });
check("정답표를 고치면 낸 답을 다시 채점한다 (3명)", r.code === 200 && r.body.regraded === 3, r.body);
r = await STU("ben01", "1111", { action: "exam-result", exam_id: id });
check("첫째 학생 60 → 80점, 정답 공개 켜짐", r.body.result.score === 80 && r.body.result.items[4].answer === 5, r.body.result);

// ── 대상 선생님 · 마감 · 지우기 ──
r = await POST({ action: "save-exam", title: "이선생 반 시험", num_questions: 2, answers: "12", status: "진행", target_teacher: "이선생" });
const id2 = r.body.exam.id;
r = await STU("ben02", "2222", { action: "exams" });
check("다른 선생님 학생에게는 안 보인다", !r.body.exams.some((e) => e.id === id2), r.body.exams);
r = await STU("ben02", "2222", { action: "exam-submit", exam_id: id2, answers: [1, 2] });
check("다른 선생님 학생은 낼 수도 없다", r.code === 404, r.body);
await POST({ action: "set-status", id: id2, status: "마감" });
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: id2, answers: [1, 2] });
check("마감된 시험에는 낼 수 없다", r.code === 400, r.body);
r = await GET({ action: "sheet", id });
check("★ 인쇄용 답안지 응답에 정답이 없다", r.code === 200 && !("answers" in r.body.exam), r.body);
const subId = T.exam_submissions.find((s) => s.student_id === "s1").id;
await POST({ action: "delete-submission", id: subId });
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: id, answers: [3, 1, 4, 5, 5] });
check("답을 지워 주면 다시 낼 수 있다 (100점)", r.code === 200 && r.body.result.score === 100, r.body);
// ── 서술형 문항 ──
r = await POST({ action: "save-exam", id, title: "서술형 있는 시험", num_questions: 5, num_choices: 5, answers: "31425", status: "진행",
  written: [{ label: " 서답형  1 ", answer: " It is\nimportant. ", lines: 0 }, { label: "", answer: "x".repeat(120), lines: 9 }, { label: "", answer: "" }] });
let wsaved = r.body.exam?.written || [];
check("서술형을 다듬어 저장한다 (빈 줄은 버림 · 이름표 자동)", r.code === 200 && wsaved.length === 2 && wsaved[0].label === "서답형 1" && wsaved[0].answer === "It is important." && wsaved[1].label === "서술형 2" && wsaved[1].lines === 6, r.body);
r = await POST({ action: "save-exam", id, title: "서술형 있는 시험", num_questions: 5, num_choices: 5, answers: "31425", status: "진행", written: wsaved.concat([{ label: "서답형 3", answer: "new" }]) });
check("서술형만 고치면 다시 채점하지 않는다", r.body.regraded === 0 && r.body.exam.written.length === 3, r.body);
r = await POST({ action: "save-exam", id, title: "서술형 있는 시험", num_questions: 5, num_choices: 5, answers: "31425", status: "진행", written: wsaved });
r = await GET({ action: "sheet", id });
check("★ 답안지 응답: 서술형은 이름표와 줄 수만 (모범답안 없음)", r.body.exam.written.length === 2 && r.body.exam.written[0].lines === 1 && r.body.exam.written[1].lines === 6 && !JSON.stringify(r.body).includes("important"), r.body);
r = await GET({ action: "exam", id });
check("선생님 화면에는 모범답안과 자동 줄 수", r.body.exam.written[0].answer === "It is important." && r.body.exam.written[0].auto_lines === 1, r.body.exam.written);
r = await STU("ben01", "1111", { action: "exams" });
check("★ 학생 쪽 응답에 서술형 모범답안이 없다", r.code === 200 && !JSON.stringify(r.body).includes("important"), r.body);
r = await STU("ben01", "1111", { action: "exam-result", exam_id: id });
check("★ 학생 결과에도 모범답안이 없다", !JSON.stringify(r.body).includes("important"), r.body);
// ── 문항 분석 · 학생 결과 분석 ──
const AN = [{ kind: "빈칸", level: "상", point: "연결어" }, { kind: "빈칸", level: "중", point: "p2" }, { kind: "어법", level: "중", point: "p3" }, { kind: "없는유형", level: "?", point: "x".repeat(80) }];
r = await POST({ action: "save-exam", title: "분석 있는 시험", num_questions: 5, num_choices: 5, answers: "12345", status: "진행", analysis: AN });
const aid = r.body.exam.id;
check("문항 분석 저장: 문항 수만큼 채우고 모르는 유형은 기타", r.body.exam.analysis.length === 5 && r.body.exam.analysis[3].kind === "기타" && r.body.exam.analysis[3].level === "" && r.body.exam.analysis[3].point.length === 40 && r.body.exam.analysis[4].kind === "", r.body.exam.analysis);
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: aid, answers: [1, 5, 3, 4, 5] });
let ra = r.body.result;
check("결과 분석: 유형별 정답률 (빈칸 1/2 · 어법 1/1) · 약한 유형", ra.analysis.kinds.find((k) => k.kind === "빈칸").rate === 50 && ra.analysis.kinds.find((k) => k.kind === "어법").rate === 100 && ra.analysis.weak.join() === "빈칸", ra.analysis);
check("결과 문항에 유형·난이도·포인트", ra.items[0].kind === "빈칸" && ra.items[0].level === "상" && ra.items[0].point === "연결어", ra.items[0]);
check("시험지 분석: 유형별·난이도별 문항 수", ra.overview.kinds.find((k) => k.name === "빈칸").n === 2 && ra.overview.levels.map((l) => l.name + l.n).join() === "상1,중2", ra.overview);
check("★ 응시자가 3명보다 적으면 반 통계를 주지 않는다", ra.analysis.class === null && ra.analysis.should_have.length === 0, ra.analysis);
await POST({ action: "submit-for", id: aid, student_id: "s2", answers: [1, 2, 3, 4, 5] });
await POST({ action: "submit-for", id: aid, student_id: "s3", answers: [1, 2, 3, 4, 1] });
r = await STU("ben01", "1111", { action: "exam-result", exam_id: aid });
ra = r.body.result;
check("3명이 되면 반 평균과 문항별 정답률 (이름은 없음)", ra.analysis.class.count === 3 && ra.analysis.class.average === 86.7 && ra.analysis.class.rates[1] === 67 && !JSON.stringify(ra).includes("나학생"), ra.analysis.class);
r = await STU("ben03", "3333", { action: "exam-result", exam_id: aid });
check("반 대부분이 맞힌 문항을 틀리면 먼저 볼 문항으로", r.body.result.analysis.should_have.join() === "", r.body.result.analysis);
r = await POST({ action: "save-exam", title: "분석 없는 시험", num_questions: 2, answers: "12", status: "진행" });
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: r.body.exam.id, answers: [1, 2] });
check("분석 없는 시험은 점수만 (오류 없음)", r.code === 200 && r.body.result.overview === null && r.body.result.analysis.kinds.length === 0, r.body.result);
await POST({ action: "delete-exam", id: aid });
// ── 서술형 배점과 점수 ──
r = await POST({ action: "save-exam", title: "배점 있는 시험", num_questions: 4, num_choices: 5, answers: "1234", status: "진행",
  written: [{ label: "서답형 1", answer: "model one", points: 12 }, { label: "서답형 2", answer: "model two", points: 8.24 }, { label: "참고", answer: "점수 없음" }] });
const wid = r.body.exam.id;
check("서술형 배점 저장 (0.5 단위)", r.body.exam.written.map((w) => w.points).join() === "12,8,0", r.body.exam.written);
r = await STU("ben01", "1111", { action: "exam-submit", exam_id: wid, answers: [1, 2, 3, 1] });
check("학생이 폰으로 내면 객관식만: 3/4 × 80 = 60점 (만점 100)", r.body.result.score === 60 && r.body.result.full === 100, r.body.result);
check("학생 결과: 배점 있는 서술형만 · 채점 전 · 모범답안 없음", r.body.result.written.length === 2 && r.body.result.written[0].graded === false && !JSON.stringify(r.body).includes("model"), r.body.result.written);
r = await GET({ action: "results", id: wid });
const wsub = r.body.rows.find((x) => x.submission).submission;
r = await POST({ action: "set-written", id: wsub.id, written: [{ score: 10.5, text: "student wrote", note: "철자" }, { score: 99 }, { score: 5 }] });
check("서술형 점수 넣기: 60 + 10.5 + 8(배점까지만) = 78.5", r.code === 200 && Number(r.body.submission.score) === 78.5 && r.body.submission.written[1].score === 8 && r.body.submission.written[2].score === 0 && r.body.submission.written[0].graded === true, r.body);
r = await STU("ben01", "1111", { action: "exam-result", exam_id: wid });
check("학생 결과에 서술형 점수", r.body.result.score === 78.5 && r.body.result.written[0].score === 10.5 && r.body.result.written[0].points === 12 && r.body.result.written[0].graded === true, r.body.result);
r = await POST({ action: "submit-for", id: wid, student_id: "s3", answers: [1, 2, 3, 4], written: [{ score: 12 }, { score: 4 }] });
check("종이 답안: 객관식 80 + 서술형 16 = 96", r.code === 200 && Number(r.body.submission.score) === 96, r.body);
r = await POST({ action: "save-exam", id: wid, title: "배점 있는 시험", num_questions: 4, num_choices: 5, answers: "1234", status: "진행",
  written: [{ label: "서답형 1", answer: "model one", points: 20 }, { label: "서답형 2", answer: "model two", points: 2 }] });
check("배점을 바꾸면 다시 채점 (점수는 새 배점까지만)", r.body.regraded === 2 && Number(T.exam_submissions.find((s) => s.student_id === "s3" && s.exam_id === wid).score) === 78 + 12 + 2, T.exam_submissions.filter((s) => s.exam_id === wid));
r = await POST({ action: "save-exam", title: "배점 초과", num_questions: 2, answers: "12", written: [{ label: "a", answer: "x", points: 60 }, { label: "b", answer: "y", points: 40 }] });
check("서술형 배점 합이 100 이상이면 안내", r.code === 400 && /100점보다/.test(r.body.error), r.body);
r = await POST({ action: "set-written", id: "none", written: [] });
check("없는 답에 점수 넣기는 404", r.code === 404);
await POST({ action: "delete-exam", id: wid });
r = await POST({ action: "save-exam", title: "너무 많음", num_questions: 1, answers: "1", written: Array.from({ length: 31 }, (_, i) => ({ label: "w" + i, answer: "a" })) });
check("서술형은 30문항까지", r.code === 400, r.body);
r = await POST({ action: "delete-exam", id });
check("시험을 지우면 낸 답도 지워진다", r.code === 200 && !T.exam_submissions.some((s) => s.exam_id === id), T.exam_submissions.length);
r = await GET({ action: "results", id });
check("지운 시험은 404", r.code === 404);

console.log(fail ? `\n❌ 실패 ${fail}건` : "\n✅ 전부 통과");
process.exit(fail ? 1 : 0);
