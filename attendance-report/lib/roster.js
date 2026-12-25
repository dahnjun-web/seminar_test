// 명단 순서 — 학생 목록을 **등록한 순서**로 줄 세웁니다.
//
// 왜 있나: 예전에는 목록이 전부 이름순(가나다)이었습니다. 원장님은 구글 시트 명단을
//   **등록한 순서**로 관리하시는데, 앱은 가나다순이라 둘을 나란히 놓고 대조하기가 어려웠습니다.
//
// 어떻게: 학생ID(ben01, ben02 …)는 시트에 올라온 순서대로 붙입니다. 그래서
//   **학생ID 순 = 시트 순서** 입니다. 글자 그대로 비교하면 ben100 이 ben11 앞에 오므로,
//   앞 글자(ben)와 뒤 숫자(11)를 나눠 **숫자는 숫자로** 비교합니다.
//
//   · **구글 시트 명단의 학생이 먼저**, 시트에 없는 예시(샘플)·테스트 학생은 맨 아래로 갑니다.
//     시트 명단의 학생은 학생ID 가 ROSTER_ID 형식(ben + 숫자 두 자리 이상)입니다.
//     샘플(demo01 …)이나 테스트로 만든 ben1 은 이 형식이 아니라서 아래로 내려갑니다.
//   · 학생ID 가 없는 학생은 그보다도 뒤, 이름순
//   · 퇴원해서 시트 번호가 당겨져도 학생ID 는 그대로이므로 순서는 안 바뀝니다
//
// 순서를 바꾸고 싶으면 이 파일의 rosterCompare() 한 곳만 고치면 됩니다
//   (학생 관리 · 데일리 리포트 · 선생님앱 · 월말평가서가 모두 이걸 씁니다).

// ★ 우리 학원 학생ID 형식 — 이 형식인 학생이 「구글 시트 명단」입니다 (ben01, ben02 … ben100 …).
//   학생ID 앞 글자를 바꾸면 여기도 같이 바꾸세요. 안 맞으면 그 학생은 샘플 쪽(아래)으로 내려갑니다.
const ROSTER_ID = /^ben\d{2,}$/i;

// 0 = 시트 명단 학생 · 1 = 그 밖의 학생ID(샘플·테스트) · 2 = 학생ID 없음
function group(code) {
  const c = String(code || "").trim();
  return !c ? 2 : ROSTER_ID.test(c) ? 0 : 1;
}

function parts(code) {
  const c = String(code || "").trim();
  if (!c) return null;
  const m = /^(.*?)(\d+)$/.exec(c);
  return m ? { prefix: m[1].toLowerCase(), num: Number(m[2]), raw: c } : { prefix: c.toLowerCase(), num: Infinity, raw: c };
}

export function rosterCompare(a, b) {
  const x = parts(a?.student_code), y = parts(b?.student_code);
  const byName = String(a?.name || "").localeCompare(String(b?.name || ""), "ko");
  const g = group(a?.student_code) - group(b?.student_code);
  if (g) return g;           // 시트 명단 → 샘플·테스트 → 학생ID 없음
  if (!x || !y) return byName;
  return x.prefix.localeCompare(y.prefix) || (x.num - y.num) || x.raw.localeCompare(y.raw) || byName;
}

// 원본 배열은 건드리지 않고 새 배열을 돌려줍니다.
export function byRoster(students) {
  return [...(students || [])].sort(rosterCompare);
}
