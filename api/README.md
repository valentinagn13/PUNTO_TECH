# Punto Tech · API REST

Node.js + TypeScript + Fastify + Drizzle ORM sobre PostgreSQL (Supabase).

## Ejecutar

```bash
cd api
npm install
npm run dev        # desarrollo con recarga automática → http://localhost:4000/api
npm test           # 28 pruebas de integración (BD temporal en memoria; no tocan Supabase)
npm run build && npm start   # producción
```

Lee las variables de `../.env`: `DATABASE_URL` y `JWT_SECRET` son obligatorias. Las opcionales están en `../.env.example`.

## Estructura

```
src/
├── server.ts            arranque y apagado ordenado
├── app.ts               plugins (seguridad, CORS, rate limit, JWT) y registro de rutas
├── config.ts            variables de entorno validadas
├── db/                  conexión (pool) y definición Drizzle de tablas/vistas
├── lib/                 errores, autenticación, paginación, datos de Colombia
└── modulos/             auth, catalogo, resenas, carrito, favoritos, direcciones, pedidos, pagos (Bold), tienda
test/                    pruebas de integración
```

## Convenciones

- Prefijo `/api`. JSON con nombres en camelCase. Precios en COP como números enteros.
- **Listas paginadas:** `?pagina=1&porPagina=24` → `{ datos: [...], paginacion: { pagina, porPagina, total, totalPaginas } }`.
- **Errores:** `{ "error": { "codigo": "STOCK_INSUFICIENTE", "mensaje": "texto para mostrar al cliente", "detalles": ... } }`.

  | HTTP | Cuándo |
  |---|---|
  | 400 | Datos inválidos (`VALIDACION` trae `detalles: [{ campo, mensaje }]`) |
  | 401 | Sin sesión o token vencido |
  | 403 | No permitido (p. ej. reseñar sin haber recibido el producto) |
  | 404 | No existe (o no es tuyo) |
  | 409 | Conflicto: stock insuficiente, ya reseñado, cupón usado, correo registrado… |
  | 429 | Demasiadas peticiones |

- **Sesión:** `POST /auth/login` devuelve un `accessToken` (15 min) y deja una cookie httpOnly `pt_refresh` (30 días). El frontend:
  1. guarda el `accessToken` **en memoria** (no en localStorage);
  2. lo envía como `Authorization: Bearer <token>`;
  3. al recibir 401 llama a `POST /auth/refresh` con `credentials: 'include'` y reintenta.

  El refresh token rota en cada uso. Si alguien reutiliza uno viejo, se cierran todas las sesiones del usuario.

## Endpoints

🔓 público · 🔐 requiere sesión

### Tienda
| Método | Ruta | Descripción |
|---|---|---|
| 🔓 GET | `/salud` | Estado de la API y la BD |
| 🔓 GET | `/tienda` | Costo de envío, WhatsApp, métodos de pago, departamentos |

### Autenticación (`/auth`)
| Método | Ruta | Descripción |
|---|---|---|
| 🔓 POST | `/auth/registro` | `{ username, email, password, nombre, apellido, telefono? }` → 201 + sesión. Contraseña: 8+ caracteres con letra y número. Máx. 10/hora por IP |
| 🔓 POST | `/auth/login` | `{ usuario (correo o username), password }`. **Máx. 10 intentos / 15 min por IP** |
| 🔓 POST | `/auth/refresh` | Nuevo access token usando la cookie |
| 🔓 POST | `/auth/logout` | Cierra la sesión (204) |
| 🔐 GET | `/auth/yo` | Usuario actual |

### Catálogo
| Método | Ruta | Descripción |
|---|---|---|
| 🔓 GET | `/inicio` | Categorías destacadas, ofertas del día (con `terminaEn` para la cuenta regresiva), más vendidos, recién llegados, ofertas |
| 🔓 GET | `/categorias` | Árbol de categorías con subcategorías y cantidad de productos |
| 🔓 GET | `/categorias/:slug` | Detalle + filtros disponibles (marcas, rango de precio) |
| 🔓 GET | `/marcas` | Marcas con productos |
| 🔓 GET | `/productos` | Listado. Filtros: `q`, `categoria` (incluye subcategorías), `marca=jbl,sony`, `precioMin`, `precioMax`, `enOferta=true`, `disponible=true`. `orden`: `relevancia`, `popularidad`, `novedad`, `precio_asc`, `precio_desc`, `calificacion`, `descuento`. Los agotados van al final |
| 🔓 GET | `/productos/:slug` | Detalle: imágenes, especificaciones, oferta, calificación con distribución, SEO, relacionados y `puedeResenar` (si se envía token) |
| 🔓 GET | `/ofertas` | Productos en oferta (mismos filtros) |
| 🔓 GET | `/ofertas/del-dia` | Ofertas del día + `terminaEn` |
| 🔓 GET | `/sitemap` | Slugs para el sitemap.xml |

La búsqueda ignora tildes ("audifonos" → "Audífonos"), busca en nombre, marca y descripción, y tolera errores de tipeo ("samsumg galaxi" → Samsung Galaxy).

### Reseñas
| Método | Ruta | Descripción |
|---|---|---|
| 🔓 GET | `/productos/:slug/resenas` | `orden`: `recientes`, `mejores`, `peores`. El autor aparece como "Valentina G." |
| 🔐 POST | `/productos/:slug/resenas` | `{ calificacion 1-5, titulo?, comentario }`. 403 si no recibió el producto, 409 si ya lo reseñó |
| 🔐 PATCH | `/productos/:slug/resenas/mia` | Editar la reseña propia |

### Carrito
| Método | Ruta | Descripción |
|---|---|---|
| 🔓 POST | `/carrito/cotizar` | `{ items: [{ productoId, cantidad }] }` → precios, stock, subtotal, envío y total reales para el carrito de un visitante (sirve para el mensaje de WhatsApp) |
| 🔐 GET | `/carrito` | Carrito guardado con totales |
| 🔐 PUT | `/carrito/items/:productoId` | `{ cantidad }`: fija la cantidad (409 si supera el stock) |
| 🔐 DELETE | `/carrito/items/:productoId` | Quitar producto |
| 🔐 DELETE | `/carrito` | Vaciar |
| 🔐 POST | `/carrito/fusionar` | Une el carrito de visitante al iniciar sesión |
| 🔐 POST | `/carrito/cupon` | `{ codigo }`: vista previa del descuento (no lo consume) |

Cada ítem del resumen trae `problema` (`"Producto agotado"`, `"Solo quedan 2 unidades"`…) y el resumen trae `puedeComprar`.

### Pedidos
| Método | Ruta | Descripción |
|---|---|---|
| 🔐 POST | `/pedidos` | `{ direccionId, cupon?, notas?, metodoPago? }`: crea el pedido **con el carrito guardado**, envío $15.000. `metodoPago`: `contra_entrega` (por defecto) , `bold` (queda `esperando_pago` con el stock reservado) o `whatsapp` (queda `pendiente` con el stock apartado; el pago se acuerda en el chat y no vence solo). Devuelve 201 con el detalle |
| 🔐 GET | `/pedidos` | Mis pedidos (`?estado=en_camino`) con estado y vista previa de productos |
| 🔐 GET | `/pedidos/:codigo` | Detalle: ítems, dirección, pago, historial de estados y `puedeResenar` por ítem |
| 🔐 POST | `/pedidos/:codigo/cancelar` | Solo si está `pendiente` o `esperando_pago` (si no, 409 con indicación de escribir por WhatsApp) |

### Pago en línea con Bold

Se activa al poner `BOLD_LLAVE_IDENTIDAD` y `BOLD_LLAVE_SECRETA` en el `.env` (si faltan, `/tienda` solo ofrece contra entrega).

| | Ruta | Descripción |
|---|---|---|
| 🔐 POST | `/pedidos/:codigo/pago-bold` | Datos para abrir el Botón de pagos: `orderId` nuevo por intento (`PT-001234-a1b2c3d4`), monto, `integritySignature` (SHA256 de orderId+monto+COP+llave secreta). Antes confirma con Bold que no haya un pago en curso |
| 🔐 GET | `/pedidos/:codigo/pago` | Estado del pago. Si sigue pendiente, consulta a Bold (`payment-voucher`) y aplica el resultado |
| POST | `/pagos/bold/webhook` | Notificaciones de Bold. Verifica `x-bold-signature` (HMAC-SHA256 del cuerpo en Base64 con la llave secreta), es idempotente e ignora ventas que no son de la tienda |

- **Reserva:** el pedido queda `esperando_pago` con el stock descontado `BOLD_MINUTOS_RESERVA` minutos (30). Cada minuto la API cancela los vencidos y devuelve el stock; si el cliente ya abrió la pasarela, primero pregunta a Bold (si el pago entró lo aplica, si sigue en proceso espera hasta 24 h).
- **Pagado:** `esperando_pago → confirmado`, con el pago `aprobado`.
- **Casos raros** (pago de un pedido ya cancelado, monto distinto, pago doble): el pedido no cambia y el pago queda marcado. Se revisan en Supabase con `SELECT * FROM tienda.v_pagos_por_revisar;`.
- **Webhook en el panel de Bold:** Integraciones → Webhooks → `https://TU-DOMINIO/api/pagos/bold/webhook`. Bold necesita una URL pública con HTTPS (en local no llega; la página del pedido usa la consulta de estado como respaldo).

### Direcciones y favoritos
| Método | Ruta | Descripción |
|---|---|---|
| 🔐 GET / POST | `/direcciones` | Listar / crear. Valida departamento (los 33 de Colombia) y teléfono colombiano |
| 🔐 PATCH / DELETE | `/direcciones/:id` | Editar / borrar (si se borra la principal, otra toma su lugar) |
| 🔐 GET | `/favoritos` | Productos favoritos |
| 🔐 PUT / DELETE | `/favoritos/:productoId` | Agregar / quitar |

## Seguridad

- Contraseñas con bcrypt (costo 12). Usuario inexistente y contraseña incorrecta dan la misma respuesta en el mismo tiempo, así no se puede saber qué correos están registrados.
- Los precios, el envío y los descuentos se calculan siempre en la base de datos; el cliente solo envía ids y cantidades.
- Helmet (cabeceras de seguridad), CORS restringido a `CORS_ORIGINS`, cuerpo máximo de 100 KB.
- Límite global de 300 peticiones por minuto por IP, más límites propios en login, registro y creación de pedidos.
- La IP del cliente se toma de `X-Forwarded-For` solo si la petición viene de un proxy de confianza (`TRUST_PROXY`, por defecto la misma máquina: el frontend reenvía `/api/*`). Así nadie puede falsear su IP para saltarse los límites.
- Las peticiones del servidor del frontend (render del catálogo) llevan la cabecera `x-internal-key` con `INTERNAL_API_KEY` y no cuentan para el límite. La clave se compara en tiempo constante y nunca llega al navegador.
- Los logs nunca incluyen contraseñas, tokens ni cookies.
