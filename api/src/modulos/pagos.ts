// Pago en línea con Bold (Botón de pagos, modo embebido).
//
//   1. El cliente crea el pedido con metodoPago "bold": queda "esperando_pago"
//      y el stock reservado BOLD_MINUTOS_RESERVA minutos.
//   2. POST /pedidos/:codigo/pago-bold → datos firmados para abrir la pasarela
//      (cada intento usa un order-id nuevo, como recomienda Bold).
//   3. Bold avisa el resultado por webhook (POST /pagos/bold/webhook, firmado).
//      GET /pedidos/:codigo/pago consulta a Bold como respaldo mientras el
//      cliente espera en la página del pedido.
//   4. Si no se paga a tiempo, vencerPagosPendientes() cancela el pedido y
//      devuelve el stock (antes pregunta a Bold, por si el pago sí entró).
import { timingSafeEqual } from 'node:crypto';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { boldActivo, type Config } from '../config.js';
import type { Db } from '../db/cliente.js';
import { pagos, pedidos, usuarios } from '../db/schema.js';
import {
  BOLD_SCRIPT,
  codigoDeReferencia,
  consultarPago,
  EN_PROCESO,
  firmaIntegridad,
  firmaWebhookValida,
  nuevaReferencia,
} from '../lib/bold.js';
import { ErrorApi, conflicto, noEncontrado } from '../lib/errores.js';

const paramsCodigo = z.object({ codigo: z.string().regex(/^PT-\d{6}$/i, 'Código de pedido no válido') });

const noDisponible = () =>
  new ErrorApi(503, 'PAGO_EN_LINEA_NO_DISPONIBLE', 'El pago en línea no está disponible en este momento. Elige pago contra entrega.');

/** Último pago con Bold de un pedido. */
async function ultimoPagoBold(db: Db, pedidoId: number) {
  const [pago] = await db
    .select()
    .from(pagos)
    .where(and(eq(pagos.pedidoId, pedidoId), sql`${pagos.metodo} = 'bold'`))
    .orderBy(desc(pagos.id))
    .limit(1);
  return pago;
}

/** Aplica un pago aprobado (idempotente; la lógica vive en la BD). */
export async function registrarPagoAprobado(
  db: Db,
  datos: { codigo: string; referencia: string | null; transaccion: string | null; monto: number | null; respuesta: unknown },
) {
  const { rows } = await db.execute<{ resultado: string }>(sql`
    SELECT tienda.registrar_pago_aprobado(${datos.codigo}, ${datos.referencia}, ${datos.transaccion},
                                          ${datos.monto}, ${JSON.stringify(datos.respuesta ?? {})}::jsonb) AS resultado`);
  return rows[0]!.resultado;
}

/**
 * Pregunta a Bold por el último intento de pago del pedido y aplica el
 * resultado. Devuelve el estado de Bold, o null si no hubo nada que consultar
 * o Bold no respondió.
 */
export async function sincronizarPago(db: Db, config: Config, log: FastifyBaseLogger, pedidoId: number, codigo: string) {
  if (!boldActivo(config)) return null;
  const pago = await ultimoPagoBold(db, pedidoId);
  if (!pago || pago.estado !== 'pendiente' || !pago.referenciaPasarela) return null;

  const consulta = await consultarPago(pago.referenciaPasarela, config.BOLD_LLAVE_IDENTIDAD!);
  if (!consulta) return null;

  if (consulta.estado === 'APPROVED') {
    const resultado = await registrarPagoAprobado(db, {
      codigo,
      referencia: pago.referenciaPasarela,
      transaccion: consulta.transaccion,
      monto: consulta.monto,
      respuesta: { fuente: 'consulta', ...consulta.datos },
    });
    (resultado === 'aprobado' || resultado === 'ya_registrado' ? log.info : log.warn).call(
      log,
      { pedido: codigo, resultado },
      'Pago Bold aprobado (consulta)',
    );
  } else if (consulta.estado !== pago.ultimoEstadoPasarela) {
    await db
      .update(pagos)
      .set({ ultimoEstadoPasarela: consulta.estado.slice(0, 30) })
      .where(and(eq(pagos.id, pago.id), eq(pagos.estado, 'pendiente')));
  }
  return consulta.estado;
}

/** Cancela un pedido que sigue esperando el pago (re-verifica el estado con bloqueo). */
async function cancelarPorVencimiento(db: Db, pedidoId: number) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select({ estado: pedidos.estado }).from(pedidos).where(eq(pedidos.id, pedidoId)).for('update');
    if (p?.estado !== 'esperando_pago') return false;
    await tx.execute(
      sql`SELECT tienda.cambiar_estado_pedido(${pedidoId}, 'cancelado', NULL, 'Cancelado automáticamente: no se recibió el pago a tiempo')`,
    );
    return true;
  });
}

const UN_DIA = 24 * 60 * 60 * 1000;

/**
 * Cancela los pedidos cuya reserva venció sin pago y devuelve su stock.
 * Antes de cancelar pregunta a Bold: si el pago entró, lo aplica; si sigue
 * en proceso (p. ej. PSE), espera hasta 24 h. Devuelve cuántos canceló.
 */
export async function vencerPagosPendientes(app: FastifyInstance, ahora = new Date()) {
  const { db, config, log } = app;
  const vencidos = await db
    .select({ pedidoId: pedidos.id, codigo: pedidos.codigo, referencia: pagos.referenciaPasarela, expiraEn: pagos.expiraEn })
    .from(pedidos)
    .innerJoin(pagos, eq(pagos.pedidoId, pedidos.id))
    .where(and(eq(pedidos.estado, 'esperando_pago'), eq(pagos.estado, 'pendiente'), lt(pagos.expiraEn, ahora)))
    .orderBy(pagos.expiraEn)
    .limit(25);

  let cancelados = 0;
  for (const v of vencidos) {
    const muyViejo = ahora.getTime() - v.expiraEn!.getTime() > UN_DIA;
    if (v.referencia && !muyViejo) {
      // El cliente abrió la pasarela: confirmar con Bold antes de cancelar.
      if (!boldActivo(config)) continue;
      const estado = await sincronizarPago(db, config, log, v.pedidoId, v.codigo);
      if (estado === null || estado === 'APPROVED' || EN_PROCESO.has(estado)) continue;
    }
    if (await cancelarPorVencimiento(db, v.pedidoId)) {
      cancelados++;
      log.info({ pedido: v.codigo }, 'Pedido cancelado: el pago en línea no se completó a tiempo');
    }
  }
  return cancelados;
}

// ======================================================= rutas del cliente
export const rutasPagoCliente: FastifyPluginAsyncZod = async (app) => {
  const { db, config } = app;
  app.addHook('onRequest', app.autenticar);

  const pedidoDelUsuario = async (usuarioId: number, codigo: string) => {
    const [p] = await db
      .select({ id: pedidos.id, codigo: pedidos.codigo, estado: pedidos.estado, metodoPago: pedidos.metodoPago, total: pedidos.total, telefono: pedidos.envioTelefono })
      .from(pedidos)
      .where(and(eq(pedidos.codigo, codigo.toUpperCase()), eq(pedidos.usuarioId, usuarioId)));
    if (!p) throw noEncontrado('Pedido no encontrado');
    return p;
  };

  // Datos firmados para abrir la pasarela de Bold (un intento nuevo cada vez).
  app.post(
    '/pedidos/:codigo/pago-bold',
    { schema: { params: paramsCodigo }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req) => {
      if (!boldActivo(config)) throw noDisponible();
      const usuarioId = req.usuarioId();
      const p = await pedidoDelUsuario(usuarioId, req.params.codigo);
      if (p.metodoPago !== 'bold') throw conflicto('NO_ES_PAGO_EN_LINEA', 'Este pedido se paga contra entrega.');

      // Si ya hubo un intento, confirmar con Bold que no se pagó (evita cobrar dos veces).
      if (p.estado === 'esperando_pago') {
        const estado = await sincronizarPago(db, config, req.log, p.id, p.codigo);
        if (estado && EN_PROCESO.has(estado)) {
          throw conflicto('PAGO_EN_PROCESO', 'Tu pago anterior todavía se está procesando. Espera unos minutos antes de intentar de nuevo.');
        }
      }
      const [actual] = await db.select({ estado: pedidos.estado }).from(pedidos).where(eq(pedidos.id, p.id));
      if (actual!.estado !== 'esperando_pago') {
        throw actual!.estado === 'cancelado'
          ? conflicto('PEDIDO_CANCELADO', 'Este pedido fue cancelado. Puedes hacer uno nuevo desde la tienda.')
          : conflicto('YA_PAGADO', 'Este pedido ya fue pagado.');
      }

      const pago = await ultimoPagoBold(db, p.id);
      if (!pago || pago.estado !== 'pendiente') throw conflicto('YA_PAGADO', 'Este pedido ya fue pagado.');
      if (!pago.expiraEn || pago.expiraEn.getTime() <= Date.now()) {
        throw conflicto('PAGO_VENCIDO', 'Se agotó el tiempo para pagar este pedido. Puedes hacer uno nuevo desde la tienda.');
      }

      const referencia = nuevaReferencia(p.codigo);
      await db.update(pagos).set({ referenciaPasarela: referencia, ultimoEstadoPasarela: null }).where(eq(pagos.id, pago.id));

      const [u] = await db
        .select({ email: usuarios.email, nombre: usuarios.nombre, apellido: usuarios.apellido })
        .from(usuarios)
        .where(eq(usuarios.id, usuarioId));
      req.log.info({ pedido: p.codigo, referencia }, 'Intento de pago Bold');

      return {
        script: BOLD_SCRIPT,
        apiKey: config.BOLD_LLAVE_IDENTIDAD!,
        orderId: referencia,
        amount: p.total,
        currency: 'COP' as const,
        integritySignature: firmaIntegridad(referencia, p.total, 'COP', config.BOLD_LLAVE_SECRETA!),
        description: `Pedido ${p.codigo} en Punto Tech`,
        // Bold rechaza (error BTN-001) cualquier URL de regreso que no sea un
        // dominio https real, incluido localhost (verificado en su sandbox).
        // Sin ella, la página del pedido vigila el pago mientras la pasarela está abierta.
        redirectionUrl: config.WEB_URL.startsWith('https://') ? `${config.WEB_URL.replace(/\/$/, '')}/pedidos/${p.codigo}` : null,
        customerData: {
          email: u!.email,
          fullName: `${u!.nombre} ${u!.apellido}`.trim(),
          phone: p.telefono.replace(/\D/g, '').slice(-10),
          dialCode: '+57',
        },
        expiraEn: pago.expiraEn,
      };
    },
  );

  // Estado del pago (la página del pedido lo consulta mientras el cliente espera).
  app.get(
    '/pedidos/:codigo/pago',
    { schema: { params: paramsCodigo }, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => {
      const p = await pedidoDelUsuario(req.usuarioId(), req.params.codigo);
      if (p.metodoPago === 'bold' && p.estado === 'esperando_pago') {
        await sincronizarPago(db, config, req.log, p.id, p.codigo);
      }
      const [estado] = await db.select({ estado: pedidos.estado }).from(pedidos).where(eq(pedidos.id, p.id));
      const pago = await ultimoPagoBold(db, p.id);
      return {
        estadoPedido: estado!.estado,
        pago: pago
          ? {
              estado: pago.estado,
              expiraEn: pago.expiraEn,
              ultimoEstadoPasarela: pago.ultimoEstadoPasarela,
              pagadoEn: pago.pagadoEn,
            }
          : null,
      };
    },
  );
};

// ================================================================== webhook
export const rutasWebhookBold: FastifyPluginAsyncZod = async (app) => {
  const { db, config } = app;

  // La firma se calcula sobre el cuerpo CRUDO: aquí no se parsea el JSON.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, cuerpo, listo) => listo(null, cuerpo));

  app.post('/pagos/bold/webhook', { config: { rateLimit: false } }, async (req, reply) => {
    if (!boldActivo(config)) return reply.status(503).send({ error: { codigo: 'PAGO_EN_LINEA_NO_DISPONIBLE', mensaje: 'Bold no está configurado' } });

    const cuerpo = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!firmaWebhookValida(cuerpo, req.headers['x-bold-signature'], config.BOLD_LLAVE_SECRETA!)) {
      req.log.warn('Webhook de Bold con firma inválida');
      return reply.status(401).send({ error: { codigo: 'FIRMA_INVALIDA', mensaje: 'Firma inválida' } });
    }

    let evento: { type?: string; subject?: string; data?: Record<string, unknown> };
    try {
      evento = JSON.parse(cuerpo.toString('utf8'));
    } catch {
      return reply.status(400).send({ error: { codigo: 'JSON_INVALIDO', mensaje: 'Cuerpo no válido' } });
    }

    const data = evento.data ?? {};
    const referencia = (data.metadata as { reference?: unknown } | undefined)?.reference;
    const codigo = codigoDeReferencia(referencia);
    const transaccion = String(data.payment_id ?? evento.subject ?? '') || null;

    // Bold envía TODAS las ventas del comercio (también datáfono): solo
    // procesamos las que vienen de esta tienda.
    if (!codigo) {
      req.log.info({ tipo: evento.type, referencia }, 'Webhook de Bold ignorado (no es un pedido de la tienda)');
      return { recibido: true };
    }

    switch (evento.type) {
      case 'SALE_APPROVED': {
        const total = Number((data.amount as { total?: unknown } | undefined)?.total);
        const resultado = await registrarPagoAprobado(db, {
          codigo,
          referencia: referencia as string,
          transaccion,
          monto: Number.isFinite(total) ? total : null,
          respuesta: evento,
        });
        (resultado === 'aprobado' || resultado === 'ya_registrado' ? req.log.info : req.log.warn).call(
          req.log,
          { pedido: codigo, resultado },
          'Webhook Bold: venta aprobada',
        );
        break;
      }
      case 'SALE_REJECTED':
        await db
          .update(pagos)
          .set({ ultimoEstadoPasarela: 'REJECTED', respuestaProveedor: evento })
          .where(and(eq(pagos.referenciaPasarela, referencia as string), eq(pagos.estado, 'pendiente')));
        req.log.info({ pedido: codigo }, 'Webhook Bold: venta rechazada');
        break;
      case 'VOID_APPROVED':
        if (transaccion) {
          await db
            .update(pagos)
            .set({ ultimoEstadoPasarela: 'VOIDED', requiereRevision: 'Bold anuló este pago: revisar el pedido' })
            .where(eq(pagos.referenciaExterna, transaccion));
        }
        req.log.warn({ pedido: codigo }, 'Webhook Bold: pago anulado');
        break;
      default:
        req.log.info({ pedido: codigo, tipo: evento.type }, 'Webhook Bold sin acción');
    }
    // Bold exige 200 en menos de 2 s; si no, reintenta.
    return { recibido: true };
  });
};

// -----------------------------------------------------------------------------
// Tarea programada (Vercel Cron, Supabase pg_cron o cualquier servicio de cron):
// cancela los pedidos cuyo tiempo para pagar venció. Protegida con CRON_SECRET.
// -----------------------------------------------------------------------------
export const rutasTareas: FastifyPluginAsyncZod = async (app) => {
  app.get('/tareas/vencer-pagos', { config: { rateLimit: false } }, async (req, reply) => {
    const secreto = app.config.CRON_SECRET;
    if (!secreto) {
      return reply.status(503).send({ error: { codigo: 'TAREA_NO_CONFIGURADA', mensaje: 'Falta CRON_SECRET' } });
    }
    const esperado = Buffer.from(`Bearer ${secreto}`);
    const enviado = Buffer.from(String(req.headers.authorization ?? ''));
    if (enviado.length !== esperado.length || !timingSafeEqual(enviado, esperado)) {
      return reply.status(401).send({ error: { codigo: 'NO_AUTORIZADO', mensaje: 'No autorizado' } });
    }
    return { cancelados: await vencerPagosPendientes(app) };
  });
};
