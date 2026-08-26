import fs from "fs";
import path from "path";
import axios from "axios";

const TOKENS_PATH = path.resolve(process.cwd(), "tokens.json");

/**
 * Estructura guardada en tokens.json:
 * {
 *   "access_token": "...",
 *   "refresh_token": "...",
 *   "user_id": 123456,
 *   "expires_at": 1730000000000  // epoch ms
 * }
 */

function readTokens() {
  if (!fs.existsSync(TOKENS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(TOKENS_PATH, "utf-8"));
  } catch {
    return null;
  }
}

function writeTokens(tokens) {
  fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2), "utf-8");
}

export function hasTokens() {
  return readTokens() !== null;
}

export async function exchangeCodeForTokens({ code }) {
  const { CLIENT_ID, CLIENT_SECRET, REDIRECT_URI } = process.env;

  const params = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    code,
    redirect_uri: REDIRECT_URI,
  });

  const { data } = await axios.post(
    "https://api.mercadolibre.com/oauth/token",
    params.toString(),
    { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
  );

  const tokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    user_id: data.user_id,
    expires_at: Date.now() + data.expires_in * 1000,
  };

  writeTokens(tokens);
  return tokens;
}

async function refreshTokens(currentTokens) {
  const { CLIENT_ID, CLIENT_SECRET } = process.env;

  const params = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    refresh_token: currentTokens.refresh_token,
  });

  const { data } = await axios.post(
    "https://api.mercadolibre.com/oauth/token",
    params.toString(),
    { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
  );

  const tokens = {
    access_token: data.access_token,
    // Mercado Libre rota el refresh_token en cada renovación
    refresh_token: data.refresh_token || currentTokens.refresh_token,
    user_id: data.user_id || currentTokens.user_id,
    expires_at: Date.now() + data.expires_in * 1000,
  };

  writeTokens(tokens);
  return tokens;
}

/**
 * Devuelve un access_token válido, renovándolo si está por vencer.
 */
export async function getValidAccessToken() {
  let tokens = readTokens();

  if (!tokens) {
    throw new Error(
      "No hay tokens guardados. Autorizá la app visitando /auth/login primero."
    );
  }

  // Renovar si faltan menos de 5 minutos para que expire
  const fiveMinutes = 5 * 60 * 1000;
  if (Date.now() > tokens.expires_at - fiveMinutes) {
    tokens = await refreshTokens(tokens);
  }

  return { accessToken: tokens.access_token, userId: tokens.user_id };
}
