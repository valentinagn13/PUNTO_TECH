-- =============================================================================
-- Punto Tech · 01_schema.sql
-- Tipos, tablas, restricciones e índices.
--
-- Decisiones generales:
--   * Todo vive en el esquema "tienda". En Supabase ese esquema NO está expuesto
--     por la Data API (PostgREST), así que las claves publishable/anon no pueden
--     leer ni escribir estas tablas: solo nuestro backend (conexión directa).
--   * Dinero en COP sin decimales: numeric(12,0).
--   * Todas las tablas tienen created_at / updated_at (updated_at lo mantiene
--     un trigger definido en 02_logica.sql).
--   * IDs bigint identity; los pedidos además tienen un código legible (PT-000123).
-- =============================================================================

-- Extensiones en el esquema "extensions" (convención de Supabase; en un
-- PostgreSQL local se crea el esquema si no existe).
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto   WITH SCHEMA extensions; -- hash bcrypt para datos de prueba
CREATE EXTENSION IF NOT EXISTS citext     WITH SCHEMA extensions; -- correo/usuario sin distinguir mayúsculas
CREATE EXTENSION IF NOT EXISTS pg_trgm    WITH SCHEMA extensions; -- búsqueda aproximada ("samsun" → Samsung)
CREATE EXTENSION IF NOT EXISTS unaccent   WITH SCHEMA extensions; -- "audifonos" encuentra "audífonos"
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions; -- evitar ofertas solapadas por producto

CREATE SCHEMA IF NOT EXISTS tienda;
SET search_path = tienda, extensions, public;

-- -----------------------------------------------------------------------------
-- Tipos enumerados
-- -----------------------------------------------------------------------------
CREATE TYPE rol_usuario   AS ENUM ('cliente', 'admin');
CREATE TYPE estado_pedido AS ENUM ('pendiente', 'confirmado', 'en_camino', 'recibido', 'cancelado');
-- Para agregar una pasarela después: ALTER TYPE metodo_pago ADD VALUE 'tarjeta'; etc.
CREATE TYPE metodo_pago   AS ENUM ('contra_entrega');
CREATE TYPE estado_pago   AS ENUM ('pendiente', 'aprobado', 'rechazado', 'reembolsado', 'anulado');
CREATE TYPE tipo_oferta   AS ENUM ('porcentaje', 'precio_especial');
CREATE TYPE tipo_cupon    AS ENUM ('porcentaje', 'monto_fijo');

-- =============================================================================
-- CONFIGURACIÓN DE LA TIENDA (editable por el admin desde la BD)
-- =============================================================================
CREATE TABLE configuracion (
    clave        varchar(60)  PRIMARY KEY,
    valor        jsonb        NOT NULL,
    descripcion  varchar(200),
    created_at   timestamptz  NOT NULL DEFAULT now(),
    updated_at   timestamptz  NOT NULL DEFAULT now()
);
INSERT INTO configuracion (clave, valor, descripcion) VALUES
    ('costo_envio', '15000', 'Costo de envío fijo en COP para todo el país');

-- =============================================================================
-- USUARIOS
-- =============================================================================
CREATE TABLE usuarios (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username       citext       NOT NULL UNIQUE
                   CHECK (username ~ '^[A-Za-z0-9_.]{3,30}$'),
    email          citext       NOT NULL UNIQUE
                   CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    -- Solo se aceptan hashes bcrypt ($2a/$2b/$2y) o argon2: impide guardar
    -- una contraseña en texto plano por error.
    password_hash  text         NOT NULL
                   CHECK (password_hash ~ '^(\$2[aby]\$\d{2}\$.{53}|\$argon2(id|i|d)\$.+)$'),
    nombre         varchar(80)  NOT NULL,
    apellido       varchar(80)  NOT NULL,
    telefono       varchar(20)  CHECK (telefono ~ '^\+?[0-9 ]{7,15}$'),
    rol            rol_usuario  NOT NULL DEFAULT 'cliente',
    activo         boolean      NOT NULL DEFAULT true,
    ultimo_login   timestamptz,
    created_at     timestamptz  NOT NULL DEFAULT now(),
    updated_at     timestamptz  NOT NULL DEFAULT now()
);

-- Sesiones de "refresh token" (el backend guarda solo el hash SHA-256 del token).
-- Permite cerrar sesión de verdad y rotar tokens en cada renovación.
CREATE TABLE sesiones (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    usuario_id    bigint       NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    token_hash    char(64)     NOT NULL UNIQUE,
    expira_en     timestamptz  NOT NULL,
    revocada_en   timestamptz,
    user_agent    varchar(300),
    ip            inet,
    created_at    timestamptz  NOT NULL DEFAULT now(),
    updated_at    timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_sesiones_usuario ON sesiones (usuario_id) WHERE revocada_en IS NULL;

CREATE TABLE direcciones (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    usuario_id     bigint       NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    alias          varchar(40)  NOT NULL DEFAULT 'Casa',
    destinatario   varchar(120) NOT NULL,
    departamento   varchar(60)  NOT NULL,
    ciudad         varchar(80)  NOT NULL,
    direccion      varchar(200) NOT NULL,
    barrio         varchar(80),
    telefono       varchar(20)  NOT NULL CHECK (telefono ~ '^\+?[0-9 ]{7,15}$'),
    indicaciones   varchar(300),
    es_principal   boolean      NOT NULL DEFAULT false,
    created_at     timestamptz  NOT NULL DEFAULT now(),
    updated_at     timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_direcciones_usuario ON direcciones (usuario_id);
-- Máximo una dirección principal por usuario.
CREATE UNIQUE INDEX ux_direcciones_principal ON direcciones (usuario_id) WHERE es_principal;

-- =============================================================================
-- CATÁLOGO
-- =============================================================================
CREATE TABLE categorias (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    padre_id        bigint       REFERENCES categorias(id) ON DELETE RESTRICT,
    nombre          varchar(80)  NOT NULL,
    slug            varchar(90)  NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    descripcion     text,
    icono           varchar(50),            -- nombre de ícono (lucide) para el frontend
    imagen_url      text CHECK (imagen_url ~ '^(https?://|/)'),  -- URL absoluta o ruta del frontend
    orden           smallint     NOT NULL DEFAULT 0,
    destacada       boolean      NOT NULL DEFAULT false,  -- aparece en el inicio
    activa          boolean      NOT NULL DEFAULT true,
    meta_titulo     varchar(70),
    meta_descripcion varchar(160),
    created_at      timestamptz  NOT NULL DEFAULT now(),
    updated_at      timestamptz  NOT NULL DEFAULT now(),
    CHECK (padre_id IS NULL OR padre_id <> id),
    UNIQUE NULLS NOT DISTINCT (padre_id, nombre)
);
CREATE INDEX ix_categorias_padre ON categorias (padre_id);

CREATE TABLE marcas (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre      varchar(60)  NOT NULL UNIQUE,
    slug        varchar(70)  NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    logo_url    text CHECK (logo_url ~ '^https?://'),
    activa      boolean      NOT NULL DEFAULT true,
    created_at  timestamptz  NOT NULL DEFAULT now(),
    updated_at  timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE productos (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku                varchar(40)   NOT NULL UNIQUE,
    nombre             varchar(160)  NOT NULL,
    slug               varchar(180)  NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    descripcion_corta  varchar(300)  NOT NULL,
    descripcion        text          NOT NULL,
    categoria_id       bigint        NOT NULL REFERENCES categorias(id) ON DELETE RESTRICT,
    marca_id           bigint        NOT NULL REFERENCES marcas(id)     ON DELETE RESTRICT,
    precio             numeric(12,0) NOT NULL CHECK (precio > 0),       -- precio original (sin oferta)
    stock              integer       NOT NULL DEFAULT 0 CHECK (stock >= 0), -- nunca negativo
    stock_bajo_umbral  smallint      NOT NULL DEFAULT 5 CHECK (stock_bajo_umbral >= 0),
    -- Especificaciones flexibles: {"Pantalla": "6.7\" AMOLED", "RAM": "8 GB", ...}
    especificaciones   jsonb         NOT NULL DEFAULT '{}'::jsonb
                       CHECK (jsonb_typeof(especificaciones) = 'object'),
    garantia_meses     smallint      NOT NULL DEFAULT 12 CHECK (garantia_meses >= 0),
    activo             boolean       NOT NULL DEFAULT true,   -- ocultar sin borrar
    destacado          boolean       NOT NULL DEFAULT false,
    -- Contador desnormalizado para ordenar por popularidad sin agregaciones
    -- costosas. Lo mantienen los triggers de pedidos (suma al crear, resta al cancelar).
    unidades_vendidas  integer       NOT NULL DEFAULT 0 CHECK (unidades_vendidas >= 0),
    meta_titulo        varchar(70),   -- SEO (si es NULL se genera automáticamente)
    meta_descripcion   varchar(160),
    -- Columnas de búsqueda mantenidas por trigger (incluyen el nombre de la marca, sin tildes).
    busqueda           tsvector,
    nombre_normalizado text,
    created_at         timestamptz   NOT NULL DEFAULT now(),
    updated_at         timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_productos_categoria   ON productos (categoria_id) WHERE activo;
CREATE INDEX ix_productos_marca       ON productos (marca_id)     WHERE activo;
CREATE INDEX ix_productos_precio      ON productos (precio)       WHERE activo;
CREATE INDEX ix_productos_novedad     ON productos (created_at DESC) WHERE activo;
CREATE INDEX ix_productos_popularidad ON productos (unidades_vendidas DESC) WHERE activo;
CREATE INDEX ix_productos_busqueda    ON productos USING gin (busqueda);
CREATE INDEX ix_productos_trgm        ON productos USING gin (nombre_normalizado gin_trgm_ops);
CREATE INDEX ix_productos_specs       ON productos USING gin (especificaciones jsonb_path_ops);

CREATE TABLE producto_imagenes (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    producto_id  bigint       NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    url          text         NOT NULL CHECK (url ~ '^(https?://|/)'),  -- URL absoluta o ruta del frontend (/img/...)
    texto_alt    varchar(200),
    credito      varchar(300),          -- autor/licencia de la foto (obligatorio en CC BY)
    orden        smallint     NOT NULL DEFAULT 0,
    es_principal boolean      NOT NULL DEFAULT false,
    created_at   timestamptz  NOT NULL DEFAULT now(),
    updated_at   timestamptz  NOT NULL DEFAULT now(),
    -- Diferible: permite reordenar imágenes dentro de una transacción.
    CONSTRAINT uq_imagen_orden UNIQUE (producto_id, orden) DEFERRABLE INITIALLY IMMEDIATE
);
-- Máximo una imagen principal por producto (si no hay, se usa la de menor orden).
CREATE UNIQUE INDEX ux_imagen_principal ON producto_imagenes (producto_id) WHERE es_principal;

-- Ofertas / rebajas con vigencia. Se guarda el historial de ofertas pasadas.
CREATE TABLE ofertas (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    producto_id       bigint        NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    tipo              tipo_oferta   NOT NULL,
    -- porcentaje: 1..99  |  precio_especial: precio final en COP
    valor             numeric(12,2) NOT NULL,
    inicio            timestamptz   NOT NULL,
    fin               timestamptz   NOT NULL,
    etiqueta          varchar(40),                       -- p. ej. "Navidad Tech"
    es_oferta_del_dia boolean       NOT NULL DEFAULT false, -- sección con cuenta regresiva
    activa            boolean       NOT NULL DEFAULT true,
    created_at        timestamptz   NOT NULL DEFAULT now(),
    updated_at        timestamptz   NOT NULL DEFAULT now(),
    CHECK (fin > inicio),
    CHECK ((tipo = 'porcentaje' AND valor > 0 AND valor < 100)
        OR (tipo = 'precio_especial' AND valor > 0)),
    -- Un producto no puede tener dos ofertas activas que se crucen en el tiempo.
    CONSTRAINT ex_oferta_solapada EXCLUDE USING gist (
        producto_id WITH =,
        tstzrange(inicio, fin, '[)') WITH &&
    ) WHERE (activa)
);
CREATE INDEX ix_ofertas_vigencia ON ofertas (producto_id, inicio, fin) WHERE activa;
CREATE INDEX ix_ofertas_fin      ON ofertas (fin) WHERE activa;

-- =============================================================================
-- CARRITO Y FAVORITOS
-- =============================================================================
CREATE TABLE carrito_items (
    usuario_id   bigint      NOT NULL REFERENCES usuarios(id)  ON DELETE CASCADE,
    producto_id  bigint      NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    cantidad     integer     NOT NULL CHECK (cantidad BETWEEN 1 AND 99),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, producto_id)
);

CREATE TABLE favoritos (
    usuario_id   bigint      NOT NULL REFERENCES usuarios(id)  ON DELETE CASCADE,
    producto_id  bigint      NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, producto_id)
);
CREATE INDEX ix_favoritos_producto ON favoritos (producto_id);

-- =============================================================================
-- CUPONES
-- =============================================================================
CREATE TABLE cupones (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo            citext        NOT NULL UNIQUE CHECK (codigo ~ '^[A-Za-z0-9_-]{3,30}$'),
    descripcion       varchar(200),
    tipo              tipo_cupon    NOT NULL,
    valor             numeric(12,2) NOT NULL CHECK (valor > 0),
    monto_minimo      numeric(12,0) NOT NULL DEFAULT 0 CHECK (monto_minimo >= 0),
    descuento_maximo  numeric(12,0) CHECK (descuento_maximo > 0), -- tope para porcentajes
    inicio            timestamptz   NOT NULL,
    fin               timestamptz   NOT NULL,
    usos_maximos      integer       CHECK (usos_maximos > 0),     -- NULL = ilimitado
    usos_por_usuario  integer       NOT NULL DEFAULT 1 CHECK (usos_por_usuario > 0),
    activo            boolean       NOT NULL DEFAULT true,
    created_at        timestamptz   NOT NULL DEFAULT now(),
    updated_at        timestamptz   NOT NULL DEFAULT now(),
    CHECK (fin > inicio),
    CHECK (tipo <> 'porcentaje' OR valor < 100)
);

-- =============================================================================
-- PEDIDOS
-- =============================================================================
CREATE SEQUENCE pedido_codigo_seq START 1001;

CREATE TABLE pedidos (
    id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo              varchar(20)   NOT NULL UNIQUE
                        DEFAULT ('PT-' || lpad(nextval('tienda.pedido_codigo_seq')::text, 6, '0')),
    usuario_id          bigint        NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
    estado              estado_pedido NOT NULL DEFAULT 'pendiente',
    metodo_pago         metodo_pago   NOT NULL DEFAULT 'contra_entrega',
    -- Copia de la dirección al momento de comprar: si el usuario edita o borra
    -- su dirección después, el pedido conserva a dónde se envió.
    direccion_id        bigint        REFERENCES direcciones(id) ON DELETE SET NULL,
    envio_destinatario  varchar(120)  NOT NULL,
    envio_departamento  varchar(60)   NOT NULL,
    envio_ciudad        varchar(80)   NOT NULL,
    envio_direccion     varchar(200)  NOT NULL,
    envio_barrio        varchar(80),
    envio_telefono      varchar(20)   NOT NULL,
    envio_indicaciones  varchar(300),
    subtotal            numeric(12,0) NOT NULL CHECK (subtotal >= 0),
    descuento           numeric(12,0) NOT NULL DEFAULT 0 CHECK (descuento >= 0),
    costo_envio         numeric(12,0) NOT NULL DEFAULT 0 CHECK (costo_envio >= 0),
    total               numeric(12,0) NOT NULL,
    cupon_id            bigint        REFERENCES cupones(id) ON DELETE RESTRICT,
    notas               varchar(500),
    created_at          timestamptz   NOT NULL DEFAULT now(),
    updated_at          timestamptz   NOT NULL DEFAULT now(),
    CHECK (descuento <= subtotal),
    CHECK (total = subtotal - descuento + costo_envio)
);
CREATE INDEX ix_pedidos_usuario ON pedidos (usuario_id, created_at DESC);
CREATE INDEX ix_pedidos_estado  ON pedidos (estado, created_at DESC);
CREATE INDEX ix_pedidos_cupon   ON pedidos (cupon_id) WHERE cupon_id IS NOT NULL;

CREATE TABLE pedido_items (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pedido_id        bigint        NOT NULL REFERENCES pedidos(id)   ON DELETE CASCADE,
    producto_id      bigint        NOT NULL REFERENCES productos(id) ON DELETE RESTRICT,
    -- Copias para que el historial no cambie si luego se edita el producto.
    nombre_producto  varchar(160)  NOT NULL,
    sku              varchar(40)   NOT NULL,
    cantidad         integer       NOT NULL CHECK (cantidad > 0),
    precio_original  numeric(12,0) NOT NULL CHECK (precio_original > 0),
    precio_unitario  numeric(12,0) NOT NULL,   -- precio cobrado (con oferta) al momento de la compra
    subtotal         numeric(12,0) GENERATED ALWAYS AS (cantidad * precio_unitario) STORED,
    oferta_id        bigint        REFERENCES ofertas(id) ON DELETE SET NULL,
    created_at       timestamptz   NOT NULL DEFAULT now(),
    updated_at       timestamptz   NOT NULL DEFAULT now(),
    CHECK (precio_unitario > 0 AND precio_unitario <= precio_original),
    UNIQUE (pedido_id, producto_id)
);
CREATE INDEX ix_pedido_items_producto ON pedido_items (producto_id);

CREATE TABLE pedido_estados_historial (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pedido_id        bigint        NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    estado_anterior  estado_pedido,                 -- NULL en la creación
    estado_nuevo     estado_pedido NOT NULL,
    nota             varchar(300),
    cambiado_por     bigint        REFERENCES usuarios(id) ON DELETE SET NULL,
    created_at       timestamptz   NOT NULL DEFAULT now(),
    updated_at       timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_historial_pedido ON pedido_estados_historial (pedido_id, created_at);

-- Pagos: hoy solo "contra_entrega" (un registro pendiente que se aprueba al
-- entregar). Preparada para una pasarela: proveedor, referencia y respuesta cruda.
CREATE TABLE pagos (
    id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pedido_id            bigint        NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    metodo               metodo_pago   NOT NULL,
    estado               estado_pago   NOT NULL DEFAULT 'pendiente',
    monto                numeric(12,0) NOT NULL CHECK (monto >= 0),
    proveedor            varchar(40),          -- p. ej. 'wompi', 'mercadopago'
    referencia_externa   varchar(120) UNIQUE,  -- id de la transacción en la pasarela
    respuesta_proveedor  jsonb,                -- payload del webhook, para auditoría
    pagado_en            timestamptz,
    created_at           timestamptz   NOT NULL DEFAULT now(),
    updated_at           timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_pagos_pedido ON pagos (pedido_id);

-- =============================================================================
-- RESEÑAS
-- =============================================================================
CREATE TABLE resenas (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    usuario_id   bigint       NOT NULL REFERENCES usuarios(id)  ON DELETE CASCADE,
    producto_id  bigint       NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    calificacion smallint     NOT NULL CHECK (calificacion BETWEEN 1 AND 5),
    titulo       varchar(100),
    comentario   text         NOT NULL CHECK (char_length(btrim(comentario)) BETWEEN 3 AND 2000),
    created_at   timestamptz  NOT NULL DEFAULT now(),
    updated_at   timestamptz  NOT NULL DEFAULT now(),
    -- Regla: una reseña por usuario por producto (garantizada en la BD).
    CONSTRAINT uq_resena_usuario_producto UNIQUE (usuario_id, producto_id)
);
CREATE INDEX ix_resenas_producto ON resenas (producto_id, created_at DESC);
