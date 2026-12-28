// 학생앱 API — 학생이 직접 쓰는 유일한 화면(student.html)의 뒷단.
//
// 로그인은 학생DB의 **학생ID(student_code) + 출결PIN(pin)** 으로 한다.
// 2차 세미나 때부터 쓰던 값이라 수강생이 새로 만들 게 없다 (키오스크 PIN과 같은 번호).
// 세션·쿠키를 쓰지 않고 매 요청에 code/pin 을 같이 보내 서버에서 확인한다 — 구조가 단순해서
// "학생이 비밀번호를 바꾸게 해줘" 같은 수정도 클로드에게 말로 시키기 쉽다.
//
// 액션 (전부 POST):
//   {action:"login",       code, pin}                 → 학생 확인
//   {action:"home",        code, pin}                 → 오늘 과제 + 내 진도 + 최근 리포트 + 월말평가서 링크
//   {action:"toggle-task", code, pin, task_id, done}  → 과제 체크/해제
//   {action:"exams",       code, pin}                 → 지금 볼 수 있는 OMR 시험 + 내가 낸 시험
//   {action:"exam-submit", code, pin, exam_id, answers} → 답 내기 (한 번만) → 바로 채점 결과
//   {action:"exam-result", code, pin, exam_id}        → 내 결과 다시 보기
//
// ⚠️ 학생은 '자기 것'만 볼 수 있어야 한다. 아래 모든 조회에 student_id=eq.<본인> 이 붙어 있다.
//    이 조건을 빼면 다른 학생 기록이 보인다 — 수정할 때 꼭 유지할 것.

import { select, patch, insert, dbConfigured, DbInputError } from "../lib/db.js";
import { grade, writtenFull, examOverview, resultAnalysis } from "../lib/exam.js";
import { gradeWritten, MAX_IMAGE_BYTES } from "../lib/scan.js";
import { claudeConfigured } from "../lib/claude.js";
import { kstNow } from "../lib/time.js";
import { normUnit } from "../lib/progress.js";
import { CLASSES, KINDS, dayStatus, taskGroup } from "../lib/homework.js";

const RECENT_DAYS = 14; // 학생앱에 보여줄 최근 리포트 기간

function unitLabel(u) {
  const n = normUnit(u);
  if (!n) return "";
  return [n.code, n.title].filter(Boolean).join(" ");
}

// 칭찬스티커 통장 (초등 숙제 반 학생만). 표가 아직 없는 DB 에서도 홈은 그대로 열립니다.
async function passbook(stu, tasks, records) {
  if (!CLASSES.includes(stu.homework_class)) return null;
  let mine;
  try { mine = await select("stickers", `student_id=eq.${stu.id}&order=date.desc`); } catch { return null; }
  const days = [...new Set([...tasks, ...records].map((x) => x.date))];
  const on = (d) => dayStatus(tasks.filter((t) => t.date === d), records.find((r) => r.date === d), mine.filter((x) => x.date === d).map((x) => x.kind));
  const waiting = days.reduce((n, d) => { const st = on(d); return n + KINDS.filter((k) => st[k].state === "ready").length; }, 0);
  return {
    total: (stu.sticker_start || 0) + mine.length, waiting,
    recent: mine.slice(0, 6).map((x) => ({ date: x.date, kind: x.kind })),
    days: Object.fromEntries(days.map((d) => [d, on(d)])),
  };
}

// code + pin 으로 학생 1명 확인. 못 찾으면 null.
async function auth(body) {
  const code = String(body?.code || "").trim();
  const pin = String(body?.pin || "").trim();
  if (!code || !pin) return null;
  const rows = await select(
    "students",
    `student_code=eq.${encodeURIComponent(code)}&pin=eq.${encodeURIComponent(pin)}&limit=1`
  );
  const s = rows[0];
  if (!s || s.status === "퇴원") return null;
  return s;
}

export default async function handler(req, res) {
  if (!dbConfigured()) {
    return res.status(500).json({ error: "SUPABASE_URL / SUPABASE_SERVICE_KEY 환경변수가 없어요." });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "POST 로 보내주세요." });

  try {
    const action = req.body?.action || "";
    const stu = await auth(req.body);
    if (!stu) return res.status(401).json({ error: "학생ID 또는 출결번호가 맞지 않아요." });

    const now = kstNow();
    const me = { id: stu.id, name: stu.name, grade: stu.grade, teacher: stu.teacher };

    if (action === "login") {
      return res.status(200).json({ ok: true, me });
    }

    // ── 과제 체크/해제 ──
    if (action === "toggle-task") {
      const taskId = String(req.body?.task_id || "");
      const done = Boolean(req.body?.done);
      if (!taskId) return res.status(400).json({ error: "task_id 필요" });
      // ★ student_id 조건이 있어서 남의 과제는 못 바꾼다
      const updated = await patch(
        "tasks",
        `id=eq.${encodeURIComponent(taskId)}&student_id=eq.${stu.id}`,
        { done, done_at: done ? new Date().toISOString() : null }
      );
      if (!updated.length) return res.status(404).json({ error: "내 과제가 아니거나 없는 과제예요." });
      return res.status(200).json({ ok: true, task: updated[0] });
    }

    // ── 홈: 오늘 과제 + 내 진도 + 최근 리포트 + 월말평가서 ──
    if (action === "home") {
      const date = String(req.body?.date || now.date);
      const from = new Date(`${date}T00:00:00Z`);
      from.setUTCDate(from.getUTCDate() - RECENT_DAYS);
      const fromDate = from.toISOString().slice(0, 10);

      const [tasks, today, recent, reports] = await Promise.all([
        // 오늘 과제 + 아직 안 한 지난 과제(밀린 것)
        select("tasks", `student_id=eq.${stu.id}&date=lte.${date}&date=gte.${fromDate}&order=date.asc,kind.asc,created_at.asc`),
        select("daily_records", `student_id=eq.${stu.id}&date=eq.${date}`),
        select("daily_records", `student_id=eq.${stu.id}&date=lte.${date}&order=date.desc&limit=10`),
        select("monthly_reports", `student_id=eq.${stu.id}&order=month.desc&limit=6&select=month,share_token,created_at`),
      ]);

      // 진도는 오늘 행이 있으면 오늘, 없으면 가장 최근 수업 기준
      const base = today[0] || recent[0] || null;
      const progress = Object.entries(base?.progress || {}).map(([subject, u]) => ({
        subject,
        book: (base?.books || {})[subject] || (stu.books || {})[subject] || "",
        unit: unitLabel(u),
      }));

      const book = await passbook(stu, tasks, recent.filter((r) => r.date >= fromDate));
      // 매일 숙제가 나오는 반: 끝낸 지난 숙제는 접고, 「밀린 과제」는 새 숙제가 나온 뒤부터 붙입니다.
      const lastDay = tasks.reduce((m, t) => (t.date > m ? t.date : m), "");
      const doneToday = (t) => t.done_at && new Date(Date.parse(t.done_at) + 9 * 3600e3).toISOString().slice(0, 10) === now.date;
      const shown = book ? tasks.filter((t) => !t.done || t.date === lastDay || doneToday(t)) : tasks;

      return res.status(200).json({
        me,
        date,
        stickers: book,
        tasks: shown.map((t) => ({
          group: taskGroup(t.title),
          id: t.id, date: t.date, kind: t.kind, subject: t.subject,
          title: t.title, done: t.done,
          overdue: t.date < (book ? lastDay : date) && !t.done, // 지난 과제인데 아직 안 한 것
        })),
        progress,
        // 학생이 보는 리포트에는 '지적사항(note)'을 넣지 않는다 — 내부 기록이다.
        recent: recent.map((r) => ({
          date: r.date, lateness: r.lateness, attitude: r.attitude, homework: r.homework,
          voca_test: r.voca_test, voca_score: r.voca_score,
          progress: Object.entries(r.progress || {}).map(([s, u]) => `${s} ${unitLabel(u)}`).join(" · "),
        })),
        reports: reports.map((r) => ({ month: r.month, url: `/parent.html?t=${r.share_token}` })),
      });
    }

    // ── OMR 시험 ─────────────────────────────────────────────
    // ★ 정답표는 **답을 내기 전에는 절대** 내려주지 않습니다. 낸 뒤에도 선생님이
    //   「정답 공개」를 켠 시험만 정답을 보여 줍니다 (아직 안 본 친구에게 답이 퍼지지 않게).
    const mineOnly = (exam) => !exam.target_teacher || exam.target_teacher === stu.teacher;
    const resultOf = async (exam, sub) => {
      const g = grade(exam, sub.answers, sub.written);
      // 반 통계용: 이 시험을 낸 답의 번호와 점수만 읽습니다 (이름은 읽지 않고, 통계로만 내려줍니다)
      const others = await select("exam_submissions", `exam_id=eq.${exam.id}&select=answers,score`);
      const about = exam.analysis || [];
      return {
        overview: examOverview(exam),
        analysis: resultAnalysis(exam, g, others),
        // 서술형: 선생님이 채점한 점수만. 모범답안은 「정답 공개」를 켠 시험만.
        written: g.written.map((w, i) => ({
          label: w.label, score: w.score, points: Number(exam.written[i].points) || 0, graded: w.graded, ai: w.ai, text: w.text, note: w.note,
          kind: exam.written[i].kind || "", point: exam.written[i].point || "", answer: exam.show_answers ? exam.written[i].answer : null,
        }))
          .filter((w) => w.points > 0),
        exam_id: exam.id, title: exam.title, num_questions: exam.num_questions, num_choices: exam.num_choices,
        score: g.score, full: g.full, correct: g.correct, submitted_at: sub.submitted_at,
        items: g.answers.map((a, i) => ({ no: i + 1, mine: a, ok: g.marks[i], answer: exam.show_answers ? exam.answers[i] : null, kind: about[i]?.kind || "", level: about[i]?.level || "", point: about[i]?.point || "" })),
        show_answers: exam.show_answers,
      };
    };

    if (action === "exams") {
      const [exams, subs] = await Promise.all([
        select("exams", "status=neq.준비&order=created_at.desc&limit=30"),
        select("exam_submissions", `student_id=eq.${stu.id}`),
      ]);
      const bySid = new Map(subs.map((s) => [s.exam_id, s]));
      return res.status(200).json({
        exams: exams.filter(mineOnly).map((e) => {
          const sub = bySid.get(e.id);
          return {
            id: e.id, title: e.title, num_questions: e.num_questions, num_choices: e.num_choices, status: e.status,
            done: Boolean(sub), score: sub ? Number(sub.score) : null, full: sub ? grade(e, []).full : null,
            num_written: (e.written || []).filter((w) => Number(w.points) > 0).length,   // 배점 있는 서술형 수 (있으면 답안지 사진을 같이 받습니다)
          };
        // 마감된 시험은 내가 낸 것만 보입니다
        }).filter((e) => e.status === "진행" || e.done),
      });
    }

    if (action === "exam-submit" || action === "exam-result") {
      const examId = String(req.body?.exam_id || "");
      const exam = examId ? (await select("exams", `id=eq.${encodeURIComponent(examId)}&limit=1`))[0] : null;
      if (!exam || exam.status === "준비" || !mineOnly(exam)) return res.status(404).json({ error: "시험을 찾을 수 없어요." });
      // ★ student_id 조건 — 내 답만 읽습니다
      const had = (await select("exam_submissions", `exam_id=eq.${exam.id}&student_id=eq.${stu.id}&limit=1`))[0];
      if (action === "exam-result") {
        if (!had) return res.status(404).json({ error: "아직 이 시험을 보지 않았어요." });
        return res.status(200).json({ result: await resultOf(exam, had) });
      }
      if (had) return res.status(409).json({ error: "이미 답을 냈어요. 다시 봐야 하면 선생님께 말씀드리세요.", result: await resultOf(exam, had) });
      if (exam.status !== "진행") return res.status(400).json({ error: "마감된 시험이에요." });
      // 종이 답안지 사진을 같이 보냈으면 서술형을 AI 가 읽어 **가채점**합니다 (ai 표시 · 선생님이 결과 화면에서 확인·수정).
      //   AI 가 실패해도 객관식은 그대로 채점해 저장합니다.
      let wraw = [], written_note = "";
      const imgs = (Array.isArray(req.body?.images) ? req.body.images : []).slice(0, 2).map((v) => {
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(v || ""));
        return m && m[2].length * 0.75 <= MAX_IMAGE_BYTES ? { media_type: m[1], data: m[2] } : null;
      }).filter(Boolean);
      if (writtenFull(exam) > 0) {
        if (!imgs.length) written_note = "서술형은 선생님이 채점한 뒤에 점수에 들어가요.";
        else if (!claudeConfigured()) written_note = "서술형은 선생님이 채점한 뒤에 점수에 들어가요.";
        else {
          try { wraw = (await gradeWritten(exam, imgs)).map((x) => ({ score: x.score, text: x.text, note: x.note, ai: true })); written_note = "서술형 점수는 AI 가채점이에요. 선생님이 확인하면 바뀔 수 있어요."; }
          catch { written_note = "서술형은 읽지 못했어요. 선생님이 채점한 뒤에 점수에 들어가요."; }
        }
      }
      const g = grade(exam, req.body?.answers, wraw);
      const saved = await insert("exam_submissions", {
        exam_id: exam.id, student_id: stu.id, answers: g.answers, correct: g.correct, score: g.score, written: g.written, source: imgs.length ? "사진" : "학생",
      });
      return res.status(200).json({ ok: true, written_note, result: await resultOf(exam, saved[0]) });
    }

    return res.status(400).json({ error: `알 수 없는 action: ${action}` });
  } catch (e) {
    // 입력·설정 때문에 난 것은 400 — 500 이면 화면에 영어 날코드가 그대로 뜹니다
    if (e instanceof DbInputError) return res.status(400).json({ error: e.message });
    return res.status(500).json({ error: String(e.message || e) });
  }
}
