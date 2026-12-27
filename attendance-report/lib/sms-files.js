// 문자에 넣는 PDF 링크.
// PDF 는 문자에 붙일 수 없어서, Supabase Storage 의 **비공개** 통(sms-files)에 올리고 글에는 주소만 넣습니다.
// 주소는 /api/sms?f=<이름> 하나로만 열립니다. 이름은 날짜 + 추측할 수 없는 글자이고, KEEP_DAYS 가 지나면 열리지 않습니다.
import crypto from "node:crypto";

const BUCKET = "sms-files";
export const PDF_MAX = 3 * 1024 * 1024;   // Vercel 이 한 번에 받는 크기(4.5MB) 안에 들어오게
export const KEEP_DAYS = 90;

const base = () => String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/i, "") + "/storage/v1/object/" + BUCKET + "/";
const auth = () => { const k = String(process.env.SUPABASE_SERVICE_KEY || "").trim(); return { apikey: k, Authorization: "Bearer " + k }; };
const NAME = /^(\d{4})(\d{2})(\d{2})-[A-Za-z0-9_-]{22}$/;

// 이름 꼴이 맞고 아직 기간 안인가
export function fileAlive(name, now = new Date()) {
  const m = NAME.exec(String(name || ""));
  if (!m) return false;
  const made = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return now.getTime() - made < (KEEP_DAYS + 1) * 86400000;
}

export const isPdf = (buf) => buf.length > 4 && buf.subarray(0, 5).toString("latin1") === "%PDF-";

export async function putPdf(buf) {
  const name = new Date().toISOString().slice(0, 10).replace(/-/g, "") + "-" + crypto.randomBytes(16).toString("base64url");
  const res = await fetch(base() + name + ".pdf", { method: "POST", headers: { ...auth(), "Content-Type": "application/pdf" }, body: buf });
  if (res.ok) return { ok: true, name };
  const text = await res.text().catch(() => "");
  return { ok: false, reason: /bucket not found/i.test(text) ? "파일 보관함(sms-files)이 아직 없습니다." : "파일을 올리지 못했습니다 (" + res.status + ")." };
}

export async function getPdf(name) {
  const res = await fetch(base() + name + ".pdf", { headers: auth() });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}
