import "dotenv/config";
import express from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { exchangeCodeForTokens, hasTokens } from "./lib/tokenStore.js";
import * as meli from "./lib/meliClient.js";

const {
  CLIENT_ID,
  REDIRECT_URI,
  PORT = 3000,
  MCP_SHARED_SECRET, // opcional: token simple para proteger el endpoint /mcp
} = process.env;

// ---------------------------------------------------------------------------
// 1. Definición del servidor MCP y sus herramientas
// ---------------------------------------------------------------------------

function buildMcpServer() {
  const server = new McpServer({
    name: "mercadolibre-seller",
    version: "1.0.0",
  });

  server.registerTool(
    "listar_ventas",
    {
      title: "Listar ventas",
      description:
        "Busca órdenes de venta en tu cuenta de Mercado Libre. Podés filtrar por estado (paid, cancelled, confirmed, etc).",
      inputSchema: {
        status: z
          .string()
          .optional()
          .describe("Estado de la orden: paid, confirmed, cancelled, etc."),
        q: z
          .string()
          .optional()
          .describe("Texto libre: ID de orden, ID de item, título, nickname"),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async ({ status, q, limit }) => {
      const result = await meli.searchOrders({ status, q, limit });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "obtener_venta",
    {
      title: "Obtener detalle de una venta",
      description: "Trae el detalle completo de una orden por su ID.",
      inputSchema: {
        order_id: z.string().describe("ID de la orden"),
      },
    },
    async ({ order_id }) => {
      const result = await meli.getOrder(order_id);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "leer_mensajes",
    {
      title: "Leer mensajes de un paquete/venta",
      description:
        "Obtiene los mensajes de posventa intercambiados con el comprador de un pack/orden.",
      inputSchema: {
        pack_id: z
          .string()
          .describe("ID del pack (podés usar el order_id si no hay pack_id)"),
        marcar_como_leido: z.boolean().optional().default(true),
      },
    },
    async ({ pack_id, marcar_como_leido }) => {
      const result = await meli.getPackMessages({
        packId: pack_id,
        markAsRead: marcar_como_leido,
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "enviar_mensaje",
    {
      title: "Enviar mensaje al comprador",
      description:
        "Envía un mensaje de posventa al comprador de un pack/orden. Máximo 350 caracteres.",
      inputSchema: {
        pack_id: z.string().describe("ID del pack/orden"),
        texto: z.string().max(350).describe("Contenido del mensaje"),
      },
    },
    async ({ pack_id, texto }) => {
      const result = await meli.sendMessage({ packId: pack_id, text: texto });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "listar_publicaciones",
    {
      title: "Listar mis publicaciones",
      description: "Lista las publicaciones (items) de tu cuenta de vendedor.",
      inputSchema: {
        status: z
          .string()
          .optional()
          .describe("active, paused, closed, under_review"),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async ({ status, limit }) => {
      const result = await meli.getMyItems({ status, limit });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "obtener_publicacion",
    {
      title: "Obtener detalle de una publicación",
      description: "Trae el detalle completo de un item por su ID (ej: MLA123456789).",
      inputSchema: { item_id: z.string() },
    },
    async ({ item_id }) => {
      const result = await meli.getItem(item_id);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "actualizar_precio_stock",
    {
      title: "Actualizar precio y/o stock de una publicación",
      description:
        "Actualiza precio, stock disponible y/o estado (active/paused/closed) de una publicación existente.",
      inputSchema: {
        item_id: z.string().describe("ID del item, ej: MLA123456789"),
        precio: z.number().optional().describe("Nuevo precio"),
        stock: z.number().int().optional().describe("Nueva cantidad disponible"),
        estado: z
          .enum(["active", "paused", "closed"])
          .optional()
          .describe("Nuevo estado de la publicación"),
      },
    },
    async ({ item_id, precio, stock, estado }) => {
      const fields = {};
      if (precio !== undefined) fields.price = precio;
      if (stock !== undefined) fields.available_quantity = stock;
      if (estado !== undefined) fields.status = estado;

      if (Object.keys(fields).length === 0) {
        return {
          content: [
            { type: "text", text: "No se especificó ningún cambio (precio, stock o estado)." },
          ],
        };
      }

      const result = await meli.updateItem(item_id, fields);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "publicar_producto",
    {
      title: "Publicar un producto nuevo",
      description:
        "Crea una nueva publicación en Mercado Libre. Requiere conocer el category_id válido de antemano (podés pedirle a Claude que lo busque con la API de categorías si hace falta).",
      inputSchema: {
        site_id: z.string().default("MLA").describe("MLA, MLB, MLM, etc."),
        titulo: z.string(),
        category_id: z.string(),
        precio: z.number(),
        moneda: z.string().default("ARS"),
        cantidad_disponible: z.number().int(),
        condicion: z.enum(["new", "used"]).default("new"),
        imagenes_urls: z.array(z.string().url()).min(1),
        descripcion: z.string().optional(),
      },
    },
    async ({
      site_id,
      titulo,
      category_id,
      precio,
      moneda,
      cantidad_disponible,
      condicion,
      imagenes_urls,
    }) => {
      const itemData = {
        site_id,
        title: titulo,
        category_id,
        price: precio,
        currency_id: moneda,
        available_quantity: cantidad_disponible,
        buying_mode: "buy_it_now",
        listing_type_id: "gold_special",
        condition: condicion,
        pictures: imagenes_urls.map((url) => ({ source: url })),
      };
      const result = await meli.publishItem(itemData);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "listar_preguntas_sin_responder",
    {
      title: "Listar preguntas sin responder",
      description: "Trae las preguntas pendientes de responder en tus publicaciones.",
      inputSchema: {},
    },
    async () => {
      const result = await meli.getQuestions({ status: "UNANSWERED" });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.registerTool(
    "responder_pregunta",
    {
      title: "Responder una pregunta",
      description: "Responde una pregunta de un comprador sobre una publicación.",
      inputSchema: {
        question_id: z.string(),
        texto: z.string(),
      },
    },
    async ({ question_id, texto }) => {
      const result = await meli.answerQuestion({ questionId: question_id, text: texto });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  return server;
}

// ---------------------------------------------------------------------------
// 2. Servidor Express: rutas de OAuth + endpoint MCP
// ---------------------------------------------------------------------------

const app = express();
app.use(express.json());

// Salud del servicio (útil para el hosting)
app.get("/", (_req, res) => res.send("Servidor MCP de Mercado Libre corriendo."));

// Paso 1: te manda a loguearte y autorizar la app en Mercado Libre
app.get("/auth/login", (_req, res) => {
  const url = `https://auth.mercadolibre.com.ar/authorization?response_type=code&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(
    REDIRECT_URI
  )}`;
  res.redirect(url);
});

// Paso 2: Mercado Libre redirige acá con ?code=... — lo canjeamos por tokens
app.get("/auth/callback", async (req, res) => {
  const { code, error } = req.query;
  if (error) return res.status(400).send(`Error de autorización: ${error}`);
  if (!code) return res.status(400).send("Falta el parámetro 'code'.");

  try {
    await exchangeCodeForTokens({ code });
    res.send(
      "✅ ¡Listo! La app quedó autorizada y los tokens se guardaron. Ya podés cerrar esta pestaña y usar el conector desde Claude."
    );
  } catch (err) {
    res.status(500).send(`Error al obtener el token: ${err.message}`);
  }
});

app.get("/auth/status", (_req, res) => {
  res.json({ authorized: hasTokens() });
});

// Middleware opcional de protección simple para /mcp con un secreto compartido
function checkSharedSecret(req, res, next) {
  if (!MCP_SHARED_SECRET) return next(); // sin protección si no se configuró
  const header = req.headers["authorization"];
  if (header === `Bearer ${MCP_SHARED_SECRET}`) return next();
  return res.status(401).json({ error: "unauthorized" });
}

// Endpoint MCP (modo stateless: una instancia de server+transport por request)
app.post("/mcp", checkSharedSecret, async (req, res) => {
  try {
    const server = buildMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
    });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("Error manejando /mcp:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

app.listen(PORT, () => {
  console.log(`Servidor MCP escuchando en el puerto ${PORT}`);
  console.log(`- Autorizar app:  /auth/login`);
  console.log(`- Estado auth:    /auth/status`);
  console.log(`- Endpoint MCP:   /mcp`);
});
