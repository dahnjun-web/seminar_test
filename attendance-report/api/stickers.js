// 칭찬스티커 승인 화면(stickers.html)의 서버.  POST /api/stickers { action, … } + 머리 x-sms-key
//
//   열쇠는 「문자 보내기」와 같은 것(SMS_KEY)입니다. 열쇠 확인을 지우면 학생이 스스로 승인할 수 있습니다.
//   규칙(무엇이 스티커 한 장인가)은 lib/homework.js 한 곳.
//
//   board     { date }                          그날 표 + 최근 승인 대기 + 모은 장수
//   approve   { items:[{student_id,date,kind}] }  붙이기 (조건이 안 맞아도 선생님이 누르면 붙습니다)
//   cancel    { student_id, date, kind }        붙인 것 떼기
//   redo      { student_id, date, kind }        다시 하기 → 그날 체크를 풀어 줍니다
//   set-student { student_id, homework_class, sticker_start }
//   sync-now                                    클래스카드 쪽지를 지금 읽어 오게 시키기 (GH_DISPATCH_TOKEN 필요)

import { select, upsert, patch, remove, dbConfigured, DbInputError } from "../lib/db.js";
import { kstNow } from "../lib/time.js";
import { byRoster } from "../lib/roster.js";
import { sameKey } from "../lib/key.js";
import { KINDS, CLASSES, dayStatus, taskGroup, shiftDate, isDate, classTime, classOrder } from "../lib/homework.js";

const WINDOW = 14;   // 며칠 전 것까지 승인 대기로 보여줄지
const isId = (v) => /^[0-9a-zA-Z-]{1,64}$/.test(String(v || ""));
const okItem = (x) => x && isId(x.student_id) && isDate(x.date) && KINDS.includes(x.kind);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST 로 보내주세요." });
  if (!process.env.SMS_KEY) return res.status(503).json({ error: "선생님 열쇠(SMS_KEY)가 아직 설정되지 않았어요." });
  if (!sameKey(process.env.SMS_KEY, req.headers?.["x-sms-key"])) return res.status(401).json({ error: "열쇠가 맞지 않아요." });
  if (!dbConfigured()) return res.status(500).json({ error: "DB 환경변수가 없어요." });
  const b = req.body || {}, action = b.action || "";
  try {
    if (action === "board") {
      const today = kstNow().date, date = isDate(b.date) ? b.date : today;
      const from = shiftDate(date < today ? date : today, -WINDOW), to = date > today ? date : today;
      const [students, tasks, records, stickers] = await Promise.all([
        select("students", "status=eq.재원"),
        select("tasks", `date=gte.${from}&date=lte.${to}&order=date.asc,created_at.asc`),
        select("daily_records", `date=gte.${from}&date=lte.${to}`),
        select("stickers", "order=date.desc"),
      ]);
      const roster = byRoster(students);
      // 수업이 이른 반부터 → 반 안에서는 일찍 오는 학생부터, 같은 시각이면 명단 순서
      const timed = roster.filter((s) => CLASSES.includes(s.homework_class)).map((s, n) => ({ ...s, n, time: classTime(s.schedule, date) }));
      const classes = classOrder(timed), at = (s) => classes.findIndex((c) => c.name === s.homework_class);
      const kids = timed.sort((x, y) => at(x) - at(y) || (x.time || "99").localeCompare(y.time || "99") || x.n - y.n);
      const pending = [];
      const rows = kids.map((s) => {
        const mine = stickers.filter((x) => x.student_id === s.id);
        const T = tasks.filter((t) => t.student_id === s.id), R = records.filter((r) => r.student_id === s.id);
        const statusOn = (d) => dayStatus(T.filter((t) => t.date === d), R.find((r) => r.date === d), mine.filter((x) => x.date === d).map((x) => x.kind));
        for (const d of [...new Set([...T, ...R].map((x) => x.date))].sort()) {
          const st = statusOn(d);
          for (const kind of KINDS) if (st[kind].state === "ready") pending.push({ student_id: s.id, name: s.name, homework_class: s.homework_class, date: d, kind, score: st[kind].score || "",
            titles: T.filter((t) => t.date === d && t.kind === "집" && taskGroup(t.title) === kind).map((t) => t.title) });
        }
        return { student_id: s.id, name: s.name, homework_class: s.homework_class, time: s.time, sticker_start: s.sticker_start || 0, total: (s.sticker_start || 0) + mine.length, day: statusOn(date) };
      });
      return res.status(200).json({ date, today, classes, rows, pending, canSync: Boolean(process.env.GH_DISPATCH_TOKEN),
        others: roster.filter((s) => !CLASSES.includes(s.homework_class)).map((s) => ({ student_id: s.id, name: s.name, grade: s.grade || "" })) });
    }

    if (action === "approve") {
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 300);
      if (!items.length || !items.every(okItem)) return res.status(400).json({ error: "붙일 스티커를 골라주세요." });
      const uniq = [...new Map(items.map((x) => [[x.student_id, x.date, x.kind].join(), { student_id: x.student_id, date: x.date, kind: x.kind }])).values()];
      await upsert("stickers", uniq, "student_id,date,kind");
      return res.status(200).json({ ok: true, count: uniq.length });
    }

    if (action === "cancel" || action === "redo") {
      if (!okItem(b)) return res.status(400).json({ error: "학생·날짜·종류를 확인해 주세요." });
      const where = `student_id=eq.${b.student_id}&date=eq.${b.date}`;
      await remove("stickers", `${where}&kind=eq.${b.kind}`);
      if (action === "redo") {
        const list = await select("tasks", where);
        for (const t of list) if (t.kind === "집" && t.done && taskGroup(t.title) === b.kind) await patch("tasks", `id=eq.${t.id}`, { done: false, done_at: null });
      }
      return res.status(200).json({ ok: true });
    }

    if (action === "set-student") {
      const start = Number(b.sticker_start ?? 0), cls = b.homework_class || null;
      if (!isId(b.student_id) || !Number.isInteger(start) || start < 0 || start > 9999 || (cls && !CLASSES.includes(cls)))
        return res.status(400).json({ error: "반과 장수(0 이상 숫자)를 확인해 주세요." });
      await patch("students", `id=eq.${b.student_id}`, { homework_class: cls, sticker_start: start });
      return res.status(200).json({ ok: true });
    }

    if (action === "sync-now") {
      if (!process.env.GH_DISPATCH_TOKEN) return res.status(503).json({ error: "지금 불러오기가 아직 연결되지 않았어요. 정해진 시각에는 자동으로 읽습니다." });
      const r = await fetch("https://api.github.com/repos/dahnjun-web/classcard-auto/actions/workflows/homework-sync.yml/dispatches", {
        method: "POST", body: JSON.stringify({ ref: "main" }),
        headers: { Authorization: `Bearer ${process.env.GH_DISPATCH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "academy-app" },
      });
      if (!r.ok) return res.status(502).json({ error: `불러오기를 시작하지 못했어요 (GitHub ${r.status}).` });
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: `알 수 없는 action: ${action}` });
  } catch (e) {
    return res.status(e instanceof DbInputError ? 400 : 500).json({ error: String(e.message || e) });
  }
}
