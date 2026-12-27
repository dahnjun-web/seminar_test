// 문자 보내기 규칙 — 화면(sms.html)과 서버(api/sms.js)가 같이 씁니다. 글자 수·학생 정보 넣기는 여기 한 곳만 고치세요.
// 브라우저에서도 불러 쓰므로 비밀값이나 서버 전용 코드를 넣지 않습니다.

// 솔라피 기준: 단문은 90byte 까지, 넘으면 장문(2000byte 까지). 사진을 붙이면 사진 문자(MMS)
export const LIMIT = { SMS: 90, LMS: 2000, MMS: 2000, ATA: 1000 };   // ATA(알림톡)만 byte 가 아니라 글자 수
// 붙일 수 있는 사진: JPG 한 장, 200KB 까지 (솔라피 문서의 MMS 제한)
export const IMAGE = { types: ["image/jpeg"], maxBytes: 200 * 1024, maxW: 1500, maxH: 1440, maxOriginal: 30 * 1024 * 1024 };   // 화면이 고른 사진을 이 크기의 JPG 로 줄여서 올립니다

// 글에 넣을 수 있는 학생 정보. key 는 [[이름]] 처럼 글에 쓰는 말, from 은 학생 자료의 칸 이름
export const FIELDS = [
  { key: "이름", from: "name", group: "학생" },
  { key: "학교", from: "school", group: "학생" },
  { key: "학년", from: "grade", group: "학생" },
  { key: "학생ID", from: "code", group: "학생" },
  { key: "선생님", from: "teacher", group: "학생" },
  // 아래는 그 학생의 오늘 데일리 리포트에서 가져옵니다 (오늘 기록이 없으면 빈칸)
  { key: "날짜", from: "date", group: "오늘 수업" },
  { key: "출결", from: "lateness", group: "오늘 수업" },
  { key: "태도", from: "attitude", group: "오늘 수업" },
  { key: "과제", from: "homework", group: "오늘 수업" },
  { key: "단어점수", from: "voca_score", group: "오늘 수업" },
];

// 한글 2, 영문·숫자·줄바꿈 1 로 셉니다 (통신사 기준과 한두 byte 다를 수 있습니다)
export function byteLen(text) {
  let n = 0;
  for (const ch of String(text || "")) n += ch.codePointAt(0) <= 0x7f ? 1 : 2;
  return n;
}

export function kindOf(text, hasImage) {
  if (hasImage) return "MMS";
  return byteLen(text) > LIMIT.SMS ? "LMS" : "SMS";
}
export const KIND_NAME = { SMS: "단문", LMS: "장문", MMS: "사진", ATA: "알림톡" };

// 문자로 못 보내는 글자(이모지 등)를 찾아 돌려줍니다. 완벽하지는 않고 흔한 것만 잡습니다.
// 문자(SMS·LMS·MMS)는 통신사 규격(한글 완성형)에 있는 글자만 갑니다. 😀 같은 그림 이모티콘은 받는 쪽에서 깨지므로 막습니다.
// 아래는 문자에서도 그대로 보이는 기호 — 화면의 「문자용 이모티콘」 버튼이 이것을 씁니다.
export const SMS_SYMBOLS = ["★", "☆", "♥", "♡", "♣", "♠", "♪", "♬", "☎", "☞", "☜", "◆", "■", "●", "▶", "◀", "▲", "▼", "→", "※", "^^", "^_^", "(^o^)", "ㅎㅎ", "ㅠㅠ", ":)"];
// 알림톡은 그림 이모티콘도 됩니다 (알림톡 칸에 넣는 용도)
export const KAKAO_EMOJI = ["😊", "😄", "👍", "🙏", "❤️", "🎉", "👏", "📚", "✏️", "📢", "⭐", "✅", "⏰", "📅"];
const SMS_OK = new Set("★☆☎☏☜☞♀♂♠♡♣♤♥♧♨♩♪♬♭⌒");
export function badChars(text) {
  const found = [];
  for (const ch of String(text || "")) {
    const c = ch.codePointAt(0);
    const bad = c > 0xffff || c === 0xfe0f || c === 0x200d || ((c >= 0x2300 && c <= 0x23ff) || (c >= 0x2600 && c <= 0x27bf) || (c >= 0x2b00 && c <= 0x2bff)) && !SMS_OK.has(ch);
    if (bad && c !== 0xfe0f && c !== 0x200d && !found.includes(ch)) found.push(ch);
  }
  return found;
}

// [[이름]] 같은 자리에 학생 정보를 넣습니다. student 가 없으면(번호를 직접 넣은 경우) 빈칸이 들어갑니다.
// empty: 값이 비어 빈칸이 된 정보, unknown: 모르는 이름의 [[ ]]
export function render(body, student) {
  const empty = [], unknown = [];
  const text = String(body || "").replace(/\[\[([^\[\]]+)\]\]/g, (all, raw) => {
    const f = FIELDS.find((x) => x.key === raw.trim());
    if (!f) { if (!unknown.includes(raw)) unknown.push(raw); return all; }
    const v = student && student[f.from] != null ? String(student[f.from]).trim() : "";
    if (!v && !empty.includes(f.key)) empty.push(f.key);
    return v;
  });
  return { text, empty, unknown };
}

// 휴대전화 번호만 받습니다. 맞으면 숫자만, 아니면 빈 글자
export function normPhone(value) {
  const d = String(value || "").replace(/[^0-9]/g, "");
  return /^01[016789][0-9]{7,8}$/.test(d) ? d : "";
}
export function fmtPhone(digits) {
  const d = String(digits || "");
  if (d.length === 11) return d.slice(0, 3) + "-" + d.slice(3, 7) + "-" + d.slice(7);
  if (d.length === 10) return d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6);
  return d;
}
// 예시: "010-0000-0001, 01000000002" 처럼 여러 개를 한 번에 넣은 글을 나눕니다
export function splitPhones(value) {
  const ok = [], bad = [];
  for (const part of String(value || "").split(/[\s,;\/]+/)) {
    if (!part) continue;
    const d = normPhone(part);
    if (!d) bad.push(part); else if (!ok.includes(d)) ok.push(d);
  }
  return { ok, bad };
}

// 광고 문자: 글머리에 (광고), 끝에 무료 수신거부 번호
export function withAd(text, optout) {
  return "(광고) " + String(text || "").trim() + "\n무료수신거부 " + String(optout || "").trim();
}
// 밤 9시 ~ 아침 8시(한국 시간)에는 광고 문자를 보낼 수 없습니다
export function isNight(date) {
  const h = (new Date(date).getUTCHours() + 9) % 24;
  return h >= 21 || h < 8;
}

// 솔라피가 알려준 상태 코드를 우리 말로: 4000 = 받음, 2000·3000 = 아직 기다리는 중, 나머지 = 실패
export function statusOf(code) {
  const c = String(code || "");
  if (c === "4000") return "sent";
  if (c === "2000" || c === "3000" || c === "") return "pending";
  return "failed";
}
