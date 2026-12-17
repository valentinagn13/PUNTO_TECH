-- =============================================================================
-- Punto Tech · 02_logica.sql
-- Reglas de negocio garantizadas en la base de datos: triggers, funciones y vistas.
--
-- Códigos de error propios (SQLSTATE) para que el backend los traduzca a HTTP:
--   PT400  datos inválidos                 → 400/422
--   PT403  acción no permitida             → 403
--   PT404  recurso no encontrado           → 404
--   PT409  conflicto (stock insuficiente…) → 409
-- =============================================================================
SET search_path = tienda, extensions, public;

-- =============================================================================
-- 1. updated_at automático en TODAS las tablas que tengan esa columna
-- =============================================================================
CREATE FUNCTION fn_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END $$;

DO $$
DECLARE t record;
BEGIN
    FOR t IN
        SELECT c.table_name
        FROM information_schema.columns c
        JOIN information_schema.tables tb
          ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
        WHERE c.table_schema = 'tienda' AND c.column_name = 'updated_at'
          AND tb.table_type = 'BASE TABLE'
    LOOP
        EXECUTE format(
            'CREATE TRIGGER trg_%1$s_updated_at BEFORE UPDATE ON tienda.%1$I
             FOR EACH ROW EXECUTE FUNCTION tienda.fn_set_updated_at()', t.table_name);
    END LOOP;
END $$;

-- =============================================================================
-- 2. Categorías: máximo dos niveles (categoría → subcategoría), sin ciclos
-- =============================================================================
CREATE FUNCTION fn_categoria_validar_jerarquia() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
BEGIN
    IF NEW.padre_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM categorias WHERE id = NEW.padre_id AND padre_id IS NOT NULL) THEN
            RAISE EXCEPTION 'Solo se permiten dos niveles: la categoría padre ya es una subcategoría'
                USING ERRCODE = 'PT400';
        END IF;
        IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM categorias WHERE padre_id = NEW.id) THEN
            RAISE EXCEPTION 'La categoría "%" tiene subcategorías y no puede volverse subcategoría', NEW.nombre
                USING ERRCODE = 'PT400';
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_categorias_jerarquia
BEFORE INSERT OR UPDATE OF padre_id ON categorias
FOR EACH ROW EXECUTE FUNCTION fn_categoria_validar_jerarquia();

-- =============================================================================
-- 3. Productos: columnas de búsqueda y SEO por defecto
-- =============================================================================
CREATE FUNCTION fn_producto_preparar() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_marca text;
BEGIN
    SELECT nombre INTO v_marca FROM marcas WHERE id = NEW.marca_id;

    NEW.nombre_normalizado := lower(unaccent(NEW.nombre || ' ' || coalesce(v_marca, '')));
    NEW.busqueda :=
           setweight(to_tsvector('spanish', unaccent(NEW.nombre)), 'A')
        || setweight(to_tsvector('spanish', unaccent(coalesce(v_marca, ''))), 'A')
        || setweight(to_tsvector('spanish', unaccent(NEW.descripcion_corta)), 'B')
        || setweight(to_tsvector('spanish', unaccent(NEW.descripcion)), 'C');

    -- SEO: si el admin no definió título/descripción, se generan.
    IF NEW.meta_titulo IS NULL OR btrim(NEW.meta_titulo) = '' THEN
        NEW.meta_titulo := left(NEW.nombre, 56) || ' | Punto Tech';
    END IF;
    IF NEW.meta_descripcion IS NULL OR btrim(NEW.meta_descripcion) = '' THEN
        NEW.meta_descripcion := left(NEW.descripcion_corta, 160);
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_productos_preparar
BEFORE INSERT OR UPDATE OF nombre, descripcion_corta, descripcion, marca_id, meta_titulo, meta_descripcion
ON productos
FOR EACH ROW EXECUTE FUNCTION fn_producto_preparar();

-- Si cambia el nombre de una marca, se recalcula la búsqueda de sus productos.
CREATE FUNCTION fn_marca_refrescar_productos() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
BEGIN
    UPDATE productos SET marca_id = marca_id WHERE marca_id = NEW.id;
    RETURN NULL;
END $$;

CREATE TRIGGER trg_marcas_refrescar
AFTER UPDATE OF nombre ON marcas
FOR EACH ROW WHEN (OLD.nombre IS DISTINCT FROM NEW.nombre)
EXECUTE FUNCTION fn_marca_refrescar_productos();

-- =============================================================================
-- 4. Ofertas y precios
-- =============================================================================
-- Precio final según la oferta. Los porcentajes se redondean a la centena
-- (precios "colombianos": $1.062.400 en vez de $1.062.415).
CREATE FUNCTION calcular_precio_oferta(p_precio numeric, p_tipo tipo_oferta, p_valor numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN p_tipo IS NULL THEN p_precio
        WHEN p_tipo = 'porcentaje' THEN
            GREATEST(1, LEAST(p_precio, round(p_precio * (100 - p_valor) / 100 / 100) * 100))
        ELSE LEAST(p_precio, round(p_valor))
    END
$$;

-- Un precio especial debe ser menor que el precio original del producto.
CREATE FUNCTION fn_oferta_validar() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE v_precio numeric;
BEGIN
    IF NEW.tipo = 'precio_especial' THEN
        SELECT precio INTO v_precio FROM productos WHERE id = NEW.producto_id;
        IF NEW.valor >= v_precio THEN
            RAISE EXCEPTION 'El precio especial (%) debe ser menor al precio del producto (%)', NEW.valor, v_precio
                USING ERRCODE = 'PT400';
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_ofertas_validar
BEFORE INSERT OR UPDATE OF tipo, valor, producto_id ON ofertas
FOR EACH ROW EXECUTE FUNCTION fn_oferta_validar();

-- Cotiza una lista de ítems con los precios vigentes. La usa crear_pedido y
-- también sirve al backend para mostrar el total real del carrito.
--   p_items: [{"producto_id": 1, "cantidad": 2}, ...]  (ids repetidos se suman)
CREATE FUNCTION cotizar_items(p_items jsonb)
RETURNS TABLE (
    producto_id     bigint,
    cantidad        integer,
    nombre          varchar,
    sku             varchar,
    activo          boolean,
    stock           integer,
    precio_original numeric,
    precio_final    numeric,
    oferta_id       bigint,
    subtotal        numeric
)
LANGUAGE sql STABLE SET search_path = tienda, extensions, public AS $$
    WITH solicitados AS (
        SELECT (e->>'producto_id')::bigint     AS producto_id,
               sum((e->>'cantidad')::int)::int AS cantidad
        FROM jsonb_array_elements(p_items) e
        GROUP BY 1
    )
    SELECT s.producto_id,
           s.cantidad,
           p.nombre,
           p.sku,
           p.activo,
           p.stock,
           p.precio,
           calcular_precio_oferta(p.precio, o.tipo, o.valor),
           o.id,
           s.cantidad * calcular_precio_oferta(p.precio, o.tipo, o.valor)
    FROM solicitados s
    LEFT JOIN productos p ON p.id = s.producto_id
    LEFT JOIN LATERAL (
        SELECT o.id, o.tipo, o.valor
        FROM ofertas o
        WHERE o.producto_id = s.producto_id
          AND o.activa AND now() >= o.inicio AND now() < o.fin
        LIMIT 1
    ) o ON true
    ORDER BY s.producto_id
$$;

-- =============================================================================
-- 5. Stock: descuento seguro al crear ítems y bloqueo de cambios posteriores
-- =============================================================================
-- El UPDATE condicional (stock >= cantidad) es atómico: si dos compras compiten
-- por la última unidad, la segunda espera el bloqueo de fila, re-evalúa la
-- condición y falla. Además el CHECK (stock >= 0) es la última barrera.
CREATE FUNCTION fn_item_descontar_stock() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_estado estado_pedido;
    v_disponible integer;
BEGIN
    SELECT estado INTO v_estado FROM pedidos WHERE id = NEW.pedido_id;
    IF v_estado IS DISTINCT FROM 'pendiente' THEN
        RAISE EXCEPTION 'Solo se pueden agregar productos a pedidos pendientes'
            USING ERRCODE = 'PT403';
    END IF;

    UPDATE productos
       SET stock = stock - NEW.cantidad,
           unidades_vendidas = unidades_vendidas + NEW.cantidad
     WHERE id = NEW.producto_id
       AND activo
       AND stock >= NEW.cantidad;

    IF NOT FOUND THEN
        SELECT stock INTO v_disponible FROM productos WHERE id = NEW.producto_id;
        RAISE EXCEPTION 'Stock insuficiente para "%": disponibles %, solicitados %',
              NEW.nombre_producto, coalesce(v_disponible, 0), NEW.cantidad
            USING ERRCODE = 'PT409';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_pedido_items_stock
BEFORE INSERT ON pedido_items
FOR EACH ROW EXECUTE FUNCTION fn_item_descontar_stock();

-- Los ítems son un registro histórico: no se editan. Solo se pueden borrar
-- si el pedido está cancelado (stock ya restituido) o al borrar el pedido.
CREATE FUNCTION fn_item_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE v_estado estado_pedido;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (NEW.pedido_id, NEW.producto_id, NEW.cantidad, NEW.precio_unitario, NEW.precio_original)
           IS DISTINCT FROM
           (OLD.pedido_id, OLD.producto_id, OLD.cantidad, OLD.precio_unitario, OLD.precio_original) THEN
            RAISE EXCEPTION 'Los ítems de un pedido no se pueden modificar; cancele el pedido y cree uno nuevo'
                USING ERRCODE = 'PT403';
        END IF;
        RETURN NEW;
    END IF;

    -- DELETE
    SELECT estado INTO v_estado FROM pedidos WHERE id = OLD.pedido_id;
    IF FOUND AND v_estado <> 'cancelado' THEN
        RAISE EXCEPTION 'Solo se pueden borrar ítems de pedidos cancelados'
            USING ERRCODE = 'PT403';
    END IF;
    RETURN OLD;
END $$;

CREATE TRIGGER trg_pedido_items_proteger
BEFORE UPDATE OR DELETE ON pedido_items
FOR EACH ROW EXECUTE FUNCTION fn_item_proteger();

-- =============================================================================
-- 6. Estados del pedido: transiciones válidas, historial, stock y pagos
-- =============================================================================
--   pendiente → confirmado → en_camino → recibido
--        ↘           ↘            ↘
--                    cancelado        (recibido y cancelado son finales)
CREATE FUNCTION fn_pedido_validar_transicion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_valida boolean;
BEGIN
    IF NEW.estado = OLD.estado THEN
        RETURN NEW;
    END IF;
    v_valida := CASE OLD.estado
                    WHEN 'pendiente'  THEN NEW.estado IN ('confirmado', 'cancelado')
                    WHEN 'confirmado' THEN NEW.estado IN ('en_camino', 'cancelado')
                    WHEN 'en_camino'  THEN NEW.estado IN ('recibido', 'cancelado')
                    ELSE false
                END;
    IF NOT v_valida THEN
        RAISE EXCEPTION 'Transición de estado no permitida: % → %', OLD.estado, NEW.estado
            USING ERRCODE = 'PT403';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_pedidos_transicion
BEFORE UPDATE OF estado ON pedidos
FOR EACH ROW EXECUTE FUNCTION fn_pedido_validar_transicion();

-- Registra el historial y aplica efectos del nuevo estado.
-- Quién cambió y por qué se leen de variables de sesión opcionales que fija
-- cambiar_estado_pedido() (o el backend con set_config(..., true)).
CREATE FUNCTION fn_pedido_despues_estado() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_usuario bigint := nullif(current_setting('tienda.usuario_id', true), '')::bigint;
    v_nota    text   := nullif(current_setting('tienda.nota_estado', true), '');
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.estado = OLD.estado THEN
        RETURN NULL;
    END IF;

    INSERT INTO pedido_estados_historial (pedido_id, estado_anterior, estado_nuevo, nota, cambiado_por)
    VALUES (NEW.id,
            CASE WHEN TG_OP = 'UPDATE' THEN OLD.estado END,
            NEW.estado,
            CASE WHEN TG_OP = 'INSERT' THEN coalesce(v_nota, 'Pedido creado') ELSE v_nota END,
            coalesce(v_usuario, CASE WHEN TG_OP = 'INSERT' THEN NEW.usuario_id END));

    IF NEW.estado = 'cancelado' THEN
        -- Restituir stock y descontar de "vendidos".
        UPDATE productos p
           SET stock = p.stock + i.cantidad,
               unidades_vendidas = GREATEST(0, p.unidades_vendidas - i.cantidad)
          FROM pedido_items i
         WHERE i.pedido_id = NEW.id AND p.id = i.producto_id;

        UPDATE pagos SET estado = 'anulado'
         WHERE pedido_id = NEW.id AND estado = 'pendiente';

    ELSIF NEW.estado = 'recibido' THEN
        -- Contra entrega: el pago se recibe al entregar.
        UPDATE pagos SET estado = 'aprobado', pagado_en = now()
         WHERE pedido_id = NEW.id AND metodo = 'contra_entrega' AND estado = 'pendiente';
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER trg_pedidos_estado_insert
AFTER INSERT ON pedidos
FOR EACH ROW EXECUTE FUNCTION fn_pedido_despues_estado();

CREATE TRIGGER trg_pedidos_estado_update
AFTER UPDATE OF estado ON pedidos
FOR EACH ROW EXECUTE FUNCTION fn_pedido_despues_estado();

-- Un pedido solo se puede borrar si está cancelado (su stock ya volvió).
CREATE FUNCTION fn_pedido_proteger_borrado() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.estado <> 'cancelado' THEN
        RAISE EXCEPTION 'Solo se pueden borrar pedidos cancelados (pedido % está %)', OLD.codigo, OLD.estado
            USING ERRCODE = 'PT403';
    END IF;
    RETURN OLD;
END $$;

CREATE TRIGGER trg_pedidos_proteger_borrado
BEFORE DELETE ON pedidos
FOR EACH ROW EXECUTE FUNCTION fn_pedido_proteger_borrado();

-- =============================================================================
-- 7. Reseñas: solo quien recibió el producto, una por usuario y producto
-- =============================================================================
CREATE FUNCTION puede_resenar(p_usuario_id bigint, p_producto_id bigint)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = tienda, extensions, public AS $$
    SELECT EXISTS (
        SELECT 1
        FROM pedidos p
        JOIN pedido_items i ON i.pedido_id = p.id
        WHERE p.usuario_id = p_usuario_id
          AND i.producto_id = p_producto_id
          AND p.estado = 'recibido'
    )
$$;

CREATE FUNCTION fn_resena_validar() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
BEGIN
    IF NOT puede_resenar(NEW.usuario_id, NEW.producto_id) THEN
        RAISE EXCEPTION 'Solo puedes reseñar productos de pedidos que ya recibiste'
            USING ERRCODE = 'PT403';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_resenas_validar
BEFORE INSERT OR UPDATE OF usuario_id, producto_id ON resenas
FOR EACH ROW EXECUTE FUNCTION fn_resena_validar();
-- La unicidad (una reseña por usuario y producto) la garantiza el
-- constraint uq_resena_usuario_producto definido en 01_schema.sql.

-- =============================================================================
-- 8. Envío, cupones y creación de pedidos
-- =============================================================================
-- Costo de envío vigente (tabla configuracion; hoy $15.000 fijo).
CREATE FUNCTION costo_envio_vigente()
RETURNS numeric
LANGUAGE sql STABLE SET search_path = tienda, extensions, public AS $$
    SELECT coalesce((SELECT (valor #>> '{}')::numeric FROM configuracion WHERE clave = 'costo_envio'), 0)
$$;

-- Valida un cupón para un usuario y un subtotal, y devuelve el descuento.
-- Lanza un error con mensaje claro si no aplica. La usan crear_pedido y el
-- backend (para mostrar el descuento antes de comprar).
CREATE FUNCTION validar_cupon(p_usuario_id bigint, p_codigo text, p_subtotal numeric)
RETURNS TABLE (cupon_id bigint, codigo text, descuento numeric)
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_cupon     cupones%ROWTYPE;
    v_usos      integer;
    v_descuento numeric(12,0);
BEGIN
    -- FOR UPDATE: dos compras simultáneas no pueden pasar el límite de usos.
    SELECT * INTO v_cupon FROM cupones c WHERE c.codigo = btrim(p_codigo)::citext FOR UPDATE;
    IF NOT FOUND OR NOT v_cupon.activo OR now() < v_cupon.inicio OR now() >= v_cupon.fin THEN
        RAISE EXCEPTION 'El cupón no es válido o está vencido' USING ERRCODE = 'PT400';
    END IF;
    IF p_subtotal < v_cupon.monto_minimo THEN
        RAISE EXCEPTION 'El cupón requiere una compra mínima de $%',
              to_char(v_cupon.monto_minimo, 'FM999G999G999') USING ERRCODE = 'PT400';
    END IF;
    IF v_cupon.usos_maximos IS NOT NULL THEN
        SELECT count(*) INTO v_usos FROM pedidos p
         WHERE p.cupon_id = v_cupon.id AND p.estado <> 'cancelado';
        IF v_usos >= v_cupon.usos_maximos THEN
            RAISE EXCEPTION 'El cupón ya alcanzó su límite de usos' USING ERRCODE = 'PT409';
        END IF;
    END IF;
    SELECT count(*) INTO v_usos FROM pedidos p
     WHERE p.cupon_id = v_cupon.id AND p.usuario_id = p_usuario_id AND p.estado <> 'cancelado';
    IF v_usos >= v_cupon.usos_por_usuario THEN
        RAISE EXCEPTION 'Ya usaste este cupón' USING ERRCODE = 'PT409';
    END IF;

    v_descuento := CASE v_cupon.tipo
                       WHEN 'porcentaje' THEN round(p_subtotal * v_cupon.valor / 100)
                       ELSE round(v_cupon.valor)
                   END;
    IF v_cupon.descuento_maximo IS NOT NULL THEN
        v_descuento := LEAST(v_descuento, v_cupon.descuento_maximo);
    END IF;

    cupon_id  := v_cupon.id;
    codigo    := v_cupon.codigo::text;
    descuento := LEAST(v_descuento, p_subtotal);
    RETURN NEXT;
END $$;

-- Crea un pedido completo en una sola transacción.
-- Recibe solo ids y cantidades: los precios y el envío SIEMPRE se calculan
-- aquí, nunca se confía en lo que envía el cliente. Si algo falla (stock,
-- cupón, dirección) se lanza una excepción y no queda nada a medias.
CREATE FUNCTION crear_pedido(
    p_usuario_id     bigint,
    p_direccion_id   bigint,
    p_items          jsonb,            -- [{"producto_id": 1, "cantidad": 2}, ...]
    p_cupon_codigo   text    DEFAULT NULL,
    p_notas          text    DEFAULT NULL,
    p_vaciar_carrito boolean DEFAULT true
) RETURNS bigint                      -- id del pedido creado
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_dir        direcciones%ROWTYPE;
    v_cupon_id   bigint;
    v_subtotal   numeric(12,0) := 0;
    v_descuento  numeric(12,0) := 0;
    v_envio      numeric(12,0) := costo_envio_vigente();
    v_pedido_id  bigint;
    r            record;
BEGIN
    -- Usuario
    PERFORM 1 FROM usuarios WHERE id = p_usuario_id AND activo;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Usuario no encontrado o inactivo' USING ERRCODE = 'PT404';
    END IF;

    -- Formato de ítems
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'El pedido debe tener al menos un producto' USING ERRCODE = 'PT400';
    END IF;
    IF jsonb_array_length(p_items) > 50 THEN
        RAISE EXCEPTION 'Demasiados productos en un solo pedido' USING ERRCODE = 'PT400';
    END IF;

    -- Dirección (debe pertenecer al usuario)
    SELECT * INTO v_dir FROM direcciones WHERE id = p_direccion_id AND usuario_id = p_usuario_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'La dirección de envío no es válida' USING ERRCODE = 'PT404';
    END IF;

    -- Bloquear las filas de los productos en orden de id (evita deadlocks
    -- entre compras simultáneas) antes de validar stock.
    PERFORM 1 FROM productos
     WHERE id IN (SELECT (e->>'producto_id')::bigint FROM jsonb_array_elements(p_items) e)
     ORDER BY id
     FOR UPDATE;

    -- Validar y calcular subtotal con precios vigentes
    FOR r IN SELECT * FROM cotizar_items(p_items) LOOP
        IF r.cantidad IS NULL OR r.cantidad <= 0 OR r.cantidad > 99 THEN
            RAISE EXCEPTION 'Cantidad inválida para el producto %', r.producto_id USING ERRCODE = 'PT400';
        END IF;
        IF r.nombre IS NULL OR NOT r.activo THEN
            RAISE EXCEPTION 'El producto % no está disponible', r.producto_id USING ERRCODE = 'PT404';
        END IF;
        IF r.stock < r.cantidad THEN
            RAISE EXCEPTION 'Stock insuficiente para "%": disponibles %, solicitados %',
                  r.nombre, r.stock, r.cantidad USING ERRCODE = 'PT409';
        END IF;
        v_subtotal := v_subtotal + r.subtotal;
    END LOOP;

    -- Cupón (opcional)
    IF p_cupon_codigo IS NOT NULL AND btrim(p_cupon_codigo) <> '' THEN
        SELECT c.cupon_id, c.descuento INTO v_cupon_id, v_descuento
          FROM validar_cupon(p_usuario_id, p_cupon_codigo, v_subtotal) c;
    END IF;

    -- Pedido (con copia de la dirección)
    INSERT INTO pedidos (
        usuario_id, direccion_id,
        envio_destinatario, envio_departamento, envio_ciudad, envio_direccion,
        envio_barrio, envio_telefono, envio_indicaciones,
        subtotal, descuento, costo_envio, total, cupon_id, notas
    ) VALUES (
        p_usuario_id, v_dir.id,
        v_dir.destinatario, v_dir.departamento, v_dir.ciudad, v_dir.direccion,
        v_dir.barrio, v_dir.telefono, v_dir.indicaciones,
        v_subtotal, v_descuento, v_envio, v_subtotal - v_descuento + v_envio,
        v_cupon_id, nullif(btrim(p_notas), '')
    ) RETURNING id INTO v_pedido_id;

    -- Ítems (el trigger trg_pedido_items_stock descuenta el stock)
    INSERT INTO pedido_items (pedido_id, producto_id, nombre_producto, sku, cantidad,
                              precio_original, precio_unitario, oferta_id)
    SELECT v_pedido_id, c.producto_id, c.nombre, c.sku, c.cantidad,
           c.precio_original, c.precio_final, c.oferta_id
    FROM cotizar_items(p_items) c;

    -- Pago (contra entrega: queda pendiente hasta la entrega)
    INSERT INTO pagos (pedido_id, metodo, monto)
    VALUES (v_pedido_id, 'contra_entrega', v_subtotal - v_descuento + v_envio);

    IF p_vaciar_carrito THEN
        DELETE FROM carrito_items
         WHERE usuario_id = p_usuario_id
           AND producto_id IN (SELECT (e->>'producto_id')::bigint FROM jsonb_array_elements(p_items) e);
    END IF;

    RETURN v_pedido_id;
END $$;


-- Cambiar el estado de un pedido dejando registro de quién y por qué.
-- Pensada también para el admin desde el editor SQL de Supabase:
--   SELECT tienda.cambiar_estado_pedido(5, 'confirmado', NULL, 'Confirmado por teléfono');
CREATE FUNCTION cambiar_estado_pedido(
    p_pedido_id   bigint,
    p_estado      estado_pedido,
    p_usuario_id  bigint DEFAULT NULL,
    p_nota        text   DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
BEGIN
    PERFORM set_config('tienda.usuario_id', coalesce(p_usuario_id::text, ''), true);
    PERFORM set_config('tienda.nota_estado', coalesce(p_nota, ''), true);

    UPDATE pedidos SET estado = p_estado WHERE id = p_pedido_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pedido % no encontrado', p_pedido_id USING ERRCODE = 'PT404';
    END IF;

    PERFORM set_config('tienda.usuario_id', '', true);
    PERFORM set_config('tienda.nota_estado', '', true);
END $$;

-- =============================================================================
-- 9. Vistas
-- =============================================================================
-- Promedio y distribución de calificaciones por producto.
CREATE VIEW v_producto_calificaciones AS
SELECT producto_id,
       count(*)::int                              AS total_resenas,
       round(avg(calificacion), 2)                AS promedio,
       count(*) FILTER (WHERE calificacion = 5)::int AS estrellas_5,
       count(*) FILTER (WHERE calificacion = 4)::int AS estrellas_4,
       count(*) FILTER (WHERE calificacion = 3)::int AS estrellas_3,
       count(*) FILTER (WHERE calificacion = 2)::int AS estrellas_2,
       count(*) FILTER (WHERE calificacion = 1)::int AS estrellas_1
FROM resenas
GROUP BY producto_id;

-- Catálogo público: solo productos activos de categorías activas, con marca,
-- categoría, imagen principal, oferta vigente, precio final, estado de stock
-- y calificación. Es la vista que consulta el backend para listados y detalle.
CREATE VIEW v_catalogo AS
SELECT p.id,
       p.sku,
       p.nombre,
       p.slug,
       p.descripcion_corta,
       p.descripcion,
       p.especificaciones,
       p.garantia_meses,
       p.destacado,
       p.meta_titulo,
       p.meta_descripcion,
       p.created_at,
       p.updated_at,
       p.unidades_vendidas,
       p.busqueda,
       p.nombre_normalizado,
       m.id      AS marca_id,
       m.nombre  AS marca,
       m.slug    AS marca_slug,
       c.id      AS categoria_id,
       c.nombre  AS categoria,
       c.slug    AS categoria_slug,
       c.padre_id AS categoria_padre_id,
       img.url   AS imagen_principal,
       p.precio  AS precio_original,
       calcular_precio_oferta(p.precio, o.tipo, o.valor) AS precio_final,
       (o.id IS NOT NULL)                AS en_oferta,
       round(100 - calcular_precio_oferta(p.precio, o.tipo, o.valor) * 100 / p.precio)::int
                                          AS porcentaje_descuento,
       o.id                              AS oferta_id,
       o.etiqueta                        AS oferta_etiqueta,
       o.fin                             AS oferta_fin,
       coalesce(o.es_oferta_del_dia, false) AS oferta_del_dia,
       p.stock,
       CASE WHEN p.stock = 0                    THEN 'agotado'
            WHEN p.stock <= p.stock_bajo_umbral THEN 'poco_stock'
            ELSE 'disponible' END        AS estado_stock,
       coalesce(cal.promedio, 0)         AS calificacion_promedio,
       coalesce(cal.total_resenas, 0)    AS total_resenas
FROM productos p
JOIN marcas m      ON m.id = p.marca_id
JOIN categorias c  ON c.id = p.categoria_id AND c.activa
LEFT JOIN categorias cp ON cp.id = c.padre_id
LEFT JOIN LATERAL (
    SELECT i.url FROM producto_imagenes i
    WHERE i.producto_id = p.id
    ORDER BY i.es_principal DESC, i.orden
    LIMIT 1
) img ON true
LEFT JOIN LATERAL (
    SELECT o.id, o.tipo, o.valor, o.etiqueta, o.fin, o.es_oferta_del_dia
    FROM ofertas o
    WHERE o.producto_id = p.id AND o.activa AND now() >= o.inicio AND now() < o.fin
    LIMIT 1
) o ON true
LEFT JOIN v_producto_calificaciones cal ON cal.producto_id = p.id
WHERE p.activo
  AND (cp.id IS NULL OR cp.activa);   -- si la categoría padre está inactiva, se oculta

-- Resumen de pedidos para "Mis pedidos".
CREATE VIEW v_pedidos_resumen AS
SELECT pe.id,
       pe.codigo,
       pe.usuario_id,
       pe.estado,
       pe.metodo_pago,
       pe.subtotal,
       pe.descuento,
       pe.costo_envio,
       pe.total,
       pe.envio_ciudad,
       pe.created_at,
       pe.updated_at,
       (SELECT sum(i.cantidad)::int FROM pedido_items i WHERE i.pedido_id = pe.id) AS total_unidades,
       (SELECT max(h.created_at) FROM pedido_estados_historial h WHERE h.pedido_id = pe.id) AS ultimo_cambio_estado
FROM pedidos pe;

-- =============================================================================
-- 10. Seguridad en Supabase: el esquema "tienda" no es accesible por los
--     roles de la Data API (anon / authenticated). Solo el backend.
-- =============================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON SCHEMA tienda FROM anon, authenticated;
        REVOKE ALL ON ALL TABLES IN SCHEMA tienda FROM anon, authenticated;
        REVOKE ALL ON ALL FUNCTIONS IN SCHEMA tienda FROM anon, authenticated;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA tienda FROM anon, authenticated;
    END IF;
END $$;
