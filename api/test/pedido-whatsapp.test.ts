// Pedido por WhatsApp: se registra en la web (stock apartado) y el pago se
// acuerda en el chat. No vence solo y se da por pagado al entregarse.
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construirApp } from '../src/app.js';
import { cargarConfig } from '../src/config.js';
import { vencerPagosPendientes } from '../src/modulos/pagos.js';
import { prepararBd } from './preparar-bd.js';

let app: Awaited<ReturnType<typeof construirApp>>;
let bd: Awaited<ReturnType<typeof prepararBd>>;
let pglite: PGlite;
let headers: Record<string, string>;
let direccionId: number;

const consultar = async <T>(sql: string) => (await pglite.query<T>(sql)).rows;
const idDe = async (slug: string) => (await consultar<{ id: number }>(`SELECT id FROM tienda.productos WHERE slug = '${slug}'`))[0]!.id;
const stockDe = async (slug: string) => (await consultar<{ stock: number }>(`SELECT stock FROM tienda.productos WHERE slug = '${slug}'`))[0]!.stock;
const estadoDe = async (codigo: string) =>
  (await consultar<{ estado: string }>(`SELECT estado::text FROM tienda.pedidos WHERE codigo = '${codigo}'`))[0]!.estado;

beforeAll(async () => {
  bd = await prepararBd(54331);
  pglite = bd.pglite;
  // Sin llaves de Bold: el pedido por WhatsApp no depende de la pasarela.
  app = await construirApp(
    cargarConfig({
      NODE_ENV: 'test',
      DATABASE_URL: bd.url,
      DB_POOL_MAX: '1',
      JWT_SECRET: 'secreto-de-pruebas-con-mas-de-32-caracteres',
      RATE_LIMIT_GLOBAL: '100000',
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

afterAll(async () => {
  await app?.close();
  await bd?.cerrar();
});

describe('pedido por WhatsApp', () => {
  it('la tienda lo ofrece aunque Bold no esté configurado', async () => {
    const t = (await app.inject({ method: 'GET', url: '/api/tienda' })).json();
    expect(t.metodosPago.map((m: { id: string }) => m.id)).toEqual(['contra_entrega', 'whatsapp']);
  });

  it('pedido por WhatsApp: queda pendiente, aparta stock, no vence y se da por pagado al entregarse', async () => {
    const slug = 'cable-ugreen-usb-c-100w-2m';
    const antes = await stockDe(slug);
    await app.inject({ method: 'PUT', url: `/api/carrito/items/${await idDe(slug)}`, headers, payload: { cantidad: 1 } });
    const r = await app.inject({ method: 'POST', url: '/api/pedidos', headers, payload: { direccionId, metodoPago: 'whatsapp' } });
    expect(r.statusCode, r.body).toBe(201);
    const p = r.json();
    expect(p).toMatchObject({ estado: 'pendiente', metodoPago: 'whatsapp', puedeCancelar: true, pago: { metodo: 'whatsapp', estado: 'pendiente', expiraEn: null } });
    expect(p.historial[0].nota).toMatch(/WhatsApp/);
    expect(await stockDe(slug)).toBe(antes - 1);

    // No es pago en línea: no se puede abrir Bold y el vencimiento no lo toca.
    expect((await app.inject({ method: 'POST', url: `/api/pedidos/${p.codigo}/pago-bold`, headers })).statusCode).not.toBe(200);
    await pglite.query(`UPDATE tienda.pedidos SET created_at = now() - interval '30 days' WHERE codigo = '${p.codigo}'`);
    await vencerPagosPendientes(app);
    expect(await estadoDe(p.codigo)).toBe('pendiente');

    for (const estado of ['confirmado', 'en_camino', 'recibido']) {
      await pglite.query(`SELECT tienda.cambiar_estado_pedido(id, '${estado}') FROM tienda.pedidos WHERE codigo = '${p.codigo}'`);
    }
    const [pago] = await consultar<{ estado: string }>(
      `SELECT g.estado::text FROM tienda.pagos g JOIN tienda.pedidos p ON p.id = g.pedido_id WHERE p.codigo = '${p.codigo}'`);
    expect(pago!.estado).toBe('aprobado');
  });
});
