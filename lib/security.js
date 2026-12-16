import crypto from "crypto";

const STATE_TTL_MS = 10 * 60 * 1000;

const digest = (value) =>
  crypto.createHash("sha256").update(String(value)).digest();

/** Compara dos textos sin revelar por tiempo cuánto coinciden. */
export function safeEqual(a, b) {
  return crypto.timingSafeEqual(digest(a), digest(b));
}

const sign = (secret, payload) =>
  crypto.createHmac("sha256", secret).update(payload).digest("hex");

/** `state` de OAuth: prueba que la autorización empezó en /auth/login. */
export function createState(secret, now = Date.now()) {
  const payload = `${now}.${crypto.randomBytes(8).toString("hex")}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function isValidState(secret, state, now = Date.now()) {
  const parts = String(state || "").split(".");
  if (parts.length !== 3) return false;
  const [time, nonce, signature] = parts;
  if (!safeEqual(signature, sign(secret, `${time}.${nonce}`))) return false;
  const age = now - Number(time);
  return age >= 0 && age <= STATE_TTL_MS;
}
