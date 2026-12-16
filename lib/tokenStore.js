import fs from "fs";
import path from "path";
import axios from "axios";

/**
 * Guarda la autorización de Mercado Libre:
 * { access_token, refresh_token, user_id, expires_at (epoch ms) }
 *
 * - Con UPSTASH_REDIS_REST_URL y UPSTASH_REDIS_REST_TOKEN configurados, se
 *   guarda en Upstash Redis y sobrevive a reinicios y redeploys.
 * - Sin esas variables usa tokens.json, que en Render Free se borra cada vez
 *   que el servicio se apaga.
 */

const TOKENS_PATH = path.resolve(process.cwd(), "tokens.json");
const REDIS_KEY = "meli:tokens";
const OAUTH_URL = "https://api.mercadolibre.com/oauth/token";
const TIMEOUT = 20000;

export function usesPersistentStorage() {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  );
}

async function redis(command) {
  try {
    const { data } = await axios.post(
      process.env.UPSTASH_REDIS_REST_URL,
      command,
      {
        headers: {
          Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`,
        },
        timeout: TIMEOUT,
      }
    );
    return data.result;
  } catch (err) {
    // No se reenvía el error original: incluye el token en sus encabezados.
    throw new Error(
      `No se pudo acceder a la base de datos de tokens (${err.response?.status || err.code || "sin respuesta"}).`
    );
  }
}

async function readTokens() {
  if (usesPersistentStorage()) {
    const raw = await redis(["GET", REDIS_KEY]);
    return raw ? JSON.parse(raw) : null;
  }
  if (!fs.existsSync(TOKENS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(TOKENS_PATH, "utf-8"));
  } catch {
    return null;
  }
}

async function writeTokens(tokens) {
  if (usesPersistentStorage()) {
    await redis(["SET", REDIS_KEY, JSON.stringify(tokens)]);
    return;
  }
  fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2), {
    encoding: "utf-8",
    mode: 0o600,
  });
}

export async function hasTokens() {
  return (await readTokens()) !== null;
}

async function requestTokens(fields) {
  const params = new URLSearchParams({
    client_id: process.env.CLIENT_ID,
    client_secret: process.env.CLIENT_SECRET,
    ...fields,
  });
  try {
    const { data } = await axios.post(OAUTH_URL, params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: TIMEOUT,
    });
    return data;
  } catch (err) {
    const detail = err.response?.data?.error || err.code || "sin respuesta";
    throw new Error(`Mercado Libre rechazó la autorización (${detail}).`);
  }
}

export async function exchangeCodeForTokens({ code }) {
  const data = await requestTokens({
    grant_type: "authorization_code",
    code,
    redirect_uri: process.env.REDIRECT_URI,
  });

  const expected = process.env.MELI_USER_ID;
  if (expected && String(data.user_id) !== String(expected)) {
    throw new Error(
      `Autorizaste la cuenta ${data.user_id}, pero este servidor es para la cuenta ${expected}. Cerrá sesión en Mercado Libre y entrá con la correcta.`
    );
  }

  const tokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    user_id: data.user_id,
    expires_at: Date.now() + data.expires_in * 1000,
  };
  await writeTokens(tokens);
  return tokens;
}

async function refreshTokens(current) {
  const data = await requestTokens({
    grant_type: "refresh_token",
    refresh_token: current.refresh_token,
  });
  const tokens = {
    access_token: data.access_token,
    // Mercado Libre cambia el refresh_token en cada renovación
    refresh_token: data.refresh_token || current.refresh_token,
    user_id: data.user_id || current.user_id,
    expires_at: Date.now() + data.expires_in * 1000,
  };
  await writeTokens(tokens);
  return tokens;
}

// El refresh_token sirve una sola vez: si llegan varios pedidos juntos,
// todos esperan la misma renovación.
let refreshing = null;

/** Devuelve un access_token válido, renovándolo si está por vencer. */
export async function getValidAccessToken() {
  let tokens = await readTokens();
  if (!tokens) {
    throw new Error(
      "No hay tokens guardados. Autorizá la app visitando /auth/login primero."
    );
  }
  if (Date.now() > tokens.expires_at - 5 * 60 * 1000) {
    if (!refreshing) {
      refreshing = refreshTokens(tokens).finally(() => {
        refreshing = null;
      });
    }
    tokens = await refreshing;
  }
  return { accessToken: tokens.access_token, userId: tokens.user_id };
}
