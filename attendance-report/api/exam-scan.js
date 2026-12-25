// 시험지 사진으로 OMR 초안 만들기 (선생님 화면 exams.html 이 부릅니다).
//   POST {action:"page", image:"data:image/jpeg;base64,…"}  → 사진 한 장의 문항·정답 (Claude 가 읽거나 풉니다 · 요금이 듭니다)
//   POST {action:"merge", pages:[…]}                        → 여러 장을 시험 하나로 합친 초안
//   사진은 저장하지 않습니다. 읽고 나면 버립니다. 규칙은 lib/scan.js.
import { claudeConfigured } from "../lib/claude.js";
import { scanPage, mergePages, parsePage, MAX_IMAGE_BYTES } from "../lib/scan.js";

const TYPES = ["image/jpeg", "image/png", "image/webp"];

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST 로 보내주세요." });
  res.setHeader("Cache-Control", "no-store");
  const b = req.body || {};
  try {
    if (b.action === "merge") {
      // 화면이 보낸 값을 그대로 믿지 않고 한 번 더 다듬습니다
      const pages = (Array.isArray(b.pages) ? b.pages : []).slice(0, 30).map((p) => parsePage(JSON.stringify(p)));
      return res.status(200).json({ draft: mergePages(pages) });
    }
    if (b.action === "page") {
      if (!claudeConfigured()) return res.status(503).json({ error: "ANTHROPIC_API_KEY 가 없어서 사진을 읽을 수 없어요. 정답표를 직접 넣어 주세요." });
      const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ""));
      if (!m || !TYPES.includes(m[1])) return res.status(400).json({ error: "사진 파일(JPG·PNG)을 올려 주세요." });
      if (m[2].length * 0.75 > MAX_IMAGE_BYTES) return res.status(400).json({ error: "사진이 너무 큽니다. 한 쪽씩 나눠 찍어 주세요." });
      return res.status(200).json({ page: await scanPage({ media_type: m[1], data: m[2] }) });
    }
    return res.status(400).json({ error: `알 수 없는 action: ${b.action}` });
  } catch (e) {
    return res.status(502).json({ error: String(e.message || e) });
  }
}
