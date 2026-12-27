// 문자 보내기의 서버 쪽 규칙 — 받는 사람별 글 만들기와 보내기 전 검사.
// 글자 수·학생 정보 넣기 같은 기본 규칙은 화면과 같이 쓰는 ../sms-rules.js 에 있습니다 (여기서 다시 내보냅니다).
import * as R from "../sms-rules.js";
export * from "../sms-rules.js";

// 글에 "오늘 수업" 정보([[출결]] 등)가 들어 있나 — 있으면 오늘 데일리 리포트를 읽어야 합니다
export function needsToday(body) {
  return R.FIELDS.some((f) => f.group === "오늘 수업" && String(body || "").includes("[[" + f.key + "]]"));
}

// 받는 사람마다 실제로 나갈 글을 만듭니다.
//   students: 고른 학생들 [{ id, name, code, school, grade, teacher, phone(숫자만), …오늘 수업 정보 }]
//   phones:   직접 넣은 번호들
// 돌려주는 것: { items: [{ target_type, student_id, label, phone, text, bytes, kind, warn[] }], dropped(같은 번호라 뺀 건수) }
export function buildItems({ body, isAd, imageId, dedupe, students, selfStudents, phones, optout }) {
  const items = [], seen = new Set();
  let dropped = 0;
  const add = (target_type, student, label, phone) => {
    if (dedupe && seen.has(phone)) { dropped++; return; }
    seen.add(phone);
    const r = R.render(body, student), warn = [];
    const text = isAd ? R.withAd(r.text, optout) : r.text;
    if (r.empty.length) warn.push("빈칸으로 들어간 정보: " + r.empty.join(", ") + ".");
    if (r.unknown.length) warn.push("모르는 정보 이름: " + r.unknown.map((x) => "[[" + x + "]]").join(", ") + ".");
    const bad = R.badChars(text);
    if (bad.length) warn.push("문자로 보낼 수 없는 글자: " + bad.join(" ") + ".");
    items.push({ target_type, student_id: student ? student.id : null, label, phone, text, bytes: R.byteLen(text), kind: R.kindOf(text, !!imageId), warn });
  };
  for (const s of students || []) if (s.phone) add("guardian", s, s.name + " · 보호자", s.phone);
  for (const s of selfStudents || []) if (s.studentPhone) add("student", s, s.name + " · 학생", s.studentPhone);   // 학생 본인 번호
  for (const p of phones || []) { const d = R.normPhone(p); if (d) add("manual", null, "직접 넣음", d); }
  return { items, dropped };
}

export function countKinds(items) {
  const c = { total: 0 };
  for (const i of items) { c[i.kind] = (c[i.kind] || 0) + 1; c.total++; }
  return c;
}

// 보내기 전 검사. 문제가 없으면 "" , 있으면 화면이 아는 코드
export function checkSend({ body, items, mode, at, isAd, optout, now }) {
  if (!String(body || "").trim()) return "no_body";
  if (!items.length) return "no_recipients";
  if (items.some((i) => i.bytes > R.LIMIT.LMS)) return "too_long";
  if (items.some((i) => R.badChars(i.text).length)) return "bad_char";
  if (mode !== "direct" && mode !== "reserve") return "bad_request";
  if (mode === "reserve" && !(new Date(at) > new Date(now || Date.now()))) return "past";
  if (isAd && !String(optout || "").trim()) return "no_optout";
  if (isAd && R.isNight(mode === "reserve" ? at : now || new Date())) return "night_ad";
  return "";
}

// ── 카톡 알림톡 ── 틀(tpl)의 문장은 못 바꾸고, #{칸} 에 들어갈 값만 사람마다 만듭니다.
//   tpl:  { id, name, content, variables: ["학생이름", …] }
//   vars: { 학생이름: "[[이름]]", 날짜: "12/27" } — 값에는 글을 그대로 쓰거나 [[학생 정보]] 를 넣을 수 있음
export function buildKakaoItems({ tpl, vars, dedupe, students, selfStudents, phones }) {
  const items = [], seen = new Set();
  let dropped = 0;
  const add = (target_type, student, label, phone) => {
    if (dedupe && seen.has(phone)) { dropped++; return; }
    seen.add(phone);
    const kakaoVars = {}, blank = [], lines = [];
    let text = tpl.content || "";
    for (const name of tpl.variables) {
      const value = R.render(String((vars || {})[name] || ""), student).text.trim();
      if (!value) blank.push(name);
      kakaoVars["#{" + name + "}"] = value;
      text = text.split("#{" + name + "}").join(value);
      lines.push(name + ": " + value);
    }
    if (!tpl.content) text = "[" + tpl.name + "]\n" + lines.join("\n");   // 틀의 문장을 못 받아 온 경우: 칸에 들어갈 값만 보여 줍니다
    const warn = blank.length ? ["비어 있는 칸: " + blank.join(", ") + ". 알림톡은 빈칸이 있으면 보낼 수 없습니다."] : [];
    items.push({ target_type, student_id: student ? student.id : null, label, phone, text, bytes: [...text].length, kind: "ATA", warn, kakaoVars, blank: blank.length > 0 });
  };
  for (const s of students || []) if (s.phone) add("guardian", s, s.name + " · 보호자", s.phone);
  for (const s of selfStudents || []) if (s.studentPhone) add("student", s, s.name + " · 학생", s.studentPhone);   // 학생 본인 번호
  for (const p of phones || []) { const d = R.normPhone(p); if (d) add("manual", null, "직접 넣음", d); }
  return { items, dropped };
}

export function checkKakao({ items, mode, at, now }) {
  if (!items.length) return "no_recipients";
  if (items.some((i) => i.blank)) return "kakao_empty";
  if (items.some((i) => i.bytes > R.LIMIT.ATA)) return "too_long";
  if (mode === "reserve" && !(new Date(at) > new Date(now || Date.now()))) return "past";
  return "";
}
