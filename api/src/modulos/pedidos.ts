// Pedidos del cliente: crear (desde el carrito), listar, ver detalle y cancelar.
// La creación la hace la función tienda.crear_pedido() en UNA transacción:
// valida stock con bloqueo de filas, calcula precios, aplica el cupón,
// descuenta (reserva) inventario, registra el pago y vacía el carrito.
// Con pago en línea (Bold) el pedido queda "esperando_pago": ver pagos.ts.
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { boldActivo } from '../config.js';
import type { Db } from '../db/cliente.js';
import {
  ESTADOS_PEDIDO,
  pagos,
  pedidoEstadosHistorial,
  pedidoItems,
  pedidos,
  resenas,
  vCatalogo,
  vPedidosResumen,
} from '../db/schema.js';
import { ErrorApi, conflicto, noEncontrado, solicitudInvalida } from '../lib/errores.js';
import { esquemaPaginacion, paginar } from '../lib/paginacion.js';
import { itemsDelCarrito } from './carrito.js';
import { sincronizarPago } from './pagos.js';

const ETIQUETAS: Record<(typeof ESTADOS_PEDIDO)[number], string> = {
  esperando_pago: 'Esperando pago',
  pendiente: 'Pendiente de confirmación',
  confirmado: 'Confirmado',
  en_camino: 'En camino',
  recibido: 'Recibido',
  cancelado: 'Cancelado',
};

const paramsCodigo = z.object({ codigo: z.string().regex(/^PT-\d{6}$/i, 'Código de pedido no válido') });

async function detallePedido(db: Db, usuarioId: number, codigo: string) {
  const [p] = await db
    .select()
    .from(pedidos)
    .where(and(eq(pedidos.codigo, codigo.toUpperCase()), eq(pedidos.usuarioId, usuarioId)));
  if (!p) throw noEncontrado('Pedido no encontrado');

  const [items, historial, [pago], resenados] = await Promise.all([
    db
      .select({
        productoId: pedidoItems.productoId,
        nombre: pedidoItems.nombreProducto,
        sku: pedidoItems.sku,
        cantidad: pedidoItems.cantidad,
        precioOriginal: pedidoItems.precioOriginal,
        precioUnitario: pedidoItems.precioUnitario,
        subtotal: pedidoItems.subtotal,
        slug: vCatalogo.slug, // null si el producto ya no está en la tienda
        imagen: vCatalogo.imagenPrincipal,
      })
      .from(pedidoItems)
      .leftJoin(vCatalogo, eq(vCatalogo.id, pedidoItems.productoId))
      .where(eq(pedidoItems.pedidoId, p.id))
      .orderBy(asc(pedidoItems.id)),
    db
      .select({
        estado: pedidoEstadosHistorial.estadoNuevo,
        nota: pedidoEstadosHistorial.nota,
        fecha: pedidoEstadosHistorial.createdAt,
      })
      .from(pedidoEstadosHistorial)
      .where(eq(pedidoEstadosHistorial.pedidoId, p.id))
      .orderBy(asc(pedidoEstadosHistorial.createdAt), asc(pedidoEstadosHistorial.id)),
    db
      .select({ metodo: pagos.metodo, estado: pagos.estado, monto: pagos.monto, pagadoEn: pagos.pagadoEn, expiraEn: pagos.expiraEn })
      .from(pagos)
      .where(eq(pagos.pedidoId, p.id))
      .orderBy(desc(pagos.id))
      .limit(1),
    db
      .select({ productoId: resenas.productoId })
      .from(resenas)
      .innerJoin(pedidoItems, and(eq(pedidoItems.productoId, resenas.productoId), eq(pedidoItems.pedidoId, p.id)))
      .where(eq(resenas.usuarioId, usuarioId)),
  ]);
  const yaResenados = new Set(resenados.map((r) => r.productoId));

  return {
    codigo: p.codigo,
    estado: p.estado,
    estadoEtiqueta: ETIQUETAS[p.estado],
    metodoPago: p.metodoPago,
    puedeCancelar: p.estado === 'pendiente' || p.estado === 'esperando_pago',
    fecha: p.createdAt,
    actualizado: p.updatedAt,
    envio: {
      destinatario: p.envioDestinatario,
      departamento: p.envioDepartamento,
      ciudad: p.envioCiudad,
      direccion: p.envioDireccion,
      barrio: p.envioBarrio,
      telefono: p.envioTelefono,
      indicaciones: p.envioIndicaciones,
    },
    items: items.map((i) => ({
      ...i,
      // Se puede reseñar cuando el pedido fue recibido y aún no hay reseña.
      puedeResenar: p.estado === 'recibido' && i.slug !== null && !yaResenados.has(i.productoId),
    })),
    subtotal: p.subtotal,
    descuento: p.descuento,
    costoEnvio: p.costoEnvio,
    total: p.total,
    notas: p.notas,
    pago: pago ?? null,
    historial: historial.map((h) => ({ ...h, etiqueta: ETIQUETAS[h.estado] })),
  };
}

const rutas: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;
  app.addHook('onRequest', app.autenticar);

  // ------------------------------------------------------------ crear pedido
  app.post(
    '/pedidos',
    {
      schema: {
        body: z.object({
          direccionId: z.number().int().positive(),
          cupon: z.string().trim().max(30).optional(),
          notas: z.string().trim().max(500).optional(),
          metodoPago: z.enum(['contra_entrega', 'bold', 'whatsapp']).default('contra_entrega'),
        }),
      },
      // Evita pedidos duplicados por doble clic o bots.
      config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    },
    async (req, reply) => {
      const usuarioId = req.usuarioId();
      const { metodoPago } = req.body;
      if (metodoPago === 'bold' && !boldActivo(app.config)) {
        throw new ErrorApi(503, 'PAGO_EN_LINEA_NO_DISPONIBLE', 'El pago en línea no está disponible en este momento. Elige pago contra entrega.');
      }
      const items = await itemsDelCarrito(db, usuarioId);
      if (items.length === 0) throw solicitudInvalida('Tu carrito está vacío');

      const json = JSON.stringify(items.map((i) => ({ producto_id: i.productoId, cantidad: i.cantidad })));
      const { rows } = await db.execute<{ id: number }>(sql`
        SELECT tienda.crear_pedido(${usuarioId}, ${req.body.direccionId}, ${json}::jsonb,
                                   ${req.body.cupon || null}, ${req.body.notas || null}, true,
                                   ${metodoPago}::tienda.metodo_pago, ${app.config.BOLD_MINUTOS_RESERVA}::int) AS id`);
      const [p] = await db.select({ codigo: pedidos.codigo }).from(pedidos).where(eq(pedidos.id, rows[0]!.id));
      req.log.info({ pedido: p!.codigo, usuarioId, metodoPago }, 'Pedido creado');
      return reply.status(201).send(await detallePedido(db, usuarioId, p!.codigo));
    },
  );

  // ------------------------------------------------------------- mis pedidos
  app.get(
    '/pedidos',
    {
      schema: {
        querystring: esquemaPaginacion(10, 50).extend({ estado: z.enum(ESTADOS_PEDIDO).optional() }),
      },
    },
    async (req) => {
      const usuarioId = req.usuarioId();
      const { pagina, porPagina, estado } = req.query;
      const filas = await db
        .select({
          id: vPedidosResumen.id,
          codigo: vPedidosResumen.codigo,
          estado: vPedidosResumen.estado,
          total: vPedidosResumen.total,
          unidades: vPedidosResumen.totalUnidades,
          ciudad: vPedidosResumen.envioCiudad,
          fecha: vPedidosResumen.createdAt,
          ultimoCambio: vPedidosResumen.ultimoCambioEstado,
          totalFilas: sql<number>`count(*) OVER ()`.mapWith(Number),
        })
        .from(vPedidosResumen)
        .where(
          and(eq(vPedidosResumen.usuarioId, usuarioId), estado ? eq(vPedidosResumen.estado, estado) : undefined),
        )
        .orderBy(desc(vPedidosResumen.createdAt), desc(vPedidosResumen.id))
        .limit(porPagina)
        .offset((pagina - 1) * porPagina);

      // Vista previa de productos (imágenes) de cada pedido.
      const ids = filas.map((f) => f.id);
      const vistas = ids.length
        ? await db
            .select({
              pedidoId: pedidoItems.pedidoId,
              nombre: pedidoItems.nombreProducto,
              cantidad: pedidoItems.cantidad,
              imagen: vCatalogo.imagenPrincipal,
            })
            .from(pedidoItems)
            .leftJoin(vCatalogo, eq(vCatalogo.id, pedidoItems.productoId))
            .where(inArray(pedidoItems.pedidoId, ids))
            .orderBy(asc(pedidoItems.id))
        : [];

      return paginar(
        filas.map(({ id, totalFilas: _t, ...f }) => ({
          ...f,
          estadoEtiqueta: ETIQUETAS[f.estado],
          productos: vistas.filter((v) => v.pedidoId === id).map(({ pedidoId: _p, ...v }) => v),
        })),
        pagina,
        porPagina,
        filas[0]?.totalFilas ?? 0,
      );
    },
  );

  app.get('/pedidos/:codigo', { schema: { params: paramsCodigo } }, async (req) =>
    detallePedido(db, req.usuarioId(), req.params.codigo),
  );

  // El cliente solo puede cancelar mientras el pedido está pendiente.
  app.post(
    '/pedidos/:codigo/cancelar',
    { schema: { params: paramsCodigo, body: z.object({ motivo: z.string().trim().max(200).optional() }).optional() } },
    async (req) => {
      const usuarioId = req.usuarioId();
      const motivo = req.body?.motivo ? `Cancelado por el cliente: ${req.body.motivo}` : 'Cancelado por el cliente';

      // Si esperaba un pago en línea, confirmar con Bold que no se pagó antes de cancelar.
      const [previo] = await db
        .select({ id: pedidos.id, codigo: pedidos.codigo, estado: pedidos.estado })
        .from(pedidos)
        .where(and(eq(pedidos.codigo, req.params.codigo.toUpperCase()), eq(pedidos.usuarioId, usuarioId)));
      if (previo?.estado === 'esperando_pago') await sincronizarPago(db, app.config, req.log, previo.id, previo.codigo);
      const codigo = await db.transaction(async (tx) => {
        // FOR UPDATE: si el admin lo está confirmando al mismo tiempo, se espera y se re-evalúa.
        const [p] = await tx
          .select({ id: pedidos.id, estado: pedidos.estado, codigo: pedidos.codigo })
          .from(pedidos)
          .where(and(eq(pedidos.codigo, req.params.codigo.toUpperCase()), eq(pedidos.usuarioId, usuarioId)))
          .for('update');
        if (!p) throw noEncontrado('Pedido no encontrado');
        if (p.estado === 'cancelado') throw conflicto('YA_CANCELADO', 'El pedido ya estaba cancelado');
        if (p.estado !== 'pendiente' && p.estado !== 'esperando_pago') {
          throw new ErrorApi(409, 'NO_CANCELABLE', 'Tu pedido ya fue confirmado. Para cancelarlo escríbenos por WhatsApp.');
        }
        await tx.execute(sql`SELECT tienda.cambiar_estado_pedido(${p.id}, 'cancelado', ${usuarioId}, ${motivo})`);
        return p.codigo;
      });
      return detallePedido(db, usuarioId, codigo);
    },
  );
};

export default rutas;
