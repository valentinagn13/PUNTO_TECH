# Punto Tech · Tienda en línea

Tienda de tecnología para Colombia (COP). El proyecto se construye por fases:

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Base de datos PostgreSQL (Supabase): esquema, reglas de negocio, datos de prueba | ✅ Entregada |
| 2 | Backend / API REST ([api/README.md](api/README.md)) | ✅ Entregada |
| 3 | Frontend para compradores (repositorio [PUNTO_TECH_STORE](https://github.com/valentinagn13/PUNTO_TECH_STORE)) | ✅ Entregada (en revisión) |

Este repositorio tiene el **backend** (`api/`) y la **base de datos** (`database/`). El frontend vive en su propio repositorio, [PUNTO_TECH_STORE](https://github.com/valentinagn13/PUNTO_TECH_STORE); en local se clona dentro de esta carpeta como `web/`.

## Inicio rápido

```bash
git clone https://github.com/valentinagn13/PUNTO_TECH.git && cd PUNTO_TECH
git clone https://github.com/valentinagn13/PUNTO_TECH_STORE.git web
cp .env.example .env        # completar DATABASE_URL, JWT_SECRET e INTERNAL_API_KEY
cp web/.env.example web/.env.local                         # misma INTERNAL_API_KEY
cd database && npm install && npm run db:setup && cd ..   # crea la BD (borra el esquema "tienda")
cd api && npm install && npm run dev                       # API en http://localhost:4000/api
cd web && npm install && npm run dev                       # (otra terminal) tienda en http://localhost:3000
```

## Stack propuesto

| Capa | Tecnología | Por qué |
|---|---|---|
| Base de datos | **PostgreSQL en Supabase** | Las reglas críticas (stock, reseñas, estados) viven en la BD con constraints y triggers, así se cumplen aunque el admin edite directo en la BD. |
| Backend | **Node.js + TypeScript + Fastify** | Fastify es de los frameworks HTTP más rápidos de Node, valida esquemas y tiene plugins oficiales de JWT, cookies y rate limit. |
| Acceso a datos | **Drizzle ORM** | Ligero y tipado, cercano al SQL. Lee el esquema existente (`drizzle-kit pull`), así que los scripts SQL siguen siendo la fuente de verdad, y llama sin fricción a funciones como `crear_pedido()`. Prisma maneja peor los triggers, vistas y funciones propias. |
| Validación | **Zod** | Esquemas compartidos entre API y frontend. |
| Autenticación | **JWT de vida corta + refresh token en cookie httpOnly**, contraseñas con **bcrypt** | Sin tokens accesibles desde JavaScript. bcrypt es compatible con los hashes de los datos de prueba. |
| Frontend | **Next.js (App Router) + TypeScript + Tailwind CSS** | Renderizado en servidor para el SEO de cada producto, `next/image` para lazy loading y transiciones rápidas. |
| UI | **Motion (Framer Motion)**, **Zustand** (carrito), **lucide** (íconos) | Animaciones suaves y estado del carrito sin peso extra. |

## Estructura

```
STORE_VALE/
├── .env.example            ← plantilla de variables (copiar como .env)
├── README.md
├── api/                    ← Fase 2: API REST (ver api/README.md)
├── web/                    ← Fase 3: tienda (repositorio aparte: PUNTO_TECH_STORE)
└── database/
    ├── DIAGRAMA_ER.md      ← diagrama de relaciones (Mermaid)
    ├── package.json
    ├── scripts/aplicar.mjs ← ejecuta los SQL contra DATABASE_URL
    └── sql/
        ├── 00_reset.sql    ← borra el esquema "tienda" (solo desarrollo)
        ├── 01_schema.sql   ← tipos, tablas, constraints, índices
        ├── 02_logica.sql   ← triggers, funciones (crear_pedido…), vistas
        ├── 03_seed.sql     ← datos de prueba
        ├── 03b_imagenes.sql← fotos de muestra de los productos (generado por web/scripts)
        ├── 04_pruebas.sql  ← verifica las reglas de negocio (no deja cambios)
        ├── 05_pagos_en_linea.sql ← pago en línea con Bold (incremental)
        └── 06_pedido_whatsapp.sql← pedido por WhatsApp (incremental)
```

## Fase 1: cómo instalar la base de datos

Requisitos: Node.js 20.6 o superior.

1. Copia `.env.example` como `.env` y completa `DATABASE_URL`. En Supabase: botón **Connect** → **Session pooler** → copia la URI y reemplaza `[YOUR-PASSWORD]` por la contraseña de la base de datos.
2. Instala y ejecuta:
   ```bash
   cd database
   npm install
   npm run db:setup   # reinicia el esquema, crea todo, carga datos y corre las pruebas
   npm run db:test    # (opcional) vuelve a correr solo las pruebas
   ```

**Alternativa sin Node:** en Supabase → *SQL Editor*, pega y ejecuta en orden `01_schema.sql`, `02_logica.sql`, `03_seed.sql`, `03b_imagenes.sql` y `04_pruebas.sql`.

> Todo se crea en el esquema **`tienda`**, que no está expuesto por la Data API de Supabase. Así, las claves *publishable* y *anon* no dan acceso a usuarios, pedidos ni contraseñas: solo el backend, conectado directo a PostgreSQL, puede leer y escribir.

### Usuarios de prueba

Contraseña de todos: **`PuntoTech2026!`**

- Admin: `admin@example.com`
- Clientes: `valegomez@example.com`, `santirodriguez@example.com`, `camimartinez@example.com`… (20 en total, ver `03_seed.sql`)

### Qué incluyen los datos de prueba

- 9 categorías principales y 23 subcategorías, 25 marcas.
- 59 productos con precios reales en COP y especificaciones; 58 están visibles y 1 inactivo. Cada uno tiene de 2 a 4 imágenes.
- Casos de stock: 5 agotados, 12 con poco stock y el resto disponible. El Xiaomi C500 Pro se agota con un pedido pendiente.
- 16 ofertas: 10 vigentes, 4 "del día" con cuenta regresiva, 1 vencida y 1 programada. Una de las vigentes es de un producto agotado.
- 4 cupones: `BIENVENIDA10`, `NAVIDAD15`, `TECH50K` y `VENCIDO2025`.
- 21 usuarios (1 admin y 20 clientes con nombres y direcciones de distintas ciudades del país).
- 38 pedidos: 22 recibidos, 4 en camino, 3 confirmados, 5 pendientes y 4 cancelados, cada uno con su historial de estados.
- 25 reseñas, todas de pedidos recibidos. También hay carritos guardados y favoritos.

## Reglas de negocio garantizadas en la BD

| Regla | Mecanismo |
|---|---|
| Contraseñas nunca en texto plano | `CHECK` que solo acepta hashes bcrypt/argon2 |
| Stock nunca negativo | `CHECK (stock >= 0)` + `UPDATE` condicional atómico al crear ítems |
| Compra segura | `crear_pedido()`: una sola transacción, bloqueo de filas ordenado, precios y envío calculados en la BD (nunca los del cliente) |
| Envío | `tienda.configuracion` (`costo_envio` = $15.000), editable sin tocar código |
| Cupones | `validar_cupon()`: vigencia, mínimo de compra, tope, usos totales y por usuario |
| Cancelar restituye stock | Trigger al pasar a `cancelado` (también anula el pago) |
| Transiciones de estado válidas | Trigger: `pendiente → confirmado → en_camino → recibido`; cancelable antes de `recibido` |
| Historial de estados | Trigger que registra cada cambio con fecha, nota y responsable |
| Reseña solo con pedido recibido | Trigger `trg_resenas_validar` |
| Una reseña por usuario y producto | `UNIQUE (usuario_id, producto_id)` |
| Ofertas sin solapes | `EXCLUDE USING gist` por producto y rango de fechas |
| Una dirección e imagen principal | Índices únicos parciales |
| Ítems de pedido inmutables | Trigger que bloquea su edición |

Las funciones lanzan códigos de error propios (`PT400`, `PT403`, `PT404`, `PT409`) que el backend traducirá a respuestas HTTP.

## Operaciones del admin (SQL Editor de Supabase)

```sql
-- Cambiar el costo de envío (hoy $15.000 fijo para todo el país)
UPDATE tienda.configuracion SET valor = '18000' WHERE clave = 'costo_envio';

-- Ver pedidos nuevos
SELECT codigo, estado, total, envio_ciudad, envio_telefono, created_at
FROM tienda.pedidos WHERE estado = 'pendiente' ORDER BY created_at;

-- Avanzar un pedido (queda en el historial)
SELECT tienda.cambiar_estado_pedido(
  (SELECT id FROM tienda.pedidos WHERE codigo = 'PT-001035'), 'confirmado', NULL, 'Confirmado por WhatsApp');

-- Ajustar stock o precio
UPDATE tienda.productos SET stock = stock + 10 WHERE sku = 'JBL-GO4';

-- Ocultar un producto sin borrarlo
UPDATE tienda.productos SET activo = false WHERE sku = 'MOT-G05-128';

-- Crear una oferta del día (termina a medianoche, hora de Colombia)
INSERT INTO tienda.ofertas (producto_id, tipo, valor, inicio, fin, etiqueta, es_oferta_del_dia)
SELECT id, 'porcentaje', 20, now(),
       (date_trunc('day', now() AT TIME ZONE 'America/Bogota') + interval '1 day') AT TIME ZONE 'America/Bogota',
       'Oferta del día', true
FROM tienda.productos WHERE sku = 'LOG-MXM3S';

-- Renovar las ofertas del día de los datos de prueba (vencen 24 h después de cargarlos)
UPDATE tienda.ofertas SET fin = now() + interval '1 day' WHERE es_oferta_del_dia;
```

## Fotos de muestra

Las fotos de los productos son **reales pero de muestra**: vienen de Wikimedia Commons con licencias libres (CC0, dominio público, CC BY y CC BY-SA), recortadas a 800×800 en WebP y guardadas en `web/public/img/productos`. El crédito de cada foto (autor y licencia) se guarda en `producto_imagenes.credito` y se muestra en la ficha del producto, como exigen esas licencias.

Antes de lanzar la tienda **hay que reemplazarlas por fotos propias** o del proveedor: algunas muestran un modelo parecido y no el exacto. Para cambiarlas basta con actualizar `producto_imagenes` (la columna `url` acepta rutas `/img/...` o URLs absolutas, por ejemplo de Supabase Storage).

## Despliegue en Vercel

Son **dos proyectos de Vercel**: primero la API y luego la tienda, que usa la URL de la API.

### 1. API (este repositorio)

1. En Vercel: **Add New → Project** → importa `PUNTO_TECH`.
2. **Root Directory: `api`**. Vercel reconoce Fastify solo y usa `api/index.ts` como entrada (en local se usa `src/server.ts`); no hace falta cambiar los comandos.
3. **Environment Variables** (las mismas del `.env`, con estos valores de producción). `NODE_ENV` no hace falta: en Vercel la API ya funciona en modo producción.

   | Variable | Valor |
   |---|---|
   | `DATABASE_URL` | Supabase → **Connect → Transaction pooler** (puerto **6543**). Las funciones sin servidor abren muchas conexiones cortas y el *transaction pooler* está hecho para eso. |
   | `DB_POOL_MAX` | `3` |
   | `JWT_SECRET`, `INTERNAL_API_KEY` | claves nuevas para producción (ver comandos en `.env.example`) |
   | `TRUST_PROXY` | `true` |
   | `CORS_ORIGINS` | URL de la tienda, p. ej. `https://punto-tech-store.vercel.app` |
   | `WEB_URL` | la misma URL de la tienda (https: a ella vuelve el cliente después de pagar con Bold) |
   | `BOLD_LLAVE_IDENTIDAD`, `BOLD_LLAVE_SECRETA` | llaves de Bold (de pruebas hasta salir a vender) |
   | `CRON_SECRET` | clave aleatoria de 16+ caracteres |

4. Despliega y prueba `https://<tu-api>.vercel.app/api/tienda`.

**Vencimiento de pagos.** En Vercel la API no corre todo el tiempo, así que el temporizador que cancela los pedidos sin pagar (reserva de 30 min) no existe allá. Lo reemplaza la ruta `GET /api/tareas/vencer-pagos`, protegida con `CRON_SECRET`. `api/vercel.json` la programa una vez al día, que es lo máximo del plan gratuito (Hobby) de Vercel. Para que se ejecute cada 2 minutos, prográmala desde Supabase (**Integrations → Cron**, o en el SQL Editor con las extensiones `pg_cron` y `pg_net` activadas):

```sql
SELECT cron.schedule('vencer-pagos', '*/2 * * * *', $$
  SELECT net.http_get(
    url := 'https://<tu-api>.vercel.app/api/tareas/vencer-pagos',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'));
$$);
```

**Webhook de Bold.** En el panel de Bold → Integraciones → Webhooks, registra `https://<tu-api>.vercel.app/api/pagos/bold/webhook` y usa "Probar el webhook".

### 2. Tienda (repositorio PUNTO_TECH_STORE)

1. **Add New → Project** → importa `PUNTO_TECH_STORE` (Next.js se detecta solo).
2. Variables:

   | Variable | Valor |
   |---|---|
   | `API_URL` | `https://<tu-api>.vercel.app/api` |
   | `INTERNAL_API_KEY` | la misma de la API |
   | `NEXT_PUBLIC_SITE_URL` | URL de la tienda |
   | `NEXT_PUBLIC_WHATSAPP` | `573113630754` |

3. Despliega. Después vuelve a la API y confirma que `CORS_ORIGINS` y `WEB_URL` tengan la URL final de la tienda; si las cambias, haz **Redeploy** de la API.

### Base de datos

Ya vive en Supabase: no se despliega. Los cambios nuevos se aplican desde tu PC con `cd database && npm run db:migrar`.
