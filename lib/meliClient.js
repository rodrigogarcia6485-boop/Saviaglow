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

// ---------- CATÁLOGO ----------

export async function searchCatalog({ siteId, q, barcode, limit = 10 }) {
  const params = { site_id: siteId, status: "active", limit };
  if (barcode) params.product_identifier = barcode;
  else params.q = q;
  return meliRequest("get", "/products/search", { params });
}

export async function getCatalogProduct(productId) {
  return meliRequest("get", `/products/${productId}`);
}

export async function getCatalogItems(productId) {
  return meliRequest("get", `/products/${productId}/items`);
}

export async function getPriceToWin(itemId) {
  return meliRequest("get", `/items/${itemId}/price_to_win`, {
    params: { version: "v2" },
  });
}

export async function getSaleFee({ siteId, price, categoryId, listingTypeId, tag }) {
  const params = {
    price,
    category_id: categoryId,
    listing_type_id: listingTypeId,
  };
  if (tag) params.tags = tag;
  return meliRequest("get", `/sites/${siteId}/listing_prices`, { params });
}

export async function getFreeShippingCost({
  price,
  listingTypeId,
  largo_cm,
  ancho_cm,
  alto_cm,
  peso_g,
}) {
  const { userId } = await getValidAccessToken();
  const cm = Math.ceil;
  return meliRequest("get", `/users/${userId}/shipping_options/free`, {
    params: {
      dimensions: `${cm(alto_cm)}x${cm(ancho_cm)}x${cm(largo_cm)},${peso_g}`,
      item_price: price,
      listing_type_id: listingTypeId,
      mode: "me2",
      condition: "new",
      logistic_type: "xd_drop_off",
      verbose: true,
    },
  });
}

export async function publishCatalogItem(item) {
  try {
    return await publishItem(item);
  } catch (err) {
    // Las cuentas sin User Products usan "title" en lugar de "family_name".
    // Solo se reintenta si Mercado Libre rechazó ese campo (no se creó nada).
    if (!/\(400\)/.test(err.message) || !/family_name/.test(err.message)) throw err;
    const { family_name, ...rest } = item;
    return publishItem({ ...rest, title: family_name });
  }
}

export async function getCategoryAttributes(categoryId) {
  return meliRequest("get", `/categories/${categoryId}/attributes`);
}

/** Sugiere la categoría de un producto a partir de su nombre. */
export async function predictCategory({ siteId, q }) {
  return meliRequest("get", `/sites/${siteId}/domain_discovery/search`, {
    params: { q, limit: 5 },
  });
}

/** Valida una publicación sin crearla. No devuelve nada si es válida. */
export async function validateItem(item) {
  return meliRequest("post", "/items/validate", { data: item });
}
