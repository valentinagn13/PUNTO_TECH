-- =============================================================================
-- Punto Tech · 06 · Pedidos por WhatsApp (incremental, se puede re-ejecutar)
--
-- El cliente arma el pedido en la web (queda registrado con su código y el
-- stock apartado) y lo envía por WhatsApp, donde se acuerda el pago
-- (Nequi, transferencia o efectivo). No se cancela solo: lo confirma o
-- cancela la tienda.
-- =============================================================================
SET search_path = tienda, extensions, public;

ALTER TYPE metodo_pago ADD VALUE IF NOT EXISTS 'whatsapp';

-- Al entregar el pedido, el pago acordado fuera de línea (contra entrega o
-- WhatsApp) se da por recibido. Mismo cuerpo que en 02_logica.sql salvo esa regla.
CREATE OR REPLACE FUNCTION fn_pedido_despues_estado() RETURNS trigger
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
        -- Pago acordado fuera de línea: se da por recibido al entregar.
        UPDATE pagos SET estado = 'aprobado', pagado_en = now()
         WHERE pedido_id = NEW.id
           AND metodo::text IN ('contra_entrega', 'whatsapp')
           AND estado = 'pendiente';
    END IF;
    RETURN NULL;
END $$;
