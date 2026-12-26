// OMR 시험의 규칙 한 곳 — 정답표 다듬기 · 채점 · 문항별 통계.
//   선생님 API(api/exam.js)와 학생 API(api/student.js)가 **같은 채점**을 쓰도록 여기에 둡니다.
//
// 답은 전부 **1부터 시작하는 번호**입니다 (① = 1). 안 고른 문항은 0.
// 배점을 안 넣으면 모든 문항이 같은 점수이고 만점은 100점입니다.

export const MAX_QUESTIONS = 100;   // 한 시험의 문항 수 상한
export const MAX_WRITTEN = 30;      // 서술형 문항 수 상한
// 문항 유형. 사진으로 시험을 만들 때 AI 가 문항마다 하나를 붙이고, 학생앱이 유형별 정답률로 묶어 보여 줍니다.
export const KINDS = ["주제·제목·요지", "빈칸", "어법", "어휘", "순서", "문장 삽입", "무관한 문장", "내용 일치", "지칭·함의", "요약", "대화·기능", "문법", "영작", "듣기", "기타"];
// 문항 하나의 분석 {kind, level, point} 를 다듬는다. 목록에 없는 유형은 '기타', 유형이 없으면 전부 빈 값.
export function cleanAbout(q) {
  const kind = String(q?.kind || "").trim();
  if (!kind) return { kind: "", level: "", point: "" };
  return {
    kind: KINDS.includes(kind) ? kind : "기타",
    level: ["상", "중", "하"].includes(q?.level) ? q.level : "",
    point: String(q?.point || "").replace(/\s+/g, " ").trim().slice(0, 40),
  };
}
export const STATUSES = ["준비", "진행", "마감"];   // 준비 = 학생에게 안 보임 · 진행 = 응시 가능 · 마감 = 더 못 냄

// "31425 2413…" 처럼 붙여넣은 글이나 배열을 → [3,1,4,2,5,…] 로. 숫자 아닌 글자는 버립니다.
export function parseAnswers(v) {
  if (Array.isArray(v)) return v.map((x) => Number(x) || 0);
  return String(v || "").replace(/[^0-9]/g, "").split("").map(Number);
}

// 시험 입력을 저장할 꼴로 다듬는다. 잘못이 있으면 { error } 로 돌려준다 (한국어).
export function cleanExam(b) {
  const title = String(b?.title || "").trim().slice(0, 80);
  if (!title) return { error: "시험 이름을 적어 주세요." };
  const n = Math.floor(Number(b?.num_questions));
  if (!(n >= 1 && n <= MAX_QUESTIONS)) return { error: `문항 수는 1~${MAX_QUESTIONS} 사이로 넣어 주세요.` };
  const choices = Math.floor(Number(b?.num_choices || 5));
  if (!(choices >= 2 && choices <= 5)) return { error: "선택지 수는 2~5 사이로 넣어 주세요." };
  const answers = parseAnswers(b?.answers).slice(0, n);
  while (answers.length < n) answers.push(0);
  const 빈칸 = answers.map((a, i) => (a >= 1 && a <= choices ? 0 : i + 1)).filter(Boolean);
  const status = STATUSES.includes(b?.status) ? b.status : "준비";
  // 정답이 덜 들어간 시험을 열면 그 문항은 전원 오답이 됩니다 — 열기 전에 막습니다
  if (status !== "준비" && 빈칸.length) return { error: `정답이 비었거나 범위를 벗어난 문항이 있습니다: ${빈칸.slice(0, 10).join(", ")}번${빈칸.length > 10 ? " …" : ""}` };
  let points = Array.isArray(b?.points) ? b.points.map((x) => Number(x) || 0).slice(0, n) : [];
  if (points.length && (points.length !== n || points.some((p) => p <= 0))) return { error: "배점은 문항 수만큼, 모두 0보다 크게 넣어 주세요. 비워 두면 100점 만점으로 고르게 나눕니다." };
  // 서술형: 이름표(예: 서답형 1) · 모범답안 · 답안지에 줄 칸 수(0 = 답 길이에 맞춰 자동). 자동 채점하지 않습니다.
  const written = (Array.isArray(b?.written) ? b.written : []).map((w) => ({
    label: String(w?.label || "").replace(/\s+/g, " ").trim().slice(0, 20),
    answer: String(w?.answer || "").replace(/\s+/g, " ").trim().slice(0, 600),
    lines: Math.min(6, Math.max(0, Math.floor(Number(w?.lines)) || 0)),
    points: half(Math.min(100, Math.max(0, Number(w?.points) || 0))),   // 배점. 0 이면 점수에 넣지 않습니다
    ...cleanAbout(w),
  })).filter((w) => w.label || w.answer);
  // 문항 분석: 객관식 문항 수만큼. 없으면 빈 배열 (학생앱은 유형별 분석 없이 점수만 보여 줍니다)
  let analysis = Array.isArray(b?.analysis) ? b.analysis.slice(0, n).map(cleanAbout) : [];
  while (analysis.length && analysis.length < n) analysis.push(cleanAbout(null));
  if (!analysis.some((a) => a.kind)) analysis = [];
  if (written.length > MAX_WRITTEN) return { error: `서술형은 ${MAX_WRITTEN}문항까지 넣을 수 있습니다.` };
  written.forEach((w, i) => { if (!w.label) w.label = `서술형 ${i + 1}`; });
  // 객관식 배점을 따로 안 넣었으면 만점은 100점 — 서술형 배점을 뺀 나머지를 객관식이 고르게 나눠 갖습니다
  if (!points.length && writtenFull({ written }) >= 100) return { error: "서술형 배점의 합은 100점보다 작아야 합니다. (나머지가 객관식 점수입니다)" };
  return {
    exam: {
      title, num_questions: n, num_choices: choices, answers, points, status, written, analysis,
      show_answers: Boolean(b?.show_answers),
      target_teacher: String(b?.target_teacher || "").trim() || null,
    },
  };
}

const half = (x) => Math.round(x * 2) / 2;   // 서술형 점수는 0.5점 단위
export const writtenFull = (exam) => (exam?.written || []).reduce((s, w) => s + (Number(w.points) || 0), 0);

// 채점. marks[i] = true(맞음) / false(틀림 · 안 고름).
//   wraw = 서술형 점수 [{score, text, note, graded}] (선생님이 넣거나, 사진을 AI 가 읽어 제안한 것을 선생님이 확인한 값).
//   객관식 배점이 없으면: 만점 100 = 서술형 배점 합 + 객관식(나머지를 고르게).
export function grade(exam, raw, wraw) {
  const n = exam.num_questions, key = exam.answers || [], pts = exam.points || [];
  const answers = parseAnswersArray(raw, n, exam.num_choices);
  const marks = answers.map((a, i) => a !== 0 && a === key[i]);
  const correct = marks.filter(Boolean).length;
  let score, full;
  const wfull = writtenFull(exam), prev = Array.isArray(wraw) ? wraw : [];
  const written = (exam.written || []).map((w, i) => {
    const x = prev[i] || {}, max = Number(w.points) || 0;
    return {
      label: w.label, score: Math.min(max, Math.max(0, half(Number(x.score) || 0))),
      text: String(x.text || "").slice(0, 400), note: String(x.note || "").slice(0, 200), graded: Boolean(x.graded),
      ai: Boolean(x.ai) && !x.graded,   // AI 가 매긴 가채점 (선생님이 저장하면 graded 로 바뀜)
    };
  });
  const wscore = written.reduce((s, w) => s + w.score, 0);
  if (pts.length === n) {
    full = pts.reduce((s, p) => s + p, 0) + wfull;
    score = marks.reduce((s, ok, i) => s + (ok ? pts[i] : 0), 0) + wscore;
  } else {
    full = 100;
    score = (correct / n) * (100 - wfull) + wscore;
  }
  const r1 = (x) => Math.round(x * 10) / 10;
  return { answers, marks, correct, score: r1(score), full: r1(full), written, written_score: wscore, written_full: wfull };
}

// 학생이 낸 답: 배열이어야 하고, 범위를 벗어난 값은 '안 고름(0)' 으로 봅니다.
function parseAnswersArray(raw, n, choices) {
  const a = Array.isArray(raw) ? raw : [];
  return Array.from({ length: n }, (_, i) => {
    const v = Math.floor(Number(a[i]));
    return v >= 1 && v <= choices ? v : 0;
  });
}

// 문항별 통계 — 정답률과, 가장 많이 고른 오답.
export function questionStats(exam, submissions) {
  const n = exam.num_questions, key = exam.answers || [];
  return Array.from({ length: n }, (_, i) => {
    const picks = {};
    let right = 0;
    for (const s of submissions) {
      const a = (s.answers || [])[i] || 0;
      if (a === key[i]) right++;
      else picks[a] = (picks[a] || 0) + 1;
    }
    const top = Object.entries(picks).sort((x, y) => y[1] - x[1])[0];
    return {
      no: i + 1, answer: key[i],
      rate: submissions.length ? Math.round((right / submissions.length) * 100) : null,
      top_wrong: top ? { choice: Number(top[0]), count: top[1] } : null,
    };
  });
}

// 종이 답안지에서 서술형 한 문항에 줄 줄 수. 선생님이 정했으면 그대로, 아니면 모범답안 길이에 맞춥니다.
export function writtenLines(w) {
  if (w?.lines >= 1) return Math.min(6, w.lines);
  const len = String(w?.answer || "").length;
  return len === 0 ? 2 : len <= 30 ? 1 : len <= 90 ? 2 : len <= 180 ? 3 : 4;
}

// ── 학생앱의 분석 ─────────────────────────────────────────
// 시험지 분석: 유형별 문항 수 · 난이도별 문항 수 (문항 분석이 있는 시험만)
export function examOverview(exam) {
  const a = exam.analysis || [];
  if (!a.length) return null;
  const count = (key, order) => {
    const m = new Map();
    for (const x of a) if (x[key]) m.set(x[key], (m.get(x[key]) || 0) + 1);
    return [...m.entries()].map(([name, n]) => ({ name, n })).sort((x, y) => (order ? order.indexOf(x.name) - order.indexOf(y.name) : y.n - x.n));
  };
  return { kinds: count("kind"), levels: count("level", ["상", "중", "하"]) };
}

// 결과 분석: 내 유형별 정답률 · 약한 유형 · 반 평균과 문항별 반 정답률.
//   others = 이 시험을 낸 모든 답 (반 통계용). 3명보다 적으면 반 통계를 내지 않습니다 — 친구 한 명의 답이 드러나지 않게.
export const MIN_CLASS = 3;
export function resultAnalysis(exam, g, others) {
  const a = exam.analysis || [], byKind = new Map();
  g.marks.forEach((ok, i) => {
    const k = a[i]?.kind; if (!k) return;
    const x = byKind.get(k) || { kind: k, total: 0, correct: 0 };
    x.total++; if (ok) x.correct++;
    byKind.set(k, x);
  });
  const kinds = [...byKind.values()].map((x) => ({ ...x, rate: Math.round((x.correct / x.total) * 100) })).sort((x, y) => x.rate - y.rate || y.total - x.total);
  const cls = others.length >= MIN_CLASS ? questionStats(exam, others) : null;
  const scores = others.map((s) => Number(s.score));
  return {
    kinds,
    weak: kinds.filter((k) => k.rate < 60).map((k) => k.kind).slice(0, 3),
    strong: kinds.filter((k) => k.rate === 100 && k.total >= 2).map((k) => k.kind).slice(0, 3),
    class: cls ? { count: others.length, average: Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 10) / 10, rates: cls.map((q) => q.rate) } : null,
    // 반의 70% 이상이 맞혔는데 나는 틀린 문항 = 먼저 다시 볼 문항
    should_have: cls ? g.marks.map((ok, i) => (!ok && cls[i].rate >= 70 ? i + 1 : 0)).filter(Boolean) : [],
  };
}
