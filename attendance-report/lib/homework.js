// 초등반 숙제 쪽지를 과제로 나누고, 칭찬스티커를 셉니다. **규칙은 이 파일 한 곳.**
//
//   스티커 (원장님 기준, 2026-12-29) — 하루에 종류마다 한 장, 최대 3장
//     homework  : 그날 숙제(해석 · 문제집 …)를 다 체크
//     classcard : 그날 클래스카드 숙제를 다 체크
//     vocab     : 단어시험에서 VOCAB_MISS 개 이하로 틀림
//   조건이 맞아도 저절로 붙지 않습니다. 선생님이 stickers.html 에서 승인해야 붙습니다.

import crypto from "node:crypto";

export const KINDS = ["homework", "classcard", "vocab"];
export const CLASSES = ["Dream", "Bridge"];
export const VOCAB_MISS = 2;

// 클래스카드에서 하는 활동인가. 「Grammar 2 4과 단어 암기, 리콜, 테스트」 처럼
//   '클래스카드' 라는 말 없이 활동 이름만 적는 날이 있어 활동 이름도 봅니다.
export function taskGroup(title) {
  return /클래스\s*카드|리콜|스피킹|class\s*card/i.test(String(title || "")) ? "classcard" : "homework";
}

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export { isDate };

// 쪽지 첫 줄의 「12/21」 → 날짜. 해는 보낸 날과 가장 가까운 해 (12/31 에 보낸 1/2 숙제)
function headDate(line, sent) {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})/.exec(line);
  if (!m) return null;
  const y = Number(sent.slice(0, 4)), t = Date.parse(sent);
  return [y - 1, y, y + 1]
    .map((yy) => `${yy}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`).filter(isDate)
    .sort((a, b) => Math.abs(Date.parse(a) - t) - Math.abs(Date.parse(b) - t))[0] || null;
}

function subjectOf(head) {
  if (/리딩|독해|reading/i.test(head)) return "리딩";
  if (/문법|grammar/i.test(head)) return "문법";
  if (/듣기|리스닝|listening/i.test(head)) return "듣기";
  if (/단어|보카|voca/i.test(head)) return "단어";
  return null;
}

// 쪽지 한 통 → { date, subject, items:[…] }. 숙제 쪽지(「M/D」로 시작)가 아니면 null
export function parseMessage(text, sent) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!lines.length || !isDate(sent)) return null;
  const date = headDate(lines[0], sent);
  if (!date) return null;
  const numbered = /^\d{1,2}\s*[.,)]\s*(?=\S)/;
  const rest = lines.slice(1), hasNo = rest.some((l) => numbered.test(l)), items = [];
  for (const l of rest) {
    if (numbered.test(l)) items.push(l.replace(numbered, ""));
    else if (!hasNo) items.push(l.replace(/^[-•·*]\s*/, ""));   // 번호 없이 쓴 날은 한 줄이 한 가지
    else if (items.length) items[items.length - 1] += " " + l;  // 번호 아래에 이어 쓴 줄
  }
  return { date, subject: subjectOf(lines[0]), items: items.filter(Boolean).map((s) => s.slice(0, 300)) };
}

export const messageKey = (cls, date, text) =>
  crypto.createHash("sha256").update([cls, date, String(text).replace(/\s+/g, "")].join("|")).digest("hex").slice(0, 24);

// 「18/20」 → 틀린 개수 2. 만점을 모르면 null
export function vocabWrong(score) {
  const m = /(\d+)\s*\/\s*(\d+)/.exec(String(score || ""));
  return m && Number(m[2]) > 0 && Number(m[1]) <= Number(m[2]) ? Number(m[2]) - Number(m[1]) : null;
}

// 한 학생의 하루 → 종류마다 { state, done, total }
//   approved 붙음 · ready 승인 기다림 · doing 하는 중 · none 그날 없음 · miss 단어시험 기준 미달
export function dayStatus(tasks, record, approvedKinds) {
  const out = {};
  for (const k of ["homework", "classcard"]) {
    const list = tasks.filter((t) => t.kind === "집" && taskGroup(t.title) === k);
    const done = list.filter((t) => t.done).length;
    out[k] = { done, total: list.length, state: !list.length ? "none" : done === list.length ? "ready" : "doing" };
  }
  const score = String(record?.voca_score || "").trim(), wrong = vocabWrong(score);
  out.vocab = { score, wrong, state: wrong === null ? "none" : wrong <= VOCAB_MISS ? "ready" : "miss" };
  for (const k of approvedKinds) if (out[k]) out[k].state = "approved";
  return out;
}

export function shiftDate(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// 그날 수업 시각 「15:20」. 그날 수업이 없으면(화·주말 · 다른 날 승인할 때) 평소 제일 이른 시각
const timesOf = (schedule) => Object.values(schedule || {}).map((v) => String(v || "").trim()).filter((v) => /^\d{1,2}:\d{2}$/.test(v)).map((v) => v.padStart(5, "0")).sort();
export function classTime(schedule, date) {
  const day = "일월화수목금토"[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return timesOf({ x: (schedule || {})[day] })[0] || timesOf(schedule)[0] || "";
}

// 반 순서: 수업이 이른 반부터. 반의 시각은 그 반에서 **가장 많은** 시각입니다 (한 명만 먼저 와도 반 시각은 그대로)
//   times: [{ homework_class, time }] → [{ name, time }]
export function classOrder(times) {
  return CLASSES.map((name, i) => {
    const n = {};
    for (const t of times) if (t.homework_class === name && t.time) n[t.time] = (n[t.time] || 0) + 1;
    return { name, i, time: Object.keys(n).sort((a, b) => n[b] - n[a] || a.localeCompare(b))[0] || "" };
  }).sort((a, b) => (a.time || "99").localeCompare(b.time || "99") || a.i - b.i).map(({ name, time }) => ({ name, time }));
}

// 선생님앱 학생 목록의 묶음 — 수업이 이른 묶음부터, 그 안에서 일찍 오는 학생부터.
//   반 이름이 있는 학생(Dream · Bridge)은 반으로, 나머지는 앱에 반 이름이 없으므로 **수업 시각**으로 묶습니다.
//   students 의 원래 순서(명단 순서)는 같은 시각 안에서 그대로 지킵니다.
//   → [{ name, time, grades, students: [{ id, time }] }]   name 이 비면 시각으로 묶인 것
export function classGroups(students, date) {
  const timed = students.map((s) => ({ s, cls: CLASSES.includes(s.homework_class) ? s.homework_class : "", time: classTime(s.schedule, date) }));
  const classAt = Object.fromEntries(classOrder(timed.map((t) => ({ homework_class: t.cls, time: t.time }))).map((c) => [c.name, c.time]));
  const groups = new Map();
  for (const t of timed) {
    const time = t.cls ? classAt[t.cls] : t.time, key = t.cls || `@${time}`;
    if (!groups.has(key)) groups.set(key, { name: t.cls, time, list: [] });
    groups.get(key).list.push(t);
  }
  const late = (time) => time || "99";   // 시각이 없는 학생은 맨 아래
  return [...groups.values()].sort((a, b) => late(a.time).localeCompare(late(b.time))).map((g) => ({
    name: g.name, time: g.time,
    grades: [...new Set(g.list.map((t) => t.s.grade).filter(Boolean))].sort((a, b) => "초중고".indexOf(a[0]) - "초중고".indexOf(b[0]) || a.localeCompare(b)),
    students: g.list.sort((a, b) => late(a.time).localeCompare(late(b.time))).map((t) => ({ id: t.s.id, time: t.time })),
  }));
}
