import axios from "axios";
import { getValidAccessToken } from "./tokenStore.js";

const BASE_URL = "https://api.mercadolibre.com";

async function meliRequest(method, url, { params, data, extraHeaders } = {}) {
  const { accessToken } = await getValidAccessToken();

  try {
    const response = await axios({
      method,
      url: `${BASE_URL}${url}`,
      params,
      data,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...extraHeaders,
      },
    });
    return response.data;
  } catch (err) {
    if (err.response) {
      const detail =
        typeof err.response.data === "object"
          ? JSON.stringify(err.response.data)
          : err.response.data;
      throw new Error(
        `Mercado Libre API error (${err.response.status}): ${detail}`
      );
    }
    throw err;
  }
}

// ---------- VENTAS / ÓRDENES ----------

export async function searchOrders({ status, q, limit = 20, offset = 0 } = {}) {
  const { userId } = await getValidAccessToken();
  const params = { seller: userId, limit, offset };
  if (status) params["order.status"] = status;
  if (q) params.q = q;
  return meliRequest("get", "/orders/search", { params });
}

export async function getOrder(orderId) {
  return meliRequest("get", `/orders/${orderId}`);
}

// ---------- MENSAJES POST-VENTA ----------

export async function getPackMessages({ packId, markAsRead = true }) {
  const { userId } = await getValidAccessToken();
  const params = { tag: "post_sale" };
  if (!markAsRead) params.mark_as_read = false;
  return meliRequest("get", `/messages/packs/${packId}/sellers/${userId}`, {
    params,
  });
}

export async function sendMessage({ packId, text }) {
  const { userId } = await getValidAccessToken();
  return meliRequest(
    "post",
    `/messages/packs/${packId}/sellers/${userId}`,
    {
      params: { tag: "post_sale" },
      data: {
        from: { user_id: String(userId) },
        // NOTA: para MLB/MLC a partir de feb-2026 acá va el ID del agente
        // de mensajería en vez del ID real del comprador. Ver documentación
        // de Mercado Libre ("Nueva arquitectura de mensajería") si operás
        // en esos países.
        text,
      },
    }
  );
}

// ---------- PUBLICACIONES / ITEMS ----------

export async function getMyItems({ status, limit = 50, offset = 0 } = {}) {
  const { userId } = await getValidAccessToken();
  const params = { limit, offset };
  if (status) params.status = status;
  return meliRequest("get", `/users/${userId}/items/search`, { params });
}

export async function getItem(itemId) {
  return meliRequest("get", `/items/${itemId}`);
}

export async function updateItem(itemId, fields) {
  // fields puede incluir: price, available_quantity, status ("active"|"paused"|"closed"),
  // title (solo si sold_quantity=0), description, etc.
  return meliRequest("put", `/items/${itemId}`, { data: fields });
}

export async function publishItem(itemData) {
  // itemData debe incluir al menos: site_id, title, category_id, price,
  // currency_id, available_quantity, buying_mode, listing_type_id, condition,
  // pictures: [{ source: "https://..." }]
  return meliRequest("post", "/items", { data: itemData });
}

// ---------- PREGUNTAS ----------

export async function getQuestions({ status = "UNANSWERED", limit = 50 } = {}) {
  const { userId } = await getValidAccessToken();
  return meliRequest("get", "/questions/search", {
    params: { seller_id: userId, status, limit },
  });
}

export async function answerQuestion({ questionId, text }) {
  return meliRequest("post", "/answers", {
    data: { question_id: questionId, text },
  });
}
