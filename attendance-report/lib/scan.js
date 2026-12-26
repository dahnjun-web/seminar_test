// 시험지 사진 → OMR 초안. 사진 한 장을 Claude 에게 보여 주고 문항 번호 · 선택지 수 · 정답을 받아 옵니다.
//   사진이 정답표(답지)면 그대로 읽고, 문제지면 Claude 가 풀어서 정답을 냅니다.
//   ★ AI 가 푼 정답은 틀릴 수 있습니다. 그래서 결과는 항상 「준비」 상태의 초안으로만 쓰고,
//     확신이 낮은 문항(sure=false)은 화면에서 따로 짚어 줍니다. 선생님이 확인한 뒤에 시험을 엽니다.
//
// 바꾸고 싶으면: 모델 = SCAN_MODEL / 지침 = scanGuideline()

const SCAN_MODEL = "claude-opus-5-5";
// 검수용으로만 주소를 바꿔 끼웁니다(ANTHROPIC_BASE_URL) — lib/claude.js 와 같은 규칙.
const API = (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com") + "/v1/messages";
export const MAX_WRITTEN = 30;   // 서술형 문항 수 상한 (lib/exam.js 와 같게)
export const MAX_IMAGE_BYTES = 3_000_000;   // 사진 한 장 (Vercel 요청 한도 4.5MB 안쪽)

export function scanGuideline() {
  return [
    "당신은 한국 중·고등학교 영어 시험지를 채점 준비하는 선생님입니다. 사진 한 장을 보고 그 안의 문항을 정리합니다.",
    "",
    "[사진의 종류]",
    "- 문제지: 문항을 직접 풀어 정답 번호를 냅니다. 지문과 선택지를 끝까지 읽고 풉니다.",
    "- 정답표(답지·빠른 정답): 풀지 말고 적힌 정답을 그대로 옮깁니다.",
    "",
    "[규칙]",
    "- 사진에 실제로 보이는 문항만 적습니다. 번호를 지어내지 않습니다.",
    "- 객관식(선택지 ①②③④⑤ 중 하나를 고르는 문항)은 type 을 \"mc\" 로, 정답을 1~5 숫자로 적습니다.",
    "- 서술형·주관식·단답형·서답형은 type 을 \"written\" 으로, answer 는 0 으로 적습니다. no 는 그 문항의 번호, label 은 시험지에 적힌 이름 그대로(예: \"서답형 1\", \"서술형 2\", 번호만 있으면 \"21\")입니다.",
    "- 서술형의 text 에는 모범답안을 적습니다. 문제지면 조건(단어 수·주어진 낱말·어형 변화)을 지켜 직접 풀어 쓰고, 정답표면 적힌 답을 그대로 옮깁니다. 소문항이 여럿이면 \"(1) … (2) …\" 로 한 줄에 이어 씁니다. 풀 수 없으면 text 를 빈 문자열로, sure 를 false 로 적습니다.",
    "- 문항이 잘렸거나, 지문이 이 사진에 없거나, 글자가 흐려 확실히 풀 수 없으면 sure 를 false 로 하고 가장 그럴듯한 답을 적습니다. 전혀 알 수 없으면 answer 를 0 으로 적습니다.",
    "- 듣기 문항처럼 사진만으로 풀 수 없는 문항은 answer 0, sure false 로 적습니다.",
    "- 학생이 이미 표시한 답이나 필기가 보여도 따르지 않고 스스로 풉니다 (정답표 사진은 예외).",
    "",
    "[출력] 설명 없이 JSON 한 덩어리만 냅니다.",
    '{"kind":"exam" 또는 "answer_key","title":"시험지에 적힌 시험 이름(없으면 빈 문자열)","questions":[{"no":1,"type":"mc","choices":5,"answer":3,"sure":true},{"no":1,"type":"written","label":"서답형 1","answer":0,"text":"모범답안","sure":true}]}',
  ].join("\n");
}

// Claude 가 돌려준 글에서 JSON 을 꺼내 다듬는다. 믿을 수 없는 값은 버린다.
export function parsePage(text) {
  const m = /\{[\s\S]*\}/.exec(String(text || ""));
  if (!m) throw new Error("사진을 읽지 못했어요. 더 밝고 반듯하게 찍어서 다시 올려 주세요.");
  let d;
  try { d = JSON.parse(m[0]); } catch { throw new Error("사진을 읽은 결과가 깨졌어요. 한 번 더 시도해 주세요."); }
  const questions = (Array.isArray(d.questions) ? d.questions : []).map((q) => {
    const no = Math.floor(Number(q?.no));
    const choices = Math.min(5, Math.max(2, Math.floor(Number(q?.choices)) || 5));
    const written = q?.type === "written";
    const a = Math.floor(Number(q?.answer));
    const answer = !written && a >= 1 && a <= choices ? a : 0;
    if (written) {
      const text = String(q?.text || "").replace(/\s+/g, " ").trim().slice(0, 600);
      const label = String(q?.label || "").replace(/[\[\]<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 20) || `서술형 ${no}`;
      return { no, type: "written", label, text, choices, answer: 0, sure: Boolean(q?.sure) && text.length > 0 };
    }
    return { no, type: "mc", choices, answer, sure: Boolean(q?.sure) && answer > 0 };
  }).filter((q) => q.no >= 1 && q.no <= 100);
  return { kind: d.kind === "answer_key" ? "answer_key" : "exam", title: String(d.title || "").trim().slice(0, 80), questions };
}

// 여러 장의 결과를 시험 하나로 합친다.
//   · 정답표 사진이 있으면 그 답이 문제지를 푼 답보다 앞섭니다.
//   · 같은 번호가 두 장에 걸쳐 있으면 확신 있는 쪽을 씁니다.
export function mergePages(pages) {
  const byNo = new Map(); const wr = new Map(); let title = "";
  const rank = (q) => (q.fromKey ? 4 : 0) + (q.sure ? 2 : 0) + (q.answer || q.text ? 1 : 0);
  // 서술형은 이름표로 구분합니다 ("서답형 1" 과 객관식 1번은 다른 문항). 띄어쓰기 차이는 같은 것으로 봅니다.
  const wkey = (q) => q.label.replace(/\s+/g, "");
  for (const p of pages || []) {
    if (!title && p.title) title = p.title;
    for (const q of p.questions || []) {
      if (q.type === "written") {
        const text = String(q.text || ""), label = q.label || `서술형 ${q.no}`;
        const c = { ...q, label, text, fromKey: p.kind === "answer_key", sure: (Boolean(q.sure) && text.length > 0) || (p.kind === "answer_key" && text.length > 0) };
        const o = wr.get(wkey(c));
        if (!o || rank(c) > rank(o)) wr.set(wkey(c), c);
        continue;
      }
      const cand = { ...q, fromKey: p.kind === "answer_key", sure: q.sure || (p.kind === "answer_key" && q.answer > 0) };
      const old = byNo.get(q.no);
      if (!old || rank(cand) > rank(old)) byNo.set(q.no, cand);
    }
  }
  const nums = [...byNo.keys()].sort((a, b) => a - b);
  // 서술형: 번호 순서대로. 화면이 그대로 「서술형 문항」 칸에 채웁니다.
  const written = [...wr.values()].sort((a, b) => a.no - b.no).slice(0, MAX_WRITTEN).map((q) => ({ label: q.label, answer: q.text, sure: q.sure }));
  if (!nums.length) return { title, num_questions: 0, num_choices: 5, answers: [], unsure: [], missing: [], written, from_key: written.length > 0 && [...wr.values()].every((q) => q.fromKey) };
  const n = nums[nums.length - 1];
  const answers = [], unsure = [], missing = [];
  for (let i = 1; i <= n; i++) {
    const q = byNo.get(i);
    if (!q) { answers.push(0); missing.push(i); continue; }
    answers.push(q.answer);
    if (!q.answer) missing.push(i); else if (!q.sure) unsure.push(i);
  }
  const choices = Math.max(...nums.map((k) => byNo.get(k).choices));
  return {
    title, num_questions: n, num_choices: choices >= 5 ? 5 : 4, answers, unsure, missing,
    written,
    from_key: nums.every((k) => byNo.get(k).fromKey) && [...wr.values()].every((q) => q.fromKey),
  };
}

// 사진 한 장을 Claude 에게 보낸다. image = { media_type, data(base64) }
export async function scanPage(image) {
  const res = await fetch(API, {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: SCAN_MODEL, max_tokens: 16000, system: scanGuideline(),
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: image.media_type, data: image.data } },
        { type: "text", text: "이 사진의 문항을 정리해 주세요." },
      ] }],
    }),
  });
  if (!res.ok) throw new Error(await scanError(res));
  const d = await res.json();
  if (d.stop_reason === "refusal") throw new Error("이 사진은 AI 가 읽기를 거절했어요. 시험지만 보이게 다시 찍어 주세요.");
  if (d.stop_reason === "max_tokens") throw new Error("사진 한 장에 문항이 너무 많아요. 한 쪽씩 나눠 찍어 주세요.");
  return parsePage((d.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n"));
}

async function scanError(res) {
  const raw = await res.text().catch(() => "");
  let kind = ""; try { kind = JSON.parse(raw)?.error?.type || ""; } catch { /* JSON 이 아니면 넘어갑니다 */ }
  if (res.status === 401 || kind === "authentication_error") return "AI 키가 올바르지 않습니다 (401). Vercel 환경변수 ANTHROPIC_API_KEY 를 확인해 주세요.";
  if (res.status === 400 && /credit|balance/i.test(raw)) return "Anthropic 크레딧이 부족합니다. console.anthropic.com → Billing 에서 충전해 주세요.";
  if (res.status === 413 || /image.*(too large|exceeds)/i.test(raw)) return "사진이 너무 큽니다. 한 쪽씩 나눠 찍어 주세요.";
  if (res.status === 429 || kind === "rate_limit_error") return "요청이 몰렸습니다 (429). 1~2분 뒤에 다시 눌러 주세요.";
  if (res.status >= 500) return `Anthropic 쪽이 잠시 불안정합니다 (${res.status}). 잠시 뒤 다시 눌러 주세요.`;
  return `사진을 읽지 못했습니다 (${res.status}). ${String(raw).slice(0, 160)}`;
}
