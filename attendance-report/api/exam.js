// OMR 시험 API (선생님 쪽) — 시험 만들기 · 정답표 · 열기/마감 · 결과 · 종이 답안 대신 넣기.
//   학생이 답을 내는 쪽은 api/student.js (학생ID + 출결번호로 확인한 뒤 자기 것만).
//   채점 규칙은 lib/exam.js 한 곳.
//
// GET  ?action=exams                       → 시험 목록 (+ 낸 학생 수 · 평균)
// GET  ?action=exam&id=…                   → 시험 하나 (정답표 포함 · 선생님 화면용)
// GET  ?action=results&id=…                → 결과: 학생별 점수 · 문항별 정답률 · 정오표
// GET  ?action=sheet&id=…                  → 종이 OMR 인쇄용 (정답은 안 줌)
// POST {action:"save-exam", id?, title, num_questions, num_choices, answers, points, status, show_answers, target_teacher}
// POST {action:"set-status", id, status}   → 준비 / 진행 / 마감
// POST {action:"delete-exam", id}          → 시험과 낸 답 모두 지우기
// POST {action:"submit-for", id, student_id, answers}  → 종이로 본 학생의 답을 선생님이 넣기 (다시 넣으면 덮어씀)
// POST {action:"set-written", id, written:[{score,text,note}]}  → 이미 낸 학생의 서술형 점수 넣기·고치기 (id = 낸 답의 id)
// POST {action:"delete-submission", id}    → 한 학생의 답 지우기 (다시 보게 할 때)

import { select, insert, patch, remove, upsert, dbConfigured, DbInputError } from "../lib/db.js";
import { byRoster } from "../lib/roster.js";
import { cleanExam, grade, questionStats, writtenLines, STATUSES } from "../lib/exam.js";

const one = async (id) => (await select("exams", `id=eq.${encodeURIComponent(id)}&limit=1`))[0] || null;
// 선생님이 저장한 서술형 점수에는 '채점함' 표시를 붙입니다 (0점과 아직 안 매긴 것을 구분)
const marked = (w) => (Array.isArray(w) ? w.map((x) => ({ score: x?.score, text: x?.text, note: x?.note, graded: true })) : []);
const avg = (xs) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);

export default async function handler(req, res) {
  if (!dbConfigured()) return res.status(500).json({ error: "SUPABASE_URL / SUPABASE_SERVICE_KEY 환경변수가 없어요." });
  res.setHeader("Cache-Control", "no-store");
  try {
    const action = (req.method === "GET" ? req.query?.action : req.body?.action) || "";

    if (req.method === "GET") {
      if (action === "exams") {
        const [exams, subs] = await Promise.all([
          select("exams", "order=created_at.desc"),
          select("exam_submissions", "select=exam_id,score"),
        ]);
        return res.status(200).json({
          exams: exams.map((e) => {
            const mine = subs.filter((s) => s.exam_id === e.id);
            return {
              id: e.id, title: e.title, num_questions: e.num_questions, num_choices: e.num_choices, status: e.status,
              show_answers: e.show_answers, target_teacher: e.target_teacher, created_at: e.created_at, num_written: (e.written || []).length,
              submitted: mine.length, average: avg(mine.map((s) => Number(s.score))),
            };
          }),
        });
      }
      const id = String(req.query?.id || "");
      const exam = id ? await one(id) : null;
      if (!exam) return res.status(404).json({ error: "시험을 찾을 수 없어요. 목록을 새로 고쳐 주세요." });

      if (action === "exam") return res.status(200).json({ exam: { ...exam, written: (exam.written || []).map((w) => ({ ...w, auto_lines: writtenLines(w) })) } });

      if (action === "sheet") {
        // 인쇄용 답안지에는 정답이 필요 없습니다 — 내려주지 않습니다
        //   서술형은 이름표와 줄 수만 (모범답안은 빼고)
        const written = (exam.written || []).map((w) => ({ label: w.label, lines: writtenLines(w) }));
        return res.status(200).json({ exam: { id: exam.id, title: exam.title, num_questions: exam.num_questions, num_choices: exam.num_choices, written } });
      }

      if (action === "results") {
        const [subs, students] = await Promise.all([
          select("exam_submissions", `exam_id=eq.${exam.id}`),
          select("students", "status=eq.재원&select=id,name,student_code,grade,teacher"),
        ]);
        const bySid = new Map(subs.map((s) => [s.student_id, s]));
        // 이 시험을 볼 학생 = 재원생 (대상 선생님을 정했으면 그 선생님 학생만). 명단 순서는 등록 순서.
        const roster = byRoster(students.filter((s) => !exam.target_teacher || s.teacher === exam.target_teacher));
        const rows = roster.map((s) => {
          const sub = bySid.get(s.id);
          return {
            student_id: s.id, name: s.name, student_code: s.student_code, grade: s.grade, teacher: s.teacher,
            submission: sub ? { id: sub.id, answers: sub.answers, correct: sub.correct, score: Number(sub.score), source: sub.source, submitted_at: sub.submitted_at, written: grade(exam, sub.answers, sub.written).written } : null,
          };
        });
        const done = subs.filter((s) => roster.some((r) => r.id === s.student_id));
        const scores = done.map((s) => Number(s.score));
        return res.status(200).json({
          exam, rows,
          summary: { submitted: done.length, total: roster.length, average: avg(scores), high: scores.length ? Math.max(...scores) : null, low: scores.length ? Math.min(...scores) : null, full: grade(exam, []).full },
          questions: questionStats(exam, done),
        });
      }
      return res.status(400).json({ error: `알 수 없는 action: ${action}` });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "GET 또는 POST 로 보내주세요." });
    const b = req.body || {};

    if (action === "save-exam") {
      const { exam, error } = cleanExam(b);
      if (error) return res.status(400).json({ error });
      if (b.id) {
        const old = await one(String(b.id));
        if (!old) return res.status(404).json({ error: "시험을 찾을 수 없어요." });
        const key = (e) => JSON.stringify([e.answers, e.points, e.num_questions, e.num_choices, (e.written || []).map((w, i) => [i, Number(w.points) || 0]).filter((x) => x[1] > 0)]);
        const before = key(old);
        const saved = (await patch("exams", `id=eq.${old.id}`, exam))[0];
        // 정답표·배점·문항 수가 바뀌면 이미 낸 답을 **새 기준으로 다시 채점**합니다 (정답 오류를 고쳤을 때)
        const changed = before !== key(saved);
        let regraded = 0;
        if (changed) {
          for (const s of await select("exam_submissions", `exam_id=eq.${old.id}`)) {
            const g = grade(saved, s.answers, s.written);
            await patch("exam_submissions", `id=eq.${s.id}`, { answers: g.answers, correct: g.correct, score: g.score, written: g.written });
            regraded++;
          }
        }
        return res.status(200).json({ ok: true, exam: saved, regraded });
      }
      return res.status(200).json({ ok: true, exam: (await insert("exams", exam))[0], regraded: 0 });
    }

    if (action === "set-status") {
      if (!STATUSES.includes(b.status)) return res.status(400).json({ error: "상태는 준비 · 진행 · 마감 중 하나입니다." });
      const exam = await one(String(b.id || ""));
      if (!exam) return res.status(404).json({ error: "시험을 찾을 수 없어요." });
      if (b.status !== "준비") {
        const check = cleanExam({ ...exam, status: b.status });
        if (check.error) return res.status(400).json({ error: check.error });
      }
      return res.status(200).json({ ok: true, exam: (await patch("exams", `id=eq.${exam.id}`, { status: b.status }))[0] });
    }

    if (action === "delete-exam") {
      const exam = await one(String(b.id || ""));
      if (!exam) return res.status(404).json({ error: "이미 지워진 시험이에요." });
      await remove("exams", `id=eq.${exam.id}`);   // 낸 답은 on delete cascade 로 같이 지워집니다
      return res.status(200).json({ ok: true });
    }

    if (action === "submit-for") {
      const exam = await one(String(b.id || ""));
      if (!exam) return res.status(404).json({ error: "시험을 찾을 수 없어요." });
      const stu = (await select("students", `id=eq.${encodeURIComponent(String(b.student_id || ""))}&limit=1`))[0];
      if (!stu) return res.status(404).json({ error: "학생을 찾을 수 없어요." });
      const g = grade(exam, b.answers, marked(b.written));
      const saved = await upsert("exam_submissions", {
        exam_id: exam.id, student_id: stu.id, answers: g.answers, correct: g.correct, score: g.score, written: g.written,
        source: "선생님", submitted_at: new Date().toISOString(),
      }, "exam_id,student_id");
      return res.status(200).json({ ok: true, submission: saved[0], full: g.full });
    }

    if (action === "set-written") {
      const sub = (await select("exam_submissions", `id=eq.${encodeURIComponent(String(b.id || ""))}&limit=1`))[0];
      if (!sub) return res.status(404).json({ error: "낸 답을 찾을 수 없어요. 결과를 새로 고쳐 주세요." });
      const exam = await one(sub.exam_id);
      if (!exam) return res.status(404).json({ error: "시험을 찾을 수 없어요." });
      const g = grade(exam, sub.answers, marked(b.written));
      const saved = await patch("exam_submissions", `id=eq.${sub.id}`, { score: g.score, written: g.written });
      return res.status(200).json({ ok: true, submission: saved[0], full: g.full });
    }

    if (action === "delete-submission") {
      const id = String(b.id || "");
      if (!id) return res.status(400).json({ error: "id 필요" });
      await remove("exam_submissions", `id=eq.${encodeURIComponent(id)}`);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: `알 수 없는 action: ${action}` });
  } catch (e) {
    if (e instanceof DbInputError) return res.status(400).json({ error: e.message });
    return res.status(500).json({ error: String(e.message || e) });
  }
}
