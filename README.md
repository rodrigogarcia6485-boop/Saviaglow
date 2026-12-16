# Servidor MCP para Mercado Libre (cuenta de vendedor)

Este servidor conecta Claude con tu cuenta de vendedor de Mercado Libre. Expone estas herramientas:

- **listar_ventas** / **obtener_venta** — consultar órdenes
- **leer_mensajes** / **enviar_mensaje** — mensajería posventa
- **listar_publicaciones** / **obtener_publicacion** — ver tus items
- **actualizar_precio_stock** — cambiar precio, stock o estado de una publicación
- **publicar_producto** — crear una publicación nueva
- **listar_preguntas_sin_responder** / **responder_pregunta**

## 1. Requisitos previos

Ya tenés esto de pasos anteriores en developers.mercadolibre.com:

- **Client ID**
- **Client Secret**

## 2. Variables de entorno (Render → Environment)

| Variable | Qué es |
|---|---|
| `CLIENT_ID` / `CLIENT_SECRET` | Datos de tu app en Mercado Libre Developers |
| `REDIRECT_URI` | `https://TU-SERVIDOR/auth/callback` (igual que en Mercado Libre) |
| `MCP_SHARED_SECRET` | **Obligatoria.** Clave larga de letras y números. Sin ella el servidor no responde |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Base de datos gratuita de upstash.com donde se guarda la autorización |
| `MELI_USER_ID` | Opcional: ID de la única cuenta que se puede autorizar |

## 3. Desplegar

Render → New Web Service → este repositorio. Build: `npm install`. Start: `npm start`.

## 4. Autorizar la cuenta (una sola vez)

Con la sesión de Mercado Libre de la cuenta vendedora abierta, entrá a
`https://TU-SERVIDOR/auth/login?clave=TU_CLAVE`.

Para verificar: `https://TU-SERVIDOR/auth/status?clave=TU_CLAVE` →
`{"authorized":true,"persistent":true}`.

## 5. Conectar en Claude

Conector personalizado con la URL `https://TU-SERVIDOR/mcp/TU_CLAVE`.
Esa dirección da acceso a la cuenta: tratala como una contraseña.

## Herramientas de catálogo

- **buscar_catalogo**, **ver_competencia_catalogo**, **precio_para_ganar**
- **publicar_en_catalogo** — sin `confirmar=true` solo muestra la vista previa
- **actualizar_medidas_paquete**

## Notas importantes

- **Rate limits**: Mercado Libre limita a 500 requests/min por recurso. El código no implementa reintentos ni backoff todavía.
- **Publicar productos**: necesitás el `category_id` correcto de Mercado Libre para tu producto. Si no lo sabés, se puede agregar una herramienta adicional que use `GET /sites/$SITE_ID/category_predictor/predict?title=...` para sugerirlo automáticamente.
- **Seguridad**: no subas tu `.env` ni `tokens.json` a un repositorio público — contienen credenciales sensibles. Agregalos a `.gitignore`.
