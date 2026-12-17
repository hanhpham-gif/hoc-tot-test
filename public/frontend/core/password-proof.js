const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const unhex = (s) =>
  Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));
async function derive(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: unhex(salt), iterations: 240000 },
    key,
    256,
  );
}
export async function provePassword(password, challenge) {
  if (challenge.iterations !== 240000 || !/^[0-9a-f]{32}$/.test(challenge.salt))
    throw Error("Máy chủ trả cấu hình đăng nhập không hợp lệ.");
  const verifier = await derive(password, challenge.salt),
    key = await crypto.subtle.importKey(
      "raw",
      verifier,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
  return {
    challenge: challenge.challenge,
    proof: hex(
      await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(challenge.challenge),
      ),
    ),
  };
}
export async function newCredentials(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, verifier: hex(await derive(password, salt)) };
}
