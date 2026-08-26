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

## 2. Configurar variables de entorno

```bash
cp .env.example .env
```

Completá `.env` con tu `CLIENT_ID` y `CLIENT_SECRET`. El `REDIRECT_URI` lo vas a definir en el paso 3, una vez que sepas la URL pública de tu servidor.

## 3. Desplegar el servidor (ejemplo con Render)

1. Subí esta carpeta a un repositorio de GitHub.
2. Entrá a [render.com](https://render.com) → **New Web Service** → conectá el repo.
3. Runtime: **Node**. Build command: `npm install`. Start command: `npm start`.
4. En **Environment Variables**, cargá `CLIENT_ID`, `CLIENT_SECRET` y `MCP_SHARED_SECRET` (inventá una clave larga random para este último, te va a servir para proteger tu servidor).
5. Una vez desplegado, Render te da una URL pública, por ejemplo:
   `https://ml-mcp-server.onrender.com`
6. Definí `REDIRECT_URI=https://ml-mcp-server.onrender.com/auth/callback` como variable de entorno también.

(Railway, Fly.io o cualquier hosting con Node.js + HTTPS funcionan igual.)

## 4. Agregar el segundo Redirect URI en Mercado Libre

**Importante:** en el panel de tu app en Mercado Libre Developers, además del Redirect URI de `claude.ai` que ya configuraste, agregá **uno nuevo** apuntando a tu propio servidor:

```
https://ml-mcp-server.onrender.com/auth/callback
```

(Usá el botón "Agregar Redirect URI" — Mercado Libre permite tener varios.)

Esto es porque tu servidor necesita autorizarse **una sola vez** contra tu cuenta para obtener el primer `refresh_token`. Ese proceso es independiente del login que hace Claude contra `claude.ai`.

## 5. Autorizar tu servidor contra tu cuenta de Mercado Libre (una sola vez)

Con el servidor ya desplegado, visitá en el navegador, logueado con tu cuenta de Mercado Libre:

```
https://ml-mcp-server.onrender.com/auth/login
```

Vas a ser redirigido a Mercado Libre para autorizar la app, y de vuelta a `/auth/callback`, donde el servidor guarda el `access_token` y `refresh_token` en un archivo `tokens.json`. A partir de acá, el servidor se renueva el token solo cuando hace falta.

Podés verificar que quedó todo bien visitando:

```
https://ml-mcp-server.onrender.com/auth/status
```

Debería responder `{"authorized": true}`.

## 6. Conectar el servidor en Claude

En Claude, en **Añadir conector personalizado**:

- **Nombre**: Mercado Libre
- **URL del servidor MCP remoto**: `https://ml-mcp-server.onrender.com/mcp`
- **Configuración avanzada** (si usaste `MCP_SHARED_SECRET`): agregá el header `Authorization: Bearer TU_SECRETO`

Click en **Añadir**, y listo — Claude ya puede usar las herramientas de tu cuenta de Mercado Libre.

## Notas importantes

- **Persistencia de `tokens.json`**: en hostings con sistema de archivos efímero (como el plan free de Render), este archivo puede borrarse en cada redeploy y vas a tener que repetir el paso 5. Para uso serio, migrá el guardado de tokens a una base de datos pequeña (ej. Redis, SQLite persistente, o una tabla en Postgres).
- **Rate limits**: Mercado Libre limita a 500 requests/min por recurso. El código no implementa reintentos ni backoff todavía.
- **Publicar productos**: necesitás el `category_id` correcto de Mercado Libre para tu producto. Si no lo sabés, se puede agregar una herramienta adicional que use `GET /sites/$SITE_ID/category_predictor/predict?title=...` para sugerirlo automáticamente.
- **Seguridad**: no subas tu `.env` ni `tokens.json` a un repositorio público — contienen credenciales sensibles. Agregalos a `.gitignore`.
