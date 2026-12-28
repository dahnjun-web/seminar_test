// 클래스카드 쪽지 → 학생앱 「집에서 할 것」.  POST /api/homework-sync  + 머리 authorization: Bearer <GitHub 증명서>
//
//   부르는 쪽: classcard-auto 저장소의 homework_sync.py (GitHub Actions)
//   열쇠: 따로 없습니다. classcard-auto 의 main 에서 도는 homework-sync.yml 만 통과합니다 (lib/key.js).
//   받는 것: { classes:[{ name, students:[{name, phones}], messages:[{date, text}] }] }
//
//   · 같은 쪽지는 한 번만 넣습니다 (homework_imports). 선생님이 지운 과제가 되살아나지 않습니다.
//   · 이름이 같아도 전화번호가 다르면 넣지 않고 unmatched 로 셉니다 — 동명이인에게 가면 안 됩니다.

import { select, insert, patch, upsert, dbConfigured, DbInputError } from "../lib/db.js";
import { CLASSES, parseMessage, messageKey, isDate } from "../lib/homework.js";
import { fromGithubWorkflow } from "../lib/key.js";

const SENDER = { audience: "academy-homework-sync", repository: "dahnjun-web/classcard-auto", workflow: "homework-sync.yml" };
const norm = (v) => String(v || "").replace(/\s+/g, "");
const digits = (v) => String(v || "").replace(/\D/g, "").replace(/^82/, "0");

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST 로 보내주세요." });
  const token = String(req.headers?.authorization || "").replace(/^Bearer /, "");
  if (!(await fromGithubWorkflow(token, SENDER))) return res.status(401).json({ error: "열쇠가 맞지 않아요." });
  if (!dbConfigured()) return res.status(500).json({ error: "DB 환경변수가 없어요." });
  try {
    const all = await select("students", "status=eq.재원");
    const report = [];
    for (const c of Array.isArray(req.body?.classes) ? req.body.classes : []) {
      if (!CLASSES.includes(c?.name)) continue;
      const roster = Array.isArray(c.students) ? c.students : [];
      const members = new Set();
      let unmatched = 0;
      for (const r of roster) {
        const phones = (r.phones || []).map(digits).filter(Boolean);
        const same = all.filter((s) => norm(s.name) === norm(r.name));
        const hit = same.filter((s) => s.homework_class === c.name || [s.phone, s.student_phone].map(digits).some((p) => p && phones.includes(p)));
        if (hit.length === 1) members.add(hit[0]); else unmatched++;
      }
      const names = new Set(roster.map((r) => norm(r.name)));
      for (const s of members) if (s.homework_class !== c.name) { await patch("students", `id=eq.${s.id}`, { homework_class: c.name }); s.homework_class = c.name; }
      // 시트에서 그 반을 나간 학생은 뺍니다 (명단을 못 읽은 날에는 건드리지 않음)
      if (names.size) for (const s of all) if (s.homework_class === c.name && !names.has(norm(s.name))) { await patch("students", `id=eq.${s.id}`, { homework_class: null }); s.homework_class = null; }

      const kids = all.filter((s) => s.homework_class === c.name);
      let added = 0;
      for (const m of (Array.isArray(c.messages) ? c.messages : []).slice(0, 30)) {
        const p = isDate(m?.date) ? parseMessage(m.text, m.date) : null;
        if (!p || !p.items.length || !kids.length) continue;
        const key = messageKey(c.name, p.date, m.text);
        if ((await select("homework_imports", `key=eq.${key}&limit=1`)).length) continue;
        // 지난번에 넣다가 끊겼으면 이미 받은 학생은 건너뜁니다
        const got = new Set((await select("tasks", `source_key=eq.${key}`)).map((t) => t.student_id));
        const base = Date.now();
        const rows = kids.filter((s) => !got.has(s.id)).flatMap((s) => p.items.map((title, i) => ({
          student_id: s.id, date: p.date, kind: "집", subject: p.subject, title, source_key: key,
          created_at: new Date(base + i).toISOString(),   // 쪽지에 적은 순서대로 보이게
        })));
        if (rows.length) await insert("tasks", rows);
        await upsert("homework_imports", { key, class_name: c.name, date: p.date }, "key");
        added += rows.length;
      }
      report.push({ name: c.name, students: kids.length, unmatched, added });
    }
    return res.status(200).json({ ok: true, classes: report });
  } catch (e) {
    return res.status(e instanceof DbInputError ? 400 : 500).json({ error: String(e.message || e) });
  }
}
