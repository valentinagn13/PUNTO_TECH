// Pago en línea con Bold: creación del pedido, firma de integridad, webhook
// firmado, idempotencia, montos que no cuadran y vencimiento de la reserva.
// Bold se simula: ninguna prueba sale a internet.
import { createHash, createHmac } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { construirApp } from '../src/app.js';
import { boldActivo, cargarConfig } from '../src/config.js';
import { vencerPagosPendientes } from '../src/modulos/pagos.js';
import { prepararBd } from './preparar-bd.js';

const LLAVE_IDENTIDAD = 'llave-identidad-de-pruebas';
const LLAVE_SECRETA = 'llave-secreta-de-pruebas';

let app: Awaited<ReturnType<typeof construirApp>>;
let bd: Awaited<ReturnType<typeof prepararBd>>;
let pglite: PGlite;
let headers: Record<string, string>;
let direccionId: number;

const consultar = async <T>(sql: string) => (await pglite.query<T>(sql)).rows;
const idDe = async (slug: string) => (await consultar<{ id: number }>(`SELECT id FROM tienda.productos WHERE slug = '${slug}'`))[0]!.id;
const stockDe = async (slug: string) => (await consultar<{ stock: number }>(`SELECT stock FROM tienda.productos WHERE slug = '${slug}'`))[0]!.stock;

/** Envía un webhook como lo haría Bold (firma = HMAC-SHA256 hex del cuerpo en Base64). */
function webhook(evento: unknown, firma?: string) {
  const cuerpo = JSON.stringify(evento);
  const firmaReal = createHmac('sha256', LLAVE_SECRETA).update(Buffer.from(cuerpo).toString('base64')).digest('hex');
  return app.inject({
    method: 'POST',
    url: '/api/pagos/bold/webhook',
    headers: { 'content-type': 'application/json', 'x-bold-signature': firma ?? firmaReal },
    payload: cuerpo,
  });
}

const ventaAprobada = (referencia: string, total: number, paymentId = `TX-${Math.random().toString(36).slice(2, 10)}`) => ({
  id: crypto.randomUUID(),
  type: 'SALE_APPROVED',
  subject: paymentId,
  source: '/payments',
  spec_version: '1.0',
  time: Date.now(),
  data: { payment_id: paymentId, amount: { currency: 'COP', total }, metadata: { reference: referencia }, payment_method: 'PSE' },
});

/** Simula la consulta de estado de Bold (payment-voucher). */
function boldResponde(estado: string, extra: Record<string, unknown> = {}) {
  const espia = vi.fn(async () => new Response(JSON.stringify({ payment_status: estado, ...extra }), { status: 200 }));
  vi.stubGlobal('fetch', espia);
  return espia;
}

/** Crea un pedido con pago en línea desde el carrito del cliente de prueba. */
async function pedidoBold(slug = 'cable-ugreen-usb-c-100w-2m') {
  await app.inject({ method: 'PUT', url: `/api/carrito/items/${await idDe(slug)}`, headers, payload: { cantidad: 1 } });
  const r = await app.inject({ method: 'POST', url: '/api/pedidos', headers, payload: { direccionId, metodoPago: 'bold' } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json() as { codigo: string; total: number; estado: string; puedeCancelar: boolean; pago: { metodo: string; estado: string; expiraEn: string } };
}

async function iniciarPago(codigo: string) {
  const r = await app.inject({ method: 'POST', url: `/api/pedidos/${codigo}/pago-bold`, headers });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as { orderId: string; amount: number; currency: string; integritySignature: string; apiKey: string; redirectionUrl: string | null };
}

const estadoDe = async (codigo: string) =>
  (await consultar<{ estado: string }>(`SELECT estado::text FROM tienda.pedidos WHERE codigo = '${codigo}'`))[0]!.estado;

beforeAll(async () => {
  bd = await prepararBd(54330);
  pglite = bd.pglite;
  app = await construirApp(
    cargarConfig({
      NODE_ENV: 'test',
      DATABASE_URL: bd.url,
      DB_POOL_MAX: '1',
      JWT_SECRET: 'secreto-de-pruebas-con-mas-de-32-caracteres',
      RATE_LIMIT_GLOBAL: '100000',
      WEB_URL: 'http://localhost:3000',
      BOLD_LLAVE_IDENTIDAD: LLAVE_IDENTIDAD,
      BOLD_LLAVE_SECRETA: LLAVE_SECRETA,
      CRON_SECRET: 'secreto-del-cron-de-pruebas',
    }),
  );
  await app.ready();

  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { usuario: 'camimartinez', password: 'PuntoTech2026!' } });
  expect(login.statusCode, login.body).toBe(200);
  headers = { authorization: `Bearer ${login.json().accessToken}` };
  direccionId = (
    await consultar<{ id: number }>(
      "SELECT d.id FROM tienda.direcciones d JOIN tienda.usuarios u ON u.id = d.usuario_id WHERE u.username = 'camimartinez' LIMIT 1",
    )
  )[0]!.id;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app?.close();
  await bd?.cerrar();
});

describe('configuración de Bold', () => {
  it('sin llaves (o con líneas vacías en el .env) el pago en línea queda apagado', () => {
    const base = { DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32) };
    expect(boldActivo(cargarConfig({ ...base, BOLD_LLAVE_IDENTIDAD: '', BOLD_LLAVE_SECRETA: '' }))).toBe(false);
    expect(boldActivo(cargarConfig({ ...base, BOLD_LLAVE_IDENTIDAD: LLAVE_IDENTIDAD }))).toBe(false);
    expect(boldActivo(cargarConfig({ ...base, BOLD_LLAVE_IDENTIDAD: LLAVE_IDENTIDAD, BOLD_LLAVE_SECRETA: LLAVE_SECRETA }))).toBe(true);
  });

  it('la tienda ofrece el pago en línea cuando hay llaves', async () => {
    const t = (await app.inject({ url: '/api/tienda' })).json();
    expect(t.metodosPago.map((m: { id: string }) => m.id)).toEqual(['bold', 'contra_entrega', 'whatsapp']);
    expect(t.minutosParaPagar).toBe(30);
  });
});

describe('pago en línea con Bold', () => {
  it('crea el pedido esperando el pago, reserva stock 30 min y firma el intento', async () => {
    const stock = await stockDe('cable-ugreen-usb-c-100w-2m');
    const p = await pedidoBold();
    expect(p.estado).toBe('esperando_pago');
    expect(p.puedeCancelar).toBe(true);
    expect(p.pago).toMatchObject({ metodo: 'bold', estado: 'pendiente' });
    const minutos = (new Date(p.pago.expiraEn).getTime() - Date.now()) / 60_000;
    expect(minutos).toBeGreaterThan(29);
    expect(minutos).toBeLessThanOrEqual(30);
    expect(await stockDe('cable-ugreen-usb-c-100w-2m')).toBe(stock - 1);

    const datos = await iniciarPago(p.codigo);
    expect(datos.orderId).toMatch(new RegExp(`^${p.codigo}-[0-9a-f]{8}$`));
    expect(datos).toMatchObject({ amount: p.total, currency: 'COP', apiKey: LLAVE_IDENTIDAD });
    // Bold rechaza URLs de regreso con localhost: solo se envía con un dominio https.
    expect(datos.redirectionUrl).toBeNull();
    // Hash de integridad: SHA256(order-id + monto + divisa + llave secreta).
    const esperado = createHash('sha256').update(`${datos.orderId}${p.total}COP${LLAVE_SECRETA}`).digest('hex');
    expect(datos.integritySignature).toBe(esperado);
    // La llave secreta nunca sale al navegador.
    expect(JSON.stringify(datos)).not.toContain(LLAVE_SECRETA);

    // Cada intento usa un order-id nuevo (antes confirma con Bold que no se pagó).
    boldResponde('NO_TRANSACTION_FOUND');
    const otro = await iniciarPago(p.codigo);
    expect(otro.orderId).not.toBe(datos.orderId);
  });

  it('rechaza webhooks sin firma o con firma falsa', async () => {
    const evento = ventaAprobada('PT-001001-abcdef12', 1000);
    expect((await webhook(evento, 'a'.repeat(64))).statusCode).toBe(401);
    const sinFirma = await app.inject({ method: 'POST', url: '/api/pagos/bold/webhook', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(evento) });
    expect(sinFirma.statusCode).toBe(401);
  });

  it('el webhook aprobado confirma el pedido una sola vez aunque Bold lo repita', async () => {
    const p = await pedidoBold();
    const { orderId } = await iniciarPago(p.codigo);
    const evento = ventaAprobada(orderId, p.total, 'TX-APROBADA-1');

    const r = await webhook(evento);
    expect(r.statusCode, r.body).toBe(200);
    expect(await estadoDe(p.codigo)).toBe('confirmado');

    // Reintento de Bold: no duplica nada.
    expect((await webhook(evento)).statusCode).toBe(200);
    const filas = await consultar<{ estado: string; referencia_externa: string; requiere_revision: string | null }>(
      `SELECT pg.estado::text, pg.referencia_externa, pg.requiere_revision FROM tienda.pagos pg
         JOIN tienda.pedidos pe ON pe.id = pg.pedido_id WHERE pe.codigo = '${p.codigo}'`,
    );
    expect(filas).toEqual([{ estado: 'aprobado', referencia_externa: 'TX-APROBADA-1', requiere_revision: null }]);

    const detalle = (await app.inject({ url: `/api/pedidos/${p.codigo}`, headers })).json();
    expect(detalle).toMatchObject({ estado: 'confirmado', puedeCancelar: false, pago: { metodo: 'bold', estado: 'aprobado' } });
    expect(detalle.historial.at(-1).nota).toBe('Pago aprobado con Bold');

    // Ya pagado: no se puede abrir otro intento.
    const otro = await app.inject({ method: 'POST', url: `/api/pedidos/${p.codigo}/pago-bold`, headers });
    expect(otro.json().error.codigo).toBe('YA_PAGADO');
  });

  it('ignora ventas que no son de la tienda (datáfono u otros) y no aprueba montos distintos', async () => {
    expect((await webhook(ventaAprobada('venta-datafono-123', 50000))).statusCode).toBe(200);

    const p = await pedidoBold();
    const { orderId } = await iniciarPago(p.codigo);
    expect((await webhook(ventaAprobada(orderId, p.total - 1000))).statusCode).toBe(200);
    expect(await estadoDe(p.codigo)).toBe('esperando_pago');
    const revision = await consultar<{ codigo: string }>(`SELECT codigo FROM tienda.v_pagos_por_revisar WHERE codigo = '${p.codigo}'`);
    expect(revision).toHaveLength(1);
    await app.inject({ method: 'POST', url: `/api/pedidos/${p.codigo}/cancelar`, headers, payload: {} });
  });

  it('la consulta de estado aplica el pago si el webhook aún no llegó', async () => {
    const p = await pedidoBold();
    const { orderId } = await iniciarPago(p.codigo);
    const espia = boldResponde('APPROVED', { transaction_id: 'TX-CONSULTA-1', total: p.total });
    const r = (await app.inject({ url: `/api/pedidos/${p.codigo}/pago`, headers })).json();
    expect(r).toMatchObject({ estadoPedido: 'confirmado', pago: { estado: 'aprobado' } });
    expect(espia).toHaveBeenCalledWith(
      `https://payments.api.bold.co/v2/payment-voucher/${orderId}`,
      expect.objectContaining({ headers: { Authorization: `x-api-key ${LLAVE_IDENTIDAD}` } }),
    );
    // Luego llega el webhook del mismo pago: se reconoce, no es un duplicado.
    expect((await webhook(ventaAprobada(orderId, p.total, 'TX-CONSULTA-1'))).statusCode).toBe(200);
    const revision = await consultar(`SELECT 1 FROM tienda.v_pagos_por_revisar WHERE codigo = '${p.codigo}'`);
    expect(revision).toHaveLength(0);
  });

  it('vence la reserva: cancela y devuelve el stock, salvo que Bold diga que se pagó o sigue en proceso', async () => {
    const vencer = (codigo: string) =>
      pglite.query(`UPDATE tienda.pagos SET expira_en = now() - interval '1 minute'
                      WHERE pedido_id = (SELECT id FROM tienda.pedidos WHERE codigo = '${codigo}')`);

    // a) Nunca abrió la pasarela → se cancela y el stock vuelve.
    const stock = await stockDe('parlante-jbl-go-4');
    const a = await pedidoBold('parlante-jbl-go-4');
    expect(await stockDe('parlante-jbl-go-4')).toBe(stock - 1);
    await vencer(a.codigo);
    expect(await vencerPagosPendientes(app)).toBe(1);
    expect(await estadoDe(a.codigo)).toBe('cancelado');
    expect(await stockDe('parlante-jbl-go-4')).toBe(stock);

    // b) Abrió la pasarela y el pago está en proceso (PSE) → se espera.
    const b = await pedidoBold();
    await iniciarPago(b.codigo);
    await vencer(b.codigo);
    boldResponde('PENDING');
    expect(await vencerPagosPendientes(app)).toBe(0);
    expect(await estadoDe(b.codigo)).toBe('esperando_pago');

    // c) Bold dice que sí se pagó → se confirma en lugar de cancelar.
    boldResponde('APPROVED', { transaction_id: 'TX-VENCIDO-1', total: b.total });
    expect(await vencerPagosPendientes(app)).toBe(0);
    expect(await estadoDe(b.codigo)).toBe('confirmado');

    // d) Bold no responde → no se toma ninguna decisión.
    const d = await pedidoBold();
    await iniciarPago(d.codigo);
    await vencer(d.codigo);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('sin red'); }));
    expect(await vencerPagosPendientes(app)).toBe(0);
    expect(await estadoDe(d.codigo)).toBe('esperando_pago');
    boldResponde('REJECTED');
    expect(await vencerPagosPendientes(app)).toBe(1);
    expect(await estadoDe(d.codigo)).toBe('cancelado');

    // e) Abrió la pasarela pero nunca pagó: Bold responde 404 → se cancela.
    const e = await pedidoBold();
    await iniciarPago(e.codigo);
    await vencer(e.codigo);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"payload":{},"errors":[{"message":"no fue encontrada"}]}', { status: 404 })));
    expect(await vencerPagosPendientes(app)).toBe(1);
    expect(await estadoDe(e.codigo)).toBe('cancelado');

    // f) Otros errores de Bold (p. ej. 500) no deciden nada…
    const f = await pedidoBold();
    await iniciarPago(f.codigo);
    await vencer(f.codigo);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"interno"}', { status: 500 })));
    expect(await vencerPagosPendientes(app)).toBe(0);
    expect(await estadoDe(f.codigo)).toBe('esperando_pago');

    // …pero el 400 "payment_method none" (abrió la pasarela sin elegir medio
    // de pago, respuesta real del sandbox) significa que no hubo pago → se cancela.
    const error400 = '{"payload": {}, "errors": [{"message": "1 validation error for VoucherResponse\\npayment_method\\n  none is not an allowed value (type=type_error.none.not_allowed)"}]}';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(error400, { status: 400 })));
    expect(await vencerPagosPendientes(app)).toBe(1);
    expect(await estadoDe(f.codigo)).toBe('cancelado');
  });

  it('un pago que llega después de cancelado queda marcado para revisión', async () => {
    const p = await pedidoBold();
    const { orderId } = await iniciarPago(p.codigo);
    boldResponde('NO_TRANSACTION_FOUND');
    const c = await app.inject({ method: 'POST', url: `/api/pedidos/${p.codigo}/cancelar`, headers, payload: {} });
    expect(c.json().estado, c.body).toBe('cancelado');
    vi.unstubAllGlobals();

    expect((await webhook(ventaAprobada(orderId, p.total))).statusCode).toBe(200);
    expect(await estadoDe(p.codigo)).toBe('cancelado');
    const [fila] = await consultar<{ requiere_revision: string }>(`SELECT requiere_revision FROM tienda.v_pagos_por_revisar WHERE codigo = '${p.codigo}'`);
    expect(fila!.requiere_revision).toMatch(/reembolsar/);
  });


  it('la tarea programada solo responde con el CRON_SECRET y cancela los vencidos', async () => {
    const url = '/api/tareas/vencer-pagos';
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url, headers: { authorization: 'Bearer otro-secreto-cualquiera' } })).statusCode).toBe(401);

    // Pedido creado directo en la BD (la API limita 10 pedidos cada 10 minutos).
    const [nuevo] = await consultar<{ id: number }>(`
      SELECT tienda.crear_pedido(
        ${(await consultar<{ id: number }>("SELECT id FROM tienda.usuarios WHERE username = 'camimartinez'"))[0]!.id},
        ${direccionId}, '[{"producto_id": ${await idDe('cable-ugreen-usb-c-100w-2m')}, "cantidad": 1}]'::jsonb,
        NULL, NULL, false, 'bold', 30) AS id`);
    const [p] = await consultar<{ codigo: string }>(`SELECT codigo FROM tienda.pedidos WHERE id = ${nuevo!.id}`);
    await pglite.query(`UPDATE tienda.pagos SET expira_en = now() - interval '1 minute'
                        WHERE pedido_id = (SELECT id FROM tienda.pedidos WHERE codigo = '${p!.codigo}')`);
    const r = await app.inject({ method: 'GET', url, headers: { authorization: 'Bearer secreto-del-cron-de-pruebas' } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().cancelados).toBeGreaterThanOrEqual(1);
    expect(await estadoDe(p!.codigo)).toBe('cancelado');
  });
});
