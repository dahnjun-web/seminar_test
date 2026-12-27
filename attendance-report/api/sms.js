// 문자 보내기 화면(sms.html)의 서버.  POST /api/sms  { action, … }  + 머리 x-sms-key
//
// ★ 이 화면은 **아무 글을 아무 번호로** 보낼 수 있습니다. 그래서 다른 선생님 화면과 달리 열쇠가 있어야 합니다.
//   열쇠 없이 열어 두면 주소를 아는 누구나 학원 번호·학원 잔액으로 문자를 보낼 수 있습니다. 열쇠 확인을 지우지 마세요.
//
// 환경변수 (Vercel)
//   SMS_KEY          화면 열쇠 (선생님들이 같이 쓰는 하나). 없으면 화면이 "아직 연결되지 않았습니다" 라고만 합니다.
//   SMS_DAILY_LIMIT  하루에 보낼 수 있는 건수 (안 넣으면 300)
//   SMS_TEST_ONLY    시험할 때만: 여기에 적은 번호(쉼표로 여러 개)로만 나갑니다. 다른 번호가 하나라도 섞이면 통째로 거절.
//   SMS_OPTOUT       광고 문자 끝에 붙일 무료 수신거부 번호 (없으면 광고 문자를 보낼 수 없음)
//   SMS_RESERVE_OK   1 이면 예약 보내기를 켭니다. 솔라피 예약을 내 번호로 시험해 본 뒤에 켜세요.
//   SOLAPI_API_KEY · SOLAPI_API_SECRET · SOLAPI_SENDER  (이미 쓰는 것)
//
// GET /api/sms?f=<이름>  — 문자에 넣은 PDF 링크를 엽니다 (열쇠 없이, 이름을 아는 사람만. lib/sms-files.js)
//
// 표: sms_templates · sms_messages · sms_message_recipients (sql/migrate_sms.sql)
// 규칙(글자 수·학생 정보 넣기·보내기 전 검사)은 lib/sms.js 와 sms-rules.js 한 곳.

import crypto from "node:crypto";
import { select, insert, patch, remove, dbConfigured, DbInputError } from "../lib/db.js";
import { kstNow } from "../lib/time.js";
import { byRoster } from "../lib/roster.js";
import { smsConfigured, solapiConfigured, sendSmsMany, listGroupMessages, cancelSchedule, uploadMmsImage, alimtalkTemplates } from "../lib/solapi.js";
import * as S from "../lib/sms.js";
import { PDF_MAX, KEEP_DAYS, fileAlive, isPdf, putPdf, getPdf } from "../lib/sms-files.js";

const T = { tpl: "sms_templates", msg: "sms_messages", rcpt: "sms_message_recipients" };
const CHUNK = 100;   // 솔라피에 한 번에 넘기는 건수 (한도를 문서에서 확인하지 못해 넉넉히 작게)
const env = (k) => String(process.env[k] || "").trim();
const limit = () => Number(env("SMS_DAILY_LIMIT")) || 300;
const testOnly = () => env("SMS_TEST_ONLY").split(/[\s,]+/).map(S.normPhone).filter(Boolean);
const subject = () => (env("ACADEMY_NAME") || "학원 안내").slice(0, 20);
const nowIso = () => new Date().toISOString();
const isId = (v) => /^[0-9a-zA-Z-]{1,64}$/.test(String(v || ""));
const bad = (res, status, code, error) => res.status(status).json(error ? { code, error } : { code });

function keyOk(req) {
  const want = env("SMS_KEY"), got = String((req.headers && req.headers["x-sms-key"]) || "");
  if (!want || !got) return false;
  const a = crypto.createHash("sha256").update(want).digest(), b = crypto.createHash("sha256").update(got).digest();
  return crypto.timingSafeEqual(a, b);
}

const toStudent = (s) => ({ id: s.id, name: s.name, code: s.student_code || "", school: s.school || "", grade: s.grade || "", teacher: s.teacher || "", status: s.status, phone: S.normPhone(s.phone), studentPhone: S.normPhone(s.student_phone) });

// 고른 학생들을 DB 에서 다시 읽습니다 — 받는 번호는 **브라우저가 준 값이 아니라 명단의 번호**입니다.
async function pickStudents(ids, body) {
  const list = [...new Set((ids || []).filter(isId))];
  if (!list.length) return [];
  const rows = await select("students", `id=in.(${list.join(",")})&select=id,name,student_code,phone,student_phone,grade,school,teacher,status`);
  const out = byRoster(rows).map(toStudent);
  if (S.needsToday(body)) {
    const day = kstNow().date;
    const recs = await select("daily_records", `date=eq.${day}&student_id=in.(${list.join(",")})&select=student_id,lateness,attitude,homework,voca_score`);
    for (const s of out) {
      const r = recs.find((x) => x.student_id === s.id);
      if (r) Object.assign(s, { date: Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10)), lateness: r.lateness || "", attitude: r.attitude || "", homework: r.homework || "", voca_score: r.voca_score || "" });
    }
  }
  return out;
}

async function todayCount() {
  const since = encodeURIComponent(kstNow().date + "T00:00:00+09:00");
  const rows = await select(T.rcpt, `created_at=gte.${since}&status=in.(pending,sent,scheduled)&select=id`);
  return rows.length;
}

// 솔라피로 넘기고 결과를 표에 적습니다. rows: 이미 넣어 둔 받는 사람 줄들
async function dispatch(message, rows, scheduledAt) {
  const groups = [];
  let unknown = "", failedAll = "";
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const out = await sendSmsMany(part.map((r) => message.kakao_template_id
      ? { to: r.phone, kakao: { templateId: message.kakao_template_id, variables: r.kakao_vars || {}, disableSms: !!message.kakao_disable_sms } }
      : { to: r.phone, text: r.rendered_body, subject: r.msg_type === "SMS" ? "" : subject(), imageId: message.image_id || "" }), { scheduledAt });
    if (out.unknown) { unknown = out.reason; continue; }   // 나갔는지 모름 → 줄은 그대로 두고 나중에 결과 맞추기
    if (!out.ok) {
      failedAll = out.reason;
      await patch(T.rcpt, `id=in.(${part.map((r) => r.id).join(",")})`, { status: "failed", fail_reason: out.reason, updated_at: nowIso() });
      continue;
    }
    if (out.groupId) groups.push(out.groupId);
    for (const f of out.failed) {
      const hit = part.find((r) => r.phone === f.to.replace(/[^0-9]/g, "") && !r._failed);
      if (hit) { hit._failed = true; await patch(T.rcpt, `id=eq.${hit.id}`, { status: "failed", fail_reason: f.reason, updated_at: nowIso() }); }
    }
  }
  const status = scheduledAt ? "scheduled" : groups.length || unknown ? "done" : "failed";
  await patch(T.msg, `id=eq.${message.id}`, { status, group_id: groups.join(",") || null, updated_at: nowIso() });
  return { status, unknown, failedAll, failed: rows.filter((r) => r._failed).length };
}

// 아직 결과를 모르는 줄을 솔라피에 물어 맞춥니다. 화면의 「결과 새로 받기」와 새벽 cron 이 부릅니다.
export async function reconcile() {
  const open = await select(T.rcpt, "status=in.(pending,scheduled)&select=id,message_id,phone,rendered_body,status&limit=2000");
  if (!open.length) return 0;
  const ids = [...new Set(open.map((r) => r.message_id))];
  const msgs = await select(T.msg, `id=in.(${ids.join(",")})&select=id,group_id,status,scheduled_at`);
  let n = 0;
  for (const m of msgs) {
    if (!m.group_id || m.status === "cancelled") continue;
    if (m.status === "scheduled" && new Date(m.scheduled_at) > new Date()) continue;   // 아직 나갈 때가 안 됨
    const found = [];
    for (const g of String(m.group_id).split(",")) found.push(...(await listGroupMessages(g)));
    for (const r of open.filter((x) => x.message_id === m.id)) {
      const i = found.findIndex((x) => String(x.to || "").replace(/[^0-9]/g, "") === r.phone);
      if (i < 0) continue;
      const hit = found.splice(i, 1)[0], st = S.statusOf(hit.statusCode);
      if (st === "pending") continue;
      const fix = { status: st, fail_reason: st === "failed" ? String(hit.reason || hit.statusCode || "실패") : null, provider_id: hit.messageId || null, sent_at: hit.dateReceived || hit.dateUpdated || nowIso(), updated_at: nowIso() };
      if (["SMS", "LMS", "MMS", "ATA"].includes(hit.type)) fix.msg_type = hit.type;   // 알림톡이 문자로 대신 나갔으면 여기서 장문·단문으로 바뀝니다
      await patch(T.rcpt, `id=eq.${r.id}`, fix);
      n++;
    }
    if (m.status === "scheduled") await patch(T.msg, `id=eq.${m.id}`, { status: "done", updated_at: nowIso() });
  }
  return n;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET" && req.query && req.query.f) {
    const name = String(req.query.f);
    const buf = dbConfigured() && fileAlive(name) ? await getPdf(name).catch(() => null) : null;
    res.setHeader("X-Robots-Tag", "noindex");
    if (!buf) return res.status(404).setHeader("Content-Type", "text/plain; charset=utf-8").send("파일이 없거나 볼 수 있는 기간이 지났습니다. 학원으로 문의해 주세요.");
    res.setHeader("Content-Type", "application/pdf"); res.setHeader("Content-Disposition", "inline");
    return res.status(200).send(buf);
  }
  if (req.method !== "POST") return bad(res, 405, "bad_request", "POST 로 불러 주세요.");
  if (!env("SMS_KEY") || !smsConfigured() || !dbConfigured()) {
    return bad(res, 503, "not_configured", "문자 보내기가 아직 연결되지 않았습니다. Vercel 환경변수 SMS_KEY · SOLAPI_API_KEY · SOLAPI_API_SECRET · SOLAPI_SENDER 를 넣고 Redeploy 해주세요.");
  }
  if (!keyOk(req)) return bad(res, 401, "key");
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const action = String(b.action || "");
  try {
    if (action === "status") {
      return res.status(200).json({ configured: true, sender: S.fmtPhone(env("SOLAPI_SENDER").replace(/[^0-9]/g, "")), today: await todayCount(), limit: limit(), optout: env("SMS_OPTOUT"), reserve: env("SMS_RESERVE_OK") === "1", kakao: solapiConfigured(), testOnly: testOnly().map(S.fmtPhone).join(", ") });
    }

    if (action === "students") {
      const status = b.status === "퇴원" ? "퇴원" : "재원";
      const rows = await select("students", `status=eq.${encodeURIComponent(status)}&select=id,name,student_code,phone,student_phone,grade,school,teacher,status`);
      return res.status(200).json({ students: byRoster(rows).map(toStudent) });
    }

    if (action === "templates") {
      const rows = await select(T.tpl, "select=id,title,body,starred&order=starred.desc,updated_at.desc");
      return res.status(200).json({ templates: rows });
    }
    if (action === "template-save") {
      const title = String(b.title || "").trim().slice(0, 40), body = String(b.body || "");
      if (!title || !body.trim()) return bad(res, 400, "no_body");
      if (S.byteLen(body) > S.LIMIT.LMS) return bad(res, 400, "too_long");
      const out = b.id && isId(b.id) ? await patch(T.tpl, `id=eq.${b.id}`, { title, body, updated_at: nowIso() }) : await insert(T.tpl, { title, body });
      if (!out.length) return bad(res, 404, "not_found");
      return res.status(200).json({ template: out[0] });
    }
    if (action === "template-delete") {
      if (!isId(b.id)) return bad(res, 400, "bad_request");
      await remove(T.tpl, `id=eq.${b.id}`);
      return res.status(200).json({ ok: true });
    }
    if (action === "template-star") {
      if (!isId(b.id)) return bad(res, 400, "bad_request");
      const out = await patch(T.tpl, `id=eq.${b.id}`, { starred: !!b.starred });   // 즐겨찾기는 순서(updated_at)를 바꾸지 않습니다
      return out.length ? res.status(200).json({ ok: true }) : bad(res, 404, "not_found");
    }

    // 카톡 알림톡: 검수 통과한 틀 목록 (SOLAPI_PFID 가 있어야 함)
    if (action === "kakao-templates") return res.status(200).json({ templates: await alimtalkTemplates() });

    if (action === "image") {
      const data = String(b.data || "");
      if (!S.IMAGE.types.includes(b.type) || !data || data.length * 0.75 > S.IMAGE.maxBytes + 1024) return bad(res, 400, "bad_image");
      const out = await uploadMmsImage(data, b.name);
      return out.ok ? res.status(200).json({ imageId: out.fileId }) : bad(res, 502, "bad_image", out.reason);
    }

    if (action === "file") {
      const buf = Buffer.from(String(b.data || ""), "base64");
      if (!isPdf(buf) || buf.length > PDF_MAX) return bad(res, 400, "bad_file");
      const out = await putPdf(buf);
      if (!out.ok) return bad(res, 502, "bad_file", out.reason);
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
      return res.status(200).json({ url: "https://" + host + "/api/sms?f=" + out.name, days: KEEP_DAYS });
    }

    if (action === "preview" || action === "send") {
      const kakao = b.channel === "kakao";
      const body = String(b.body || ""), isAd = !kakao && !!b.isAd, mode = b.mode === "reserve" ? "reserve" : "direct";
      const phones = Array.isArray(b.phones) ? b.phones.slice(0, 500) : [], imageId = kakao ? null : b.imageId || null;
      let tpl = null, items, dropped;
      if (kakao) {
        // 틀은 브라우저가 준 글이 아니라 **서버가 솔라피에서 다시 읽은 목록**에서 찾습니다
        tpl = (await alimtalkTemplates()).find((t) => t.id === String(b.templateId || ""));
        if (!tpl) return bad(res, 400, solapiConfigured() ? "kakao_template" : "kakao_off");
        const vars = b.vars && typeof b.vars === "object" ? b.vars : {};
        const students = await pickStudents(b.studentIds, Object.values(vars).join(" "));
        const selfStudents = await pickStudents(b.selfIds, Object.values(vars).join(" "));   // 학생 본인 번호로 받을 학생
        ({ items, dropped } = S.buildKakaoItems({ tpl, vars, dedupe: b.dedupe !== false, students, selfStudents, phones }));
      } else {
        const students = await pickStudents(b.studentIds, body);
        const selfStudents = await pickStudents(b.selfIds, body);   // 학생 본인 번호로 받을 학생
        ({ items, dropped } = S.buildItems({ body, isAd, imageId, dedupe: b.dedupe !== false, students, selfStudents, phones, optout: env("SMS_OPTOUT") }));
      }
      if (action === "preview") {
        if (!kakao && !body.trim()) return bad(res, 400, "no_body");
        return res.status(200).json({ items: items.map(({ label, phone, text, bytes, kind, warn }) => ({ label, phone, text, bytes, kind, warn })), dropped, counts: S.countKinds(items) });
      }

      const requestKey = String(b.requestKey || "");
      if (!/^[0-9a-zA-Z-]{8,64}$/.test(requestKey)) return bad(res, 400, "bad_request", "requestKey 가 없습니다.");
      if (mode === "reserve" && env("SMS_RESERVE_OK") !== "1") return bad(res, 400, "reserve_off");
      const why = kakao ? S.checkKakao({ items, mode, at: b.at }) : S.checkSend({ body, items, mode, at: b.at, isAd, optout: env("SMS_OPTOUT") });
      if (why) return bad(res, 400, why);
      const only = testOnly();
      if (only.length && items.some((i) => !only.includes(i.phone))) return bad(res, 400, "test_only", "시험 중에는 정해 둔 번호(" + only.map(S.fmtPhone).join(", ") + ")로만 보낼 수 있습니다.");
      if ((await todayCount()) + items.length > limit()) return bad(res, 400, "daily_limit", "오늘 보낼 수 있는 건수(" + limit() + "건)를 넘습니다.");
      if ((await select(T.msg, `request_key=eq.${requestKey}&select=id`)).length) return bad(res, 409, "duplicate");

      const at = mode === "reserve" ? new Date(b.at).toISOString() : null;
      let message;
      try {
        message = (await insert(T.msg, { sent_by: String(b.sentBy || "").slice(0, 20), sender_phone: env("SOLAPI_SENDER").replace(/[^0-9]/g, ""), body: kakao ? tpl.content || tpl.name : body, is_ad: isAd, image_id: imageId, kakao_template_id: kakao ? tpl.id : null, kakao_disable_sms: kakao && !!b.disableSms, send_mode: mode, scheduled_at: at, status: "pending", request_key: requestKey }))[0];
      } catch (e) {
        if (/23505|duplicate/i.test(String(e.message || e))) return bad(res, 409, "duplicate");   // 거의 동시에 두 번 눌린 경우
        throw e;
      }
      const rows = await insert(T.rcpt, items.map((i) => ({ message_id: message.id, target_type: i.target_type, student_id: i.student_id, display_label: i.label, phone: i.phone, rendered_body: i.text, msg_type: i.kind, byte_len: i.bytes, kakao_vars: i.kakaoVars || null, status: at ? "scheduled" : "pending" })));
      const out = await dispatch(message, rows, at);
      if (out.status === "failed") return bad(res, 502, "send_failed", out.failedAll || "솔라피가 문자를 받지 않았습니다.");
      return res.status(200).json({ id: message.id, total: rows.length, status: out.status, failed: out.failed, note: out.unknown ? "솔라피의 답을 받지 못한 건이 있습니다. 「보낸 내역」에서 결과를 새로 받아 확인해 주세요. 다시 보내지 마세요." : "" });
    }

    if (action === "sent") {
      const day = /^\d{4}-\d{2}-\d{2}$/;
      const from = day.test(b.from) ? b.from : kstNow().date, to = day.test(b.to) ? b.to : kstNow().date;
      const rows = await select(T.rcpt, `created_at=gte.${encodeURIComponent(from + "T00:00:00+09:00")}&created_at=lte.${encodeURIComponent(to + "T23:59:59+09:00")}&status=in.(pending,sent,failed,cancelled)&order=created_at.desc&limit=2000`);
      const ids = [...new Set(rows.map((r) => r.message_id))];
      const msgs = ids.length ? await select(T.msg, `id=in.(${ids.join(",")})&select=id,sent_by,sender_phone,image_id`) : [];
      const sids = [...new Set(rows.map((r) => r.student_id).filter(Boolean))];
      const studs = sids.length ? await select("students", `id=in.(${sids.join(",")})&select=id,student_code`) : [];
      const of = (r) => msgs.find((m) => m.id === r.message_id) || {};
      const q = String(b.q || "").trim().toLowerCase();
      const list = rows.map((r) => ({ id: r.id, at: r.sent_at || r.created_at, by: of(r).sent_by || "", sender: of(r).sender_phone || "", code: (studs.find((s) => s.id === r.student_id) || {}).student_code || "", image: !!of(r).image_id, label: r.display_label, phone: r.phone, text: r.rendered_body, kind: r.msg_type, bytes: r.byte_len, status: r.status, reason: r.fail_reason || "" }))
        .filter((r) => !q || (r.label + " " + r.phone + " " + S.fmtPhone(r.phone) + " " + r.text).toLowerCase().includes(q));
      return res.status(200).json({ rows: list });
    }
    if (action === "refresh") return res.status(200).json({ updated: await reconcile() });

    if (action === "reserved") {
      const msgs = await select(T.msg, "status=eq.scheduled&order=scheduled_at.asc&select=id,sent_by,body,scheduled_at");
      const rows = msgs.length ? await select(T.rcpt, `message_id=in.(${msgs.map((m) => m.id).join(",")})&select=message_id,display_label`) : [];
      return res.status(200).json({ rows: msgs.map((m) => { const mine = rows.filter((r) => r.message_id === m.id); return { id: m.id, at: m.scheduled_at, by: m.sent_by, body: m.body, total: mine.length, first: mine[0] ? mine[0].display_label : "" }; }) });
    }
    if (action === "cancel" || action === "send-now") {
      if (!isId(b.id)) return bad(res, 400, "bad_request");
      const m = (await select(T.msg, `id=eq.${b.id}`))[0];
      if (!m) return bad(res, 404, "not_found");
      if (m.status !== "scheduled" || !m.group_id) return bad(res, 409, "too_late");
      // 솔라피에서 취소가 됐을 때만 우리 쪽도 바꿉니다 (취소 안 된 것을 취소됐다고 적으면 안 됨)
      for (const g of String(m.group_id).split(",")) { const out = await cancelSchedule(g); if (!out.ok) return bad(res, 409, "too_late", "예약을 취소하지 못했습니다. " + out.reason); }
      if (action === "cancel") {
        await patch(T.rcpt, `message_id=eq.${m.id}`, { status: "cancelled", updated_at: nowIso() });
        await patch(T.msg, `id=eq.${m.id}`, { status: "cancelled", updated_at: nowIso() });
        return res.status(200).json({ ok: true });
      }
      const rows = await patch(T.rcpt, `message_id=eq.${m.id}`, { status: "pending", updated_at: nowIso() });
      const out = await dispatch(m, rows, null);
      if (out.status === "failed") return bad(res, 502, "send_failed", out.failedAll);
      return res.status(200).json({ ok: true, total: rows.length });
    }

    return bad(res, 400, "bad_request", "모르는 action 입니다.");
  } catch (e) {
    if (e instanceof DbInputError) return bad(res, 400, "bad_request", e.message);
    const text = String(e.message || e);
    if (/sms_(templates|messages|message_recipients)/.test(text) && /PGRST205|42P01|Could not find|does not exist/i.test(text))
      return bad(res, 503, "not_configured", "문자 보내기 표가 아직 없습니다. Supabase SQL Editor 에서 sql/migrate_sms.sql 을 한 번 실행해 주세요.");
    return bad(res, 500, "server", text);
  }
}
