-- =============================================================================
-- Punto Tech · Pagos en línea con Bold (Botón de pagos)
--
-- Script INCREMENTAL: se aplica sobre una base existente sin borrar datos
-- (npm run db:migrar) y también corre en la instalación completa (db:setup).
-- Se puede ejecutar más de una vez.
--
-- Flujo de un pedido pagado en línea:
--   esperando_pago ──(Bold aprueba el pago)──→ confirmado → en_camino → recibido
--         └──(no paga en el tiempo de reserva / el cliente cancela)──→ cancelado
-- El stock se descuenta al crear el pedido (queda reservado) y vuelve al
-- inventario si el pedido se cancela.
-- =============================================================================
SET search_path = tienda, extensions, public;

-- Nota: un valor nuevo de un ENUM no se puede USAR en la misma transacción en
-- que se agrega. Aquí solo aparece dentro de cuerpos de funciones (que se
-- evalúan al ejecutarse), así que el script es seguro en una sola transacción.
ALTER TYPE metodo_pago   ADD VALUE IF NOT EXISTS 'bold';
ALTER TYPE estado_pedido ADD VALUE IF NOT EXISTS 'esperando_pago' BEFORE 'pendiente';

-- -----------------------------------------------------------------------------
-- Datos del pago en la pasarela
-- -----------------------------------------------------------------------------
ALTER TABLE pagos
    -- Identificador del intento enviado a Bold ("order-id"): código del pedido
    -- + sufijo aleatorio, p. ej. PT-001234-a1b2c3. Cada intento usa uno nuevo.
    ADD COLUMN IF NOT EXISTS referencia_pasarela     varchar(60) UNIQUE,
    -- Hasta cuándo se reserva el stock esperando el pago.
    ADD COLUMN IF NOT EXISTS expira_en               timestamptz,
    -- Último estado informado por Bold (APPROVED, REJECTED, PROCESSING…).
    ADD COLUMN IF NOT EXISTS ultimo_estado_pasarela  varchar(30),
    -- Si no es NULL, el pago necesita revisión manual (p. ej. se pagó un
    -- pedido ya cancelado o llegó un pago duplicado: hay que reembolsar).
    ADD COLUMN IF NOT EXISTS requiere_revision       varchar(200);

CREATE INDEX IF NOT EXISTS ix_pagos_por_vencer ON pagos (expira_en)
    WHERE estado = 'pendiente' AND expira_en IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_pagos_revision ON pagos (created_at)
    WHERE requiere_revision IS NOT NULL;

-- -----------------------------------------------------------------------------
-- Ítems: también se pueden agregar a pedidos que esperan el pago.
-- (Misma función de 02_logica.sql; solo cambia el estado permitido.)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_item_descontar_stock() RETURNS trigger
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_estado estado_pedido;
    v_disponible integer;
BEGIN
    SELECT estado INTO v_estado FROM pedidos WHERE id = NEW.pedido_id;
    IF v_estado IS NULL OR v_estado::text NOT IN ('pendiente', 'esperando_pago') THEN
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

-- -----------------------------------------------------------------------------
-- Transiciones: esperando_pago → confirmado (pagado) o cancelado.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_pedido_validar_transicion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_valida boolean;
BEGIN
    IF NEW.estado = OLD.estado THEN
        RETURN NEW;
    END IF;
    v_valida := CASE OLD.estado::text
                    WHEN 'esperando_pago' THEN NEW.estado::text IN ('confirmado', 'cancelado')
                    WHEN 'pendiente'      THEN NEW.estado::text IN ('confirmado', 'cancelado')
                    WHEN 'confirmado'     THEN NEW.estado::text IN ('en_camino', 'cancelado')
                    WHEN 'en_camino'      THEN NEW.estado::text IN ('recibido', 'cancelado')
                    ELSE false
                END;
    IF NOT v_valida THEN
        RAISE EXCEPTION 'Transición de estado no permitida: % → %', OLD.estado, NEW.estado
            USING ERRCODE = 'PT403';
    END IF;
    RETURN NEW;
END $$;

-- -----------------------------------------------------------------------------
-- crear_pedido(): ahora recibe el método de pago.
--   contra_entrega → pedido "pendiente", pago pendiente hasta la entrega.
--   bold           → pedido "esperando_pago", stock reservado p_minutos_pago.
-- Se borra la versión anterior (otra firma) para no dejar dos sobrecargas.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS crear_pedido(bigint, bigint, jsonb, text, text, boolean);

CREATE OR REPLACE FUNCTION crear_pedido(
    p_usuario_id     bigint,
    p_direccion_id   bigint,
    p_items          jsonb,            -- [{"producto_id": 1, "cantidad": 2}, ...]
    p_cupon_codigo   text        DEFAULT NULL,
    p_notas          text        DEFAULT NULL,
    p_vaciar_carrito boolean     DEFAULT true,
    p_metodo         metodo_pago DEFAULT 'contra_entrega',
    p_minutos_pago   integer     DEFAULT 30
) RETURNS bigint                      -- id del pedido creado
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_dir        direcciones%ROWTYPE;
    v_cupon_id   bigint;
    v_subtotal   numeric(12,0) := 0;
    v_descuento  numeric(12,0) := 0;
    v_envio      numeric(12,0) := costo_envio_vigente();
    v_pedido_id  bigint;
    v_en_linea   boolean := p_metodo::text = 'bold';
    r            record;
BEGIN
    -- Usuario
    PERFORM 1 FROM usuarios WHERE id = p_usuario_id AND activo;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Usuario no encontrado o inactivo' USING ERRCODE = 'PT404';
    END IF;

    IF v_en_linea AND (p_minutos_pago IS NULL OR p_minutos_pago NOT BETWEEN 5 AND 1440) THEN
        RAISE EXCEPTION 'Tiempo de reserva de pago inválido' USING ERRCODE = 'PT400';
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

    -- La nota inicial del historial la toma el trigger de esta variable.
    IF v_en_linea THEN
        PERFORM set_config('tienda.nota_estado', 'Pedido creado, esperando el pago en línea', true);
    ELSIF p_metodo::text = 'whatsapp' THEN   -- valor agregado en 06_pedido_whatsapp.sql
        PERFORM set_config('tienda.nota_estado', 'Pedido creado por WhatsApp: el pago se acuerda en el chat', true);
    END IF;

    -- Pedido (con copia de la dirección)
    INSERT INTO pedidos (
        usuario_id, direccion_id, estado, metodo_pago,
        envio_destinatario, envio_departamento, envio_ciudad, envio_direccion,
        envio_barrio, envio_telefono, envio_indicaciones,
        subtotal, descuento, costo_envio, total, cupon_id, notas
    ) VALUES (
        p_usuario_id, v_dir.id,
        (CASE WHEN v_en_linea THEN 'esperando_pago' ELSE 'pendiente' END)::estado_pedido,
        p_metodo,
        v_dir.destinatario, v_dir.departamento, v_dir.ciudad, v_dir.direccion,
        v_dir.barrio, v_dir.telefono, v_dir.indicaciones,
        v_subtotal, v_descuento, v_envio, v_subtotal - v_descuento + v_envio,
        v_cupon_id, nullif(btrim(p_notas), '')
    ) RETURNING id INTO v_pedido_id;

    PERFORM set_config('tienda.nota_estado', '', true);

    -- Ítems (el trigger trg_pedido_items_stock descuenta/reserva el stock)
    INSERT INTO pedido_items (pedido_id, producto_id, nombre_producto, sku, cantidad,
                              precio_original, precio_unitario, oferta_id)
    SELECT v_pedido_id, c.producto_id, c.nombre, c.sku, c.cantidad,
           c.precio_original, c.precio_final, c.oferta_id
    FROM cotizar_items(p_items) c;

    -- Pago: pendiente hasta la entrega (contra entrega) o hasta que Bold lo apruebe.
    INSERT INTO pagos (pedido_id, metodo, monto, proveedor, expira_en)
    VALUES (v_pedido_id, p_metodo, v_subtotal - v_descuento + v_envio,
            CASE WHEN v_en_linea THEN 'bold' END,
            CASE WHEN v_en_linea THEN now() + make_interval(mins => p_minutos_pago) END);

    IF p_vaciar_carrito THEN
        DELETE FROM carrito_items
         WHERE usuario_id = p_usuario_id
           AND producto_id IN (SELECT (e->>'producto_id')::bigint FROM jsonb_array_elements(p_items) e);
    END IF;

    RETURN v_pedido_id;
END $$;

-- -----------------------------------------------------------------------------
-- registrar_pago_aprobado(): aplica un pago APROBADO informado por Bold
-- (webhook o consulta). Es idempotente y bloquea el pedido para que el
-- webhook, la consulta y el vencimiento no choquen entre sí.
-- Devuelve qué pasó:
--   'aprobado'          pedido pasó a confirmado
--   'ya_registrado'     ese mismo pago ya estaba aplicado (reintento del webhook)
--   'monto_distinto'    el valor pagado no coincide con el total (revisión manual)
--   'requiere_revision' se pagó un pedido que ya no esperaba pago (p. ej. cancelado)
--   'duplicado'         el pedido ya estaba pagado con otra transacción
--   'no_encontrado'     no existe un pedido con ese código
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION registrar_pago_aprobado(
    p_codigo       text,       -- código del pedido (PT-001234)
    p_referencia   text,       -- order-id del intento (PT-001234-a1b2c3)
    p_transaccion  text,       -- id de la transacción en Bold
    p_monto        numeric,    -- total pagado (NULL si la fuente no lo informa)
    p_respuesta    jsonb       -- datos recibidos, para auditoría
) RETURNS text
LANGUAGE plpgsql SET search_path = tienda, extensions, public AS $$
DECLARE
    v_pedido pedidos%ROWTYPE;
    v_pago   pagos%ROWTYPE;
BEGIN
    SELECT * INTO v_pedido FROM pedidos WHERE codigo = upper(p_codigo) FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'no_encontrado';
    END IF;

    -- ¿Esta transacción ya se registró? (Bold puede repetir el webhook.)
    PERFORM 1 FROM pagos WHERE referencia_externa = p_transaccion;
    IF FOUND THEN
        RETURN 'ya_registrado';
    END IF;

    SELECT * INTO v_pago FROM pagos
     WHERE pedido_id = v_pedido.id AND metodo::text = 'bold'
     ORDER BY id DESC LIMIT 1
     FOR UPDATE;

    -- Mismo intento ya aplicado (p. ej. primero por la consulta activa, que
    -- puede no traer el id de transacción, y luego por el webhook).
    IF FOUND AND v_pago.estado = 'aprobado' AND v_pago.referencia_pasarela = p_referencia THEN
        UPDATE pagos SET referencia_externa = coalesce(referencia_externa, p_transaccion) WHERE id = v_pago.id;
        RETURN 'ya_registrado';
    END IF;

    IF NOT FOUND OR v_pago.estado = 'aprobado' THEN
        -- El pedido no era de pago en línea o ya estaba pagado: se guarda el
        -- pago aparte, marcado para revisar (probable reembolso).
        INSERT INTO pagos (pedido_id, metodo, estado, monto, proveedor, referencia_externa,
                           referencia_pasarela, respuesta_proveedor, pagado_en,
                           ultimo_estado_pasarela, requiere_revision)
        VALUES (v_pedido.id, 'bold', 'aprobado', coalesce(p_monto, 0), 'bold', p_transaccion,
                NULL, p_respuesta, now(), 'APPROVED',
                'Pago adicional de un pedido que ya estaba pagado o no era de pago en línea: revisar reembolso');
        RETURN 'duplicado';
    END IF;

    IF p_monto IS NOT NULL AND p_monto <> v_pedido.total THEN
        UPDATE pagos
           SET ultimo_estado_pasarela = 'APPROVED',
               respuesta_proveedor = p_respuesta,
               referencia_externa = p_transaccion,
               requiere_revision = format('Bold aprobó %s pero el pedido cuesta %s', p_monto, v_pedido.total)
         WHERE id = v_pago.id;
        RETURN 'monto_distinto';
    END IF;

    UPDATE pagos
       SET estado = 'aprobado',
           pagado_en = now(),
           referencia_externa = p_transaccion,
           referencia_pasarela = coalesce(p_referencia, referencia_pasarela),
           ultimo_estado_pasarela = 'APPROVED',
           respuesta_proveedor = p_respuesta
     WHERE id = v_pago.id;

    IF v_pedido.estado::text = 'esperando_pago' THEN
        PERFORM cambiar_estado_pedido(v_pedido.id, 'confirmado', NULL, 'Pago aprobado con Bold');
        RETURN 'aprobado';
    END IF;

    -- Llegó el pago de un pedido que ya no lo esperaba (cancelado por
    -- vencimiento o por el cliente): el dinero está, el pedido no.
    UPDATE pagos
       SET requiere_revision = format('Pago aprobado con el pedido en estado "%s": reactivar o reembolsar', v_pedido.estado)
     WHERE id = v_pago.id;
    RETURN 'requiere_revision';
END $$;

-- Pagos que el equipo debe revisar a mano (para consultar desde Supabase):
--   SELECT * FROM tienda.v_pagos_por_revisar;
CREATE OR REPLACE VIEW v_pagos_por_revisar AS
SELECT pg.id AS pago_id, pe.codigo, pe.estado AS estado_pedido, pg.estado AS estado_pago,
       pg.monto, pe.total, pg.referencia_externa AS transaccion_bold, pg.requiere_revision,
       pg.updated_at
FROM pagos pg
JOIN pedidos pe ON pe.id = pg.pedido_id
WHERE pg.requiere_revision IS NOT NULL
ORDER BY pg.updated_at DESC;

-- -----------------------------------------------------------------------------
-- Seguridad en Supabase (igual que en 02_logica.sql, para lo creado aquí).
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON ALL TABLES IN SCHEMA tienda FROM anon, authenticated;
        REVOKE ALL ON ALL FUNCTIONS IN SCHEMA tienda FROM anon, authenticated;
    END IF;
END $$;
