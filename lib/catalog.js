import { z } from "zod";
import * as meli from "./meliClient.js";

const SITE = "MLA";

// Planes de cuotas verificados en la documentación de Mercado Libre.
const PLANS = {
  sin_cuotas: { listing_type_id: "gold_special", tag: null },
  "3_cuotas": { listing_type_id: "gold_pro", tag: "3x_campaign" },
  "6_cuotas": { listing_type_id: "gold_pro", tag: null },
  "9_cuotas": { listing_type_id: "gold_pro", tag: "9x_campaign" },
  "12_cuotas": { listing_type_id: "gold_pro", tag: "12x_campaign" },
};

const text = (value) => ({
  content: [
    {
      type: "text",
      text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
    },
  ],
});

const round = (n) => Math.round(n * 100) / 100;

/** Las consultas secundarias no tienen que frenar el resultado principal. */
async function optional(promise) {
  try {
    return { data: await promise };
  } catch (err) {
    return { error: err.message };
  }
}

const packageShape = {
  largo_cm: z.number().positive().describe("Largo del paquete embalado, en cm"),
  ancho_cm: z.number().positive().describe("Ancho del paquete embalado, en cm"),
  alto_cm: z.number().positive().describe("Alto del paquete embalado, en cm"),
  peso_g: z.number().int().positive().describe("Peso del paquete embalado, en gramos"),
};

export function packageAttributes({ largo_cm, ancho_cm, alto_cm, peso_g }) {
  // La API exige números enteros con su unidad: "12 cm", "150 g".
  const cm = (n) => `${Math.ceil(n)} cm`;
  return [
    { id: "SELLER_PACKAGE_LENGTH", value_name: cm(largo_cm) },
    { id: "SELLER_PACKAGE_WIDTH", value_name: cm(ancho_cm) },
    { id: "SELLER_PACKAGE_HEIGHT", value_name: cm(alto_cm) },
    { id: "SELLER_PACKAGE_WEIGHT", value_name: `${peso_g} g` },
  ];
}

const isRequired = ({ tags = {} }) =>
  Boolean(tags.required || tags.catalog_required || tags.conditional_required);

const hasValue = (a) => a && a.value_name && a.value_id !== "-1";

/** Fotos y atributos obligatorios, tomados del catálogo o de otra publicación. */
async function productData({ product, categoryId, copyFrom }) {
  const [source, category] = await Promise.all([
    copyFrom ? meli.getItem(copyFrom) : null,
    optional(meli.getCategoryAttributes(categoryId)),
  ]);
  if (source && source.catalog_product_id !== product.id) {
    throw new Error(
      `La publicación ${copyFrom} no es del catálogo ${product.id}.`
    );
  }

  const required = new Set([
    "BRAND",
    ...(category.data || []).filter(isRequired).map((a) => a.id),
  ]);
  const available = new Map();
  for (const a of [...(source?.attributes || []), ...(product.attributes || [])]) {
    if (hasValue(a)) available.set(a.id, a);
  }
  const attributes = [...required]
    .filter(
      (id) =>
        available.has(id) &&
        id !== "ITEM_CONDITION" &&
        !id.startsWith("SELLER_PACKAGE_")
    )
    .map((id) => {
      const { value_id, value_name } = available.get(id);
      return { id, ...(value_id ? { value_id } : {}), value_name };
    });

  const pictures = source?.pictures?.length
    ? source.pictures.map(({ id }) => ({ id }))
    : (product.pictures || []).filter((p) => p.url).map((p) => ({ source: p.url }));

  return { attributes, pictures };
}

function mergeAttributes(...lists) {
  const merged = new Map();
  for (const a of lists.flat()) merged.set(a.id, a);
  return [...merged.values()];
}

export function calculateProfit({ precio, cargo, envio, costo }) {
  const recibis = round(precio - cargo - envio);
  const result = { precio, cargo_venta: cargo, envio, te_queda: recibis };
  if (costo !== undefined) {
    result.costo = costo;
    result.ganancia = round(recibis - costo);
    result.margen_pct = round((result.ganancia / precio) * 100);
  }
  return result;
}

async function estimate({ categoryId, precio, cuotas, paquete, costo }) {
  const plan = PLANS[cuotas];
  const [fee, shipping] = await Promise.all([
    optional(
      meli.getSaleFee({
        siteId: SITE,
        price: precio,
        categoryId,
        listingTypeId: plan.listing_type_id,
        tag: plan.tag,
      })
    ),
    paquete
      ? optional(
          meli.getFreeShippingCost({
            price: precio,
            listingTypeId: plan.listing_type_id,
            ...paquete,
          })
        )
      : { error: "Faltan las medidas del paquete." },
  ]);

  const list = Array.isArray(fee.data) ? fee.data[0] : fee.data;
  const cargo = list?.sale_fee_amount;
  const envio = shipping.data?.coverage?.all_country?.list_cost;
  if (cargo === undefined || envio === undefined) {
    return {
      aviso: "No se pudo calcular la ganancia completa.",
      cargo_venta: cargo ?? fee.error ?? "sin dato",
      envio: envio ?? shipping.error ?? "sin dato",
    };
  }
  return calculateProfit({ precio, cargo, envio, costo });
}

export function registerCatalogTools(server) {
  server.registerTool(
    "buscar_catalogo",
    {
      title: "Buscar productos de catálogo",
      description:
        "Busca productos de catálogo de Mercado Libre Argentina por texto o código de barras y devuelve su catalog_product_id.",
      inputSchema: {
        texto: z.string().optional(),
        codigo_barras: z.string().optional(),
        limit: z.number().int().min(1).max(20).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ texto, codigo_barras, limit }) => {
      if (!texto && !codigo_barras) {
        return text("Indicá un texto o un código de barras.");
      }
      const data = await meli.searchCatalog({
        siteId: SITE,
        q: texto,
        barcode: codigo_barras,
        limit,
      });
      return text(
        (data.results || []).map((p) => ({
          catalog_product_id: p.id,
          nombre: p.name,
          estado: p.status,
          dominio: p.domain_id,
        }))
      );
    }
  );

  server.registerTool(
    "ver_competencia_catalogo",
    {
      title: "Ver la competencia de un catálogo",
      description:
        "Muestra un producto de catálogo, quién lo gana y los precios de las publicaciones que compiten.",
      inputSchema: { catalog_product_id: z.string().regex(/^MLA\d+$/) },
      annotations: { readOnlyHint: true },
    },
    async ({ catalog_product_id }) => {
      const [product, items] = await Promise.all([
        meli.getCatalogProduct(catalog_product_id),
        optional(meli.getCatalogItems(catalog_product_id)),
      ]);
      return text({
        catalog_product_id,
        nombre: product.name,
        estado: product.status,
        ganador: product.buy_box_winner ?? null,
        competidores: items.data?.results ?? items.error,
      });
    }
  );

  server.registerTool(
    "precio_para_ganar",
    {
      title: "Precio para ganar el catálogo",
      description:
        "Indica si una publicación propia de catálogo está ganando y a qué precio ganaría.",
      inputSchema: { item_id: z.string().regex(/^MLA\d+$/) },
      annotations: { readOnlyHint: true },
    },
    async ({ item_id }) => text(await meli.getPriceToWin(item_id))
  );

  server.registerTool(
    "publicar_en_catalogo",
    {
      title: "Publicar en un catálogo",
      description:
        "Crea una publicación de catálogo. Con confirmar=false (por defecto) NO publica: devuelve la vista previa con cargo, envío y ganancia. Mostrale la vista previa al usuario y usá confirmar=true solo después de que la apruebe.",
      inputSchema: {
        catalog_product_id: z.string().regex(/^MLA\d+$/),
        precio: z.number().positive(),
        stock: z.number().int().positive(),
        cuotas: z
          .enum(Object.keys(PLANS))
          .describe("Cuotas al mismo precio que ofrece la publicación"),
        paquete: z
          .object(packageShape)
          .optional()
          .describe("Medidas reales del paquete embalado"),
        costo: z
          .number()
          .nonnegative()
          .optional()
          .describe("Costo total por unidad, para calcular la ganancia"),
        garantia_dias: z.number().int().min(0).max(365).default(30),
        category_id: z
          .string()
          .optional()
          .describe("Si se omite, se toma de las publicaciones que ya compiten"),
        copiar_de_item: z
          .string()
          .regex(/^MLA\d+$/)
          .optional()
          .describe(
            "Publicación propia del mismo catálogo, para reutilizar sus fotos y atributos"
          ),
        atributos_extra: z
          .array(z.object({ id: z.string(), value_name: z.string() }))
          .optional()
          .describe("Atributos que pida la validación de Mercado Libre"),
        confirmar: z.boolean().default(false),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => {
      const product = await meli.getCatalogProduct(args.catalog_product_id);
      if (product.status !== "active") {
        return text(
          `El catálogo ${args.catalog_product_id} no está activo (${product.status}).`
        );
      }

      let categoryId = args.category_id;
      if (!categoryId) {
        const items = await optional(
          meli.getCatalogItems(args.catalog_product_id)
        );
        categoryId =
          items.data?.results?.find((i) => i.category_id)?.category_id ||
          product.buy_box_winner?.category_id;
      }
      if (!categoryId) {
        const predicted = await optional(
          meli.predictCategory({ siteId: SITE, q: product.name })
        );
        categoryId = predicted.data?.find(
          (c) => c.domain_id === product.domain_id
        )?.category_id;
      }
      if (!categoryId) {
        return text(
          "No pude determinar la categoría. Indicá category_id y probá de nuevo."
        );
      }

      const plan = PLANS[args.cuotas];
      const base = await productData({
        product,
        categoryId,
        copyFrom: args.copiar_de_item,
      });
      const item = {
        site_id: SITE,
        family_name: product.name,
        category_id: categoryId,
        price: args.precio,
        currency_id: "ARS",
        available_quantity: args.stock,
        buying_mode: "buy_it_now",
        listing_type_id: plan.listing_type_id,
        condition: "new",
        pictures: base.pictures,
        attributes: mergeAttributes(
          base.attributes,
          { id: "ITEM_CONDITION", value_id: "2230284" },
          args.atributos_extra || [],
          args.paquete ? packageAttributes(args.paquete) : []
        ),
        shipping: { mode: "me2", free_shipping: args.precio >= 33000 },
        catalog_product_id: args.catalog_product_id,
        catalog_listing: true,
      };
      if (plan.tag) item.tags = [plan.tag];
      if (args.garantia_dias > 0) {
        item.sale_terms = [
          { id: "WARRANTY_TYPE", value_id: "2230280" },
          { id: "WARRANTY_TIME", value_name: `${args.garantia_dias} días` },
        ];
      }

      if (!args.confirmar) {
        const validation = await optional(meli.validateItem(item));
        return text({
          publicado: false,
          aviso: "Vista previa: todavía no se publicó nada.",
          producto: product.name,
          cuotas: args.cuotas,
          stock: args.stock,
          validacion_mercado_libre: validation.error || "Aprobada",
          resultado: await estimate({
            categoryId,
            precio: args.precio,
            cuotas: args.cuotas,
            paquete: args.paquete,
            costo: args.costo,
          }),
          datos_a_enviar: item,
        });
      }

      const created = await meli.publishCatalogItem(item);
      return text({
        publicado: true,
        item_id: created.id,
        estado: created.status,
        sub_estado: created.sub_status,
        precio: created.price,
        tipo: created.listing_type_id,
        tags: created.tags,
        enlace: created.permalink,
        avisos: created.warnings,
      });
    }
  );

  server.registerTool(
    "actualizar_medidas_paquete",
    {
      title: "Actualizar las medidas del paquete",
      description:
        "Cambia solo las medidas y el peso del paquete embalado de una publicación. Tienen que ser las medidas reales. Los centímetros se redondean para arriba.",
      inputSchema: { item_id: z.string().regex(/^MLA\d+$/), ...packageShape },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ item_id, ...paquete }) => {
      const updated = await meli.updateItem(item_id, {
        attributes: packageAttributes(paquete),
      });
      return text({
        item_id: updated.id,
        medidas_guardadas: (updated.attributes || [])
          .filter((a) => a.id.startsWith("SELLER_PACKAGE_"))
          .map((a) => ({ id: a.id, valor: a.value_name })),
        avisos: updated.warnings,
      });
    }
  );
}
