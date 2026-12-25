// OMR 시험 점검용 가짜 DB — Supabase 없이 api/exam.js · api/student.js 를 돌려 보기 위한 것.
//   exam-unit.mjs 가 씁니다. 실제 학생 정보는 넣지 않습니다 (전부 가짜).
export function installFakeDb() {
  process.env.SUPABASE_URL = "https://fake";
  process.env.SUPABASE_SERVICE_KEY = "fake";
  const T = {
    students: [
      { id: "s1", name: "가학생", student_code: "ben01", pin: "1111", grade: "고1", teacher: "이선생", status: "재원" },
      { id: "s2", name: "나학생", student_code: "ben02", pin: "2222", grade: "고1", teacher: "박선생", status: "재원" },
      { id: "s3", name: "다학생", student_code: "ben03", pin: "3333", grade: "고1", teacher: "이선생", status: "재원" },
      { id: "s9", name: "퇴원생", student_code: "ben09", pin: "9999", grade: "고1", teacher: "이선생", status: "퇴원" },
    ],
    exams: [], exam_submissions: [], tasks: [], daily_records: [], monthly_reports: [],
  };
  let seq = 0;
  const ops = { eq: (a, b) => a == b, neq: (a, b) => a != b, lte: (a, b) => a <= b, gte: (a, b) => a >= b };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    if (u.hostname !== "fake") return real(url, opts);
    const table = u.pathname.replace("/rest/v1/", ""), rows = T[table];
    if (!rows) return { ok: false, status: 404, text: async () => `{"code":"PGRST205","message":"Could not find the table '${table}'"}` };
    const filters = [], q = { order: null, limit: null, conflict: null };
    for (const [k, v] of u.searchParams) {
      if (k === "order") q.order = v; else if (k === "limit") q.limit = Number(v); else if (k === "on_conflict") q.conflict = v.split(",");
      else if (k !== "select") { const m = /^(eq|neq|lte|gte)\.(.*)$/.exec(v); if (m) filters.push([k, m[1], m[2]]); }
    }
    const match = (r) => filters.every(([c, op, v]) => ops[op](String(r[c] ?? ""), v));
    const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
    const method = opts.method || "GET", body = opts.body ? JSON.parse(opts.body) : null;
    if (method === "GET") {
      let r = rows.filter(match);
      if (q.order) { const [col, dir] = q.order.split(",")[0].split("."); r = [...r].sort((a, b) => String(a[col] ?? "").localeCompare(String(b[col] ?? "")) * (dir === "desc" ? -1 : 1)); }
      return ok(q.limit ? r.slice(0, q.limit) : r);
    }
    if (method === "POST") {
      const out = [];
      for (const x of body) {
        const hit = q.conflict && rows.find((r) => q.conflict.every((c) => r[c] === x[c]));
        // 실제 DB 의 unique(exam_id, student_id) 를 흉내 냅니다
        if (!q.conflict && table === "exam_submissions" && rows.some((r) => r.exam_id === x.exam_id && r.student_id === x.student_id))
          return { ok: false, status: 409, text: async () => '{"code":"23505","message":"duplicate key value violates unique constraint"}' };
        if (hit) { Object.assign(hit, x); out.push(hit); }
        else { const row = { id: `g${++seq}`, created_at: new Date(Date.now() + seq).toISOString(), submitted_at: new Date().toISOString(), ...x }; rows.push(row); out.push(row); }
      }
      return ok(out);
    }
    if (method === "PATCH") { const hit = rows.filter(match); hit.forEach((r) => Object.assign(r, body)); return ok(hit); }
    if (method === "DELETE") {
      for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i])) {
        if (table === "exams") T.exam_submissions = T.exam_submissions.filter((s) => s.exam_id !== rows[i].id);   // on delete cascade
        rows.splice(i, 1);
      }
      return ok(true);
    }
    throw new Error("unhandled " + method);
  };
  return T;
}
