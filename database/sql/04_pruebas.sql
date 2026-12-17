-- =============================================================================
-- Punto Tech · 04_pruebas.sql
-- Verifica que las reglas de negocio se cumplen EN LA BASE DE DATOS.
-- No deja cambios: todo se ejecuta dentro de una transacción con ROLLBACK.
-- Si una regla falla, el script se detiene con "FALLÓ: ...".
-- =============================================================================
BEGIN;
SET search_path = tienda, extensions, public;

DO $$
DECLARE
    v_user     bigint;
    v_dir      bigint;
    v_prod     bigint;
    v_stock    int;
    v_pedido   bigint;
    v_otro     bigint;
    v_hist     int;
    ok         boolean;
BEGIN
    SELECT u.id, d.id INTO v_user, v_dir
      FROM usuarios u JOIN direcciones d ON d.usuario_id = u.id AND d.es_principal
     WHERE u.username = 'isarojas';

    -- 1. El stock nunca puede ser negativo -----------------------------------
    BEGIN
        UPDATE productos SET stock = -1 WHERE sku = 'JBL-GO4';
        RAISE EXCEPTION 'FALLÓ: se permitió stock negativo';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'OK  1. stock negativo rechazado';
    END;

    -- 2. No se puede pedir más de lo disponible -------------------------------
    SELECT id, stock INTO v_prod, v_stock FROM productos WHERE sku = 'MOT-G05-128';
    BEGIN
        PERFORM crear_pedido(v_user, v_dir,
            jsonb_build_array(jsonb_build_object('producto_id', v_prod, 'cantidad', v_stock + 1)));
        RAISE EXCEPTION 'FALLÓ: se creó un pedido sin stock suficiente';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN
        RAISE NOTICE 'OK  2. stock insuficiente rechazado (%)', SQLERRM;
    END;

    -- 3. Productos agotados no se pueden pedir --------------------------------
    BEGIN
        PERFORM crear_pedido(v_user, v_dir, jsonb_build_array(jsonb_build_object(
            'producto_id', (SELECT id FROM productos WHERE sku = 'MIC-XSS-512'), 'cantidad', 1)));
        RAISE EXCEPTION 'FALLÓ: se pidió un producto agotado';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN
        RAISE NOTICE 'OK  3. producto agotado rechazado';
    END;

    -- 4. Crear pedido descuenta stock; cancelarlo lo restituye ----------------
    v_pedido := crear_pedido(v_user, v_dir,
        jsonb_build_array(jsonb_build_object('producto_id', v_prod, 'cantidad', 2)));
    IF (SELECT stock FROM productos WHERE id = v_prod) <> v_stock - 2 THEN
        RAISE EXCEPTION 'FALLÓ: el stock no se descontó';
    END IF;
    PERFORM cambiar_estado_pedido(v_pedido, 'cancelado', v_user, 'Prueba');
    IF (SELECT stock FROM productos WHERE id = v_prod) <> v_stock THEN
        RAISE EXCEPTION 'FALLÓ: el stock no se restituyó al cancelar';
    END IF;
    SELECT count(*) INTO v_hist FROM pedido_estados_historial WHERE pedido_id = v_pedido;
    IF v_hist <> 2 THEN
        RAISE EXCEPTION 'FALLÓ: el historial tiene % registros (esperados 2)', v_hist;
    END IF;
    IF (SELECT estado FROM pagos WHERE pedido_id = v_pedido) <> 'anulado' THEN
        RAISE EXCEPTION 'FALLÓ: el pago no se anuló';
    END IF;
    IF (SELECT costo_envio FROM pedidos WHERE id = v_pedido) <> costo_envio_vigente()
       OR costo_envio_vigente() <> 15000 THEN
        RAISE EXCEPTION 'FALLÓ: el costo de envío no es el configurado ($15.000)';
    END IF;
    RAISE NOTICE 'OK  4. stock descontado, restituido al cancelar, historial, pago y envío ($15.000) correctos';

    -- 5. Transiciones inválidas ---------------------------------------------
    BEGIN
        PERFORM cambiar_estado_pedido(v_pedido, 'confirmado');
        RAISE EXCEPTION 'FALLÓ: se reactivó un pedido cancelado';
    EXCEPTION WHEN SQLSTATE 'PT403' THEN
        RAISE NOTICE 'OK  5. transición cancelado → confirmado rechazada';
    END;

    -- 6. Un pedido no cancelado no se puede borrar ----------------------------
    SELECT id INTO v_otro FROM pedidos WHERE estado = 'recibido' LIMIT 1;
    BEGIN
        DELETE FROM pedidos WHERE id = v_otro;
        RAISE EXCEPTION 'FALLÓ: se borró un pedido recibido';
    EXCEPTION WHEN SQLSTATE 'PT403' THEN
        RAISE NOTICE 'OK  6. borrado de pedido recibido rechazado';
    END;

    -- 7. Reseña sin haber recibido el producto ------------------------------
    BEGIN
        INSERT INTO resenas (usuario_id, producto_id, calificacion, comentario)
        VALUES (v_user, (SELECT id FROM productos WHERE sku = 'APL-MBA13-M4'), 5, 'Nunca lo compré');
        RAISE EXCEPTION 'FALLÓ: se permitió reseñar sin compra recibida';
    EXCEPTION WHEN SQLSTATE 'PT403' THEN
        RAISE NOTICE 'OK  7. reseña sin pedido recibido rechazada';
    END;

    -- 8. Reseña de un pedido NO recibido (pendiente/en camino) -----------------
    BEGIN
        INSERT INTO resenas (usuario_id, producto_id, calificacion, comentario)
        SELECT p.usuario_id, i.producto_id, 4, 'Aún no me llega'
          FROM pedidos p JOIN pedido_items i ON i.pedido_id = p.id
         WHERE p.estado = 'en_camino'
           AND NOT puede_resenar(p.usuario_id, i.producto_id)
         LIMIT 1;
        RAISE EXCEPTION 'FALLÓ: se reseñó un pedido en camino';
    EXCEPTION WHEN SQLSTATE 'PT403' THEN
        RAISE NOTICE 'OK  8. reseña de pedido en camino rechazada';
    END;

    -- 9. Una sola reseña por usuario y producto ------------------------------
    BEGIN
        INSERT INTO resenas (usuario_id, producto_id, calificacion, comentario)
        SELECT usuario_id, producto_id, 1, 'Segunda reseña' FROM resenas LIMIT 1;
        RAISE EXCEPTION 'FALLÓ: se permitió una segunda reseña';
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'OK  9. reseña duplicada rechazada';
    END;

    -- 10. Contraseñas en texto plano no se aceptan ----------------------------
    BEGIN
        INSERT INTO usuarios (username, email, password_hash, nombre, apellido)
        VALUES ('prueba', 'prueba@example.com', 'MiClave123', 'Prueba', 'Prueba');
        RAISE EXCEPTION 'FALLÓ: se guardó una contraseña sin hash';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'OK 10. contraseña en texto plano rechazada';
    END;

    -- 11. Ofertas solapadas para el mismo producto ----------------------------
    BEGIN
        INSERT INTO ofertas (producto_id, tipo, valor, inicio, fin)
        SELECT producto_id, 'porcentaje', 5, now(), now() + interval '1 day'
          FROM ofertas WHERE activa AND now() BETWEEN inicio AND fin LIMIT 1;
        RAISE EXCEPTION 'FALLÓ: se permitieron ofertas solapadas';
    EXCEPTION WHEN exclusion_violation THEN
        RAISE NOTICE 'OK 11. oferta solapada rechazada';
    END;

    -- 12. Cupón de un solo uso por usuario ------------------------------------
    BEGIN
        SELECT u.id, d.id INTO v_otro, v_dir
          FROM usuarios u JOIN direcciones d ON d.usuario_id = u.id AND d.es_principal
         WHERE u.username = 'laurasdiaz';  -- ya usó BIENVENIDA10
        PERFORM crear_pedido(v_otro, v_dir, jsonb_build_array(jsonb_build_object(
            'producto_id', (SELECT id FROM productos WHERE sku = 'XIA-PB-20K'), 'cantidad', 1)), 'bienvenida10');
        RAISE EXCEPTION 'FALLÓ: se reutilizó un cupón de un solo uso';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN
        RAISE NOTICE 'OK 12. cupón reutilizado rechazado';
    END;

    -- 13. Coherencia de los datos de prueba ----------------------------------
    SELECT NOT EXISTS (
        SELECT 1 FROM resenas r WHERE NOT puede_resenar(r.usuario_id, r.producto_id)
    ) INTO ok;
    IF NOT ok THEN RAISE EXCEPTION 'FALLÓ: hay reseñas sin pedido recibido'; END IF;
    SELECT NOT EXISTS (
        SELECT 1 FROM pedidos p
        WHERE p.subtotal <> (SELECT sum(subtotal) FROM pedido_items WHERE pedido_id = p.id)
    ) INTO ok;
    IF NOT ok THEN RAISE EXCEPTION 'FALLÓ: subtotales de pedidos inconsistentes'; END IF;
    RAISE NOTICE 'OK 13. datos de prueba coherentes';

    RAISE NOTICE '=== Todas las reglas de negocio se cumplen ===';
END $$;

ROLLBACK;
