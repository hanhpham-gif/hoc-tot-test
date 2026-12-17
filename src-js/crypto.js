import { createHmac } from "node:crypto";
import { APIError, equal, sha } from "./core.js";
import seed from "./seed.json" with { type: "json" };
const vaultBytes = (env) => {
  const key = Buffer.from(env.GEMINI_VAULT_KEY || "", "base64");
  if (key.length !== 32)
    throw new APIError("Máy chủ chưa cấu hình khóa mã hóa.", 503);
  return key;
};
const hmac = (key, value) =>
  createHmac("sha256", key).update(value).digest("hex");
export async function seal(env, value) {
  const key = await crypto.subtle.importKey(
      "raw",
      vaultBytes(env),
      "AES-GCM",
      false,
      ["encrypt"],
    ),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(value),
  );
  return {
    nonce: Buffer.from(iv).toString("base64"),
    ciphertext: Buffer.from(bytes).toString("base64"),
  };
}
export async function unseal(env, row) {
  const key = await crypto.subtle.importKey(
    "raw",
    vaultBytes(env),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Buffer.from(row.nonce, "base64") },
      key,
      Buffer.from(row.ciphertext, "base64"),
    ),
  );
}
export async function setStudentCredentials(
  env,
  student,
  value = seed.default_password,
) {
  if (
    !value ||
    typeof value.salt !== "string" ||
    !/^[0-9a-f]{32}$/.test(value.salt) ||
    typeof value.verifier !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.verifier)
  )
    throw new APIError("Thông tin đổi mật khẩu không hợp lệ.");
  student.password_salt = value.salt;
  student.password_hash =
    "sealed:" + JSON.stringify(await seal(env, value.verifier));
  student.password_protocol = "challenge-v1";
}
export function authChallenge(env, student, identity) {
  // A fake account has the same response shape. Salts and challenges are public;
  // the verifier remains encrypted in D1 and is never returned to the browser.
  const salt =
    student?.password_salt ||
    hmac(vaultBytes(env), "hoctot-salt:" + identity).slice(0, 32);
  const value = Buffer.from(
    JSON.stringify({
      identity,
      ...(env.WORKSPACE_ID ? { workspace: env.WORKSPACE_ID } : {}),
      salt,
      exp: Math.floor(Date.now() / 1000) + 180,
      nonce: crypto.randomUUID(),
    }),
  ).toString("base64url");
  return {
    salt,
    iterations: 240000,
    challenge: value + "." + hmac(vaultBytes(env), "hoctot-login:" + value),
  };
}
export async function verifyStudentProof(c, student, identity, body) {
  if (
    typeof body.challenge !== "string" ||
    body.challenge.length > 1200 ||
    typeof body.proof !== "string" ||
    !/^[0-9a-f]{64}$/.test(body.proof)
  )
    return false;
  const [payload, signature, ...rest] = body.challenge.split(".");
  if (
    rest.length ||
    !signature ||
    !equal(signature, hmac(vaultBytes(c.env), "hoctot-login:" + payload))
  )
    return false;
  let value;
  try {
    value = JSON.parse(Buffer.from(payload, "base64url").toString());
  } catch {
    return false;
  }
  if (
    value.exp < Date.now() / 1000 ||
    value.identity !== identity ||
    (value.workspace || "") !== (c.env.WORKSPACE_ID || "") ||
    !student ||
    student.archived_at ||
    value.salt !== student.password_salt
  )
    return false;
  const initial =
    student.password_hash === "default-v1" &&
    student.password_salt === seed.default_password.salt;
  if (!initial && !student.password_hash?.startsWith("sealed:"))
    throw new APIError(
      "Tài khoản cần được chuyển định dạng. Giáo viên có thể đặt lại mật khẩu.",
      409,
    );
  const verifier = initial
    ? seed.default_password.verifier
    : await unseal(c.env, JSON.parse(student.password_hash.slice(7)));
  if (!equal(body.proof, hmac(Buffer.from(verifier, "hex"), body.challenge)))
    return false;
  const rows = await c.db.query(
    "INSERT OR IGNORE INTO pc_auth_challenges VALUES(?,?) RETURNING digest",
    [sha(body.challenge), value.exp],
  );
  if (rows.length && initial) {
    await setStudentCredentials(c.env, student);
    c.db.put("student", student);
  }
  return !!rows.length;
}
