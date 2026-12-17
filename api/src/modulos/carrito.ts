// Carrito.
// - Visitante: el carrito vive en el navegador; POST /carrito/cotizar devuelve
//   precios, stock y totales reales (sirve también para el mensaje de WhatsApp).
// - Con sesión: el carrito se guarda en la BD. Al iniciar sesión el frontend
//   llama a POST /carrito/fusionar para unir lo que tenía como visitante.
// Los precios SIEMPRE salen de la BD (función cotizar_items), nunca del cliente.
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod, ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../db/cliente.js';
import { carritoItems, vCatalogo } from '../db/schema.js';
import { conflicto, noEncontrado, solicitudInvalida } from '../lib/errores.js';

const MAX_UNIDADES = 99;
const MAX_ITEMS = 50;

const esquemaItems = z
  .array(
    z.object({
      productoId: z.number().int().positive(),
      cantidad: z.number().int().min(1).max(MAX_UNIDADES),
    }),
  )
  .max(MAX_ITEMS);

type ItemEntrada = z.infer<typeof esquemaItems>[number];

type FilaCotizacion = {
  producto_id: number;
  cantidad: number;
  nombre: string | null;
  activo: boolean | null;
  stock: number | null;
  precio_original: number | null;
  precio_final: number | null;
  subtotal: number | null;
  slug: string | null;
  marca: string | null;
  imagen: string | null;
  estado_stock: string | null;
}

export async function costoEnvio(db: Db): Promise<number> {
  const r = await db.execute<{ costo: number }>(sql`SELECT tienda.costo_envio_vigente() AS costo`);
  return Number(r.rows[0]?.costo ?? 0);
}

/** Cotiza ítems con precios y stock vigentes y arma el resumen del carrito. */
export async function cotizar(db: Db, items: ItemEntrada[]) {
  const envio = await costoEnvio(db);
  if (items.length === 0) {
    return { items: [], unidades: 0, subtotal: 0, ahorro: 0, costoEnvio: envio, total: 0, puedeComprar: false };
  }
  const json = JSON.stringify(items.map((i) => ({ producto_id: i.productoId, cantidad: i.cantidad })));
  const { rows } = await db.execute<FilaCotizacion>(sql`
    SELECT c.producto_id, c.cantidad, c.nombre, c.activo, c.stock, c.precio_original,
           c.precio_final, c.subtotal, v.slug, v.marca, v.imagen_principal AS imagen, v.estado_stock
    FROM tienda.cotizar_items(${json}::jsonb) c
    LEFT JOIN tienda.v_catalogo v ON v.id = c.producto_id`);

  const lineas = rows.map((r) => {
    const visible = r.nombre !== null && r.activo === true && r.slug !== null;
    const stock = r.stock ?? 0;
    let problema: string | null = null;
    if (!visible) problema = 'Este producto ya no está disponible';
    else if (stock === 0) problema = 'Producto agotado';
    else if (r.cantidad > stock) problema = `Solo quedan ${stock} unidades`;
    return {
      productoId: r.producto_id,
      slug: r.slug,
      nombre: r.nombre,
      marca: r.marca,
      imagen: r.imagen,
      cantidad: r.cantidad,
      precioOriginal: r.precio_original,
      precioUnitario: r.precio_final,
      subtotal: visible ? r.subtotal : 0,
      stock,
      estadoStock: r.estado_stock,
      problema,
    };
  });

  const validas = lineas.filter((l) => l.problema === null);
  const subtotal = validas.reduce((s, l) => s + (l.subtotal ?? 0), 0);
  const ahorro = validas.reduce((s, l) => s + ((l.precioOriginal ?? 0) - (l.precioUnitario ?? 0)) * l.cantidad, 0);
  return {
    items: lineas,
    unidades: validas.reduce((s, l) => s + l.cantidad, 0),
    subtotal,
    ahorro,
    costoEnvio: envio,
    total: subtotal > 0 ? subtotal + envio : 0,
    // Solo se puede comprar si no hay productos con problemas.
    puedeComprar: lineas.length > 0 && validas.length === lineas.length,
  };
}

export async function itemsDelCarrito(db: Db, usuarioId: number): Promise<ItemEntrada[]> {
  return db
    .select({ productoId: carritoItems.productoId, cantidad: carritoItems.cantidad })
    .from(carritoItems)
    .where(eq(carritoItems.usuarioId, usuarioId))
    .orderBy(carritoItems.createdAt);
}

const rutas: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;
  const resumen = (usuarioId: number) => itemsDelCarrito(db, usuarioId).then((i) => cotizar(db, i));

  // Público: cotizar un carrito de visitante.
  app.post('/carrito/cotizar', { schema: { body: z.object({ items: esquemaItems }) } }, async (req) =>
    cotizar(db, req.body.items),
  );

  // ----------------------------------------------------- con sesión
  app.register(async (base) => {
    const privado = base.withTypeProvider<ZodTypeProvider>();
    privado.addHook('onRequest', app.autenticar);

    privado.get('/carrito', async (req) => resumen(req.usuarioId()));

    // Fija la cantidad de un producto (agrega si no estaba).
    privado.put(
      '/carrito/items/:productoId',
      {
        schema: {
          params: z.object({ productoId: z.coerce.number().int().positive() }),
          body: z.object({ cantidad: z.number().int().min(1).max(MAX_UNIDADES) }),
        },
      },
      async (req) => {
        const usuarioId = req.usuarioId();
        const { productoId } = req.params;
        const [p] = await db
          .select({ stock: vCatalogo.stock, nombre: vCatalogo.nombre })
          .from(vCatalogo)
          .where(eq(vCatalogo.id, productoId));
        if (!p) throw noEncontrado('Producto no encontrado');
        if (p.stock === 0) throw conflicto('AGOTADO', `"${p.nombre}" está agotado`);
        if (req.body.cantidad > p.stock) {
          throw conflicto('STOCK_INSUFICIENTE', `Solo quedan ${p.stock} unidades de "${p.nombre}"`, {
            disponibles: p.stock,
          });
        }
        const [{ total }] = (await db
          .select({ total: sql<number>`count(*)::int` })
          .from(carritoItems)
          .where(eq(carritoItems.usuarioId, usuarioId))) as [{ total: number }];
        if (total >= MAX_ITEMS) {
          const yaEsta = await db
            .select({ x: carritoItems.productoId })
            .from(carritoItems)
            .where(and(eq(carritoItems.usuarioId, usuarioId), eq(carritoItems.productoId, productoId)));
          if (yaEsta.length === 0) throw solicitudInvalida(`El carrito admite máximo ${MAX_ITEMS} productos distintos`);
        }
        await db
          .insert(carritoItems)
          .values({ usuarioId, productoId, cantidad: req.body.cantidad })
          .onConflictDoUpdate({
            target: [carritoItems.usuarioId, carritoItems.productoId],
            set: { cantidad: req.body.cantidad },
          });
        return resumen(usuarioId);
      },
    );

    privado.delete(
      '/carrito/items/:productoId',
      { schema: { params: z.object({ productoId: z.coerce.number().int().positive() }) } },
      async (req) => {
        const usuarioId = req.usuarioId();
        await db
          .delete(carritoItems)
          .where(and(eq(carritoItems.usuarioId, usuarioId), eq(carritoItems.productoId, req.params.productoId)));
        return resumen(usuarioId);
      },
    );

    privado.delete('/carrito', async (req, reply) => {
      await db.delete(carritoItems).where(eq(carritoItems.usuarioId, req.usuarioId()));
      return reply.status(204).send();
    });

    // Une el carrito de visitante con el guardado. Se queda con la cantidad
    // mayor de cada producto, limitada al stock. Ignora productos no disponibles.
    privado.post('/carrito/fusionar', { schema: { body: z.object({ items: esquemaItems }) } }, async (req) => {
      const usuarioId = req.usuarioId();
      if (req.body.items.length > 0) {
        const json = JSON.stringify(req.body.items.map((i) => ({ p: i.productoId, c: i.cantidad })));
        await db.execute(sql`
          INSERT INTO tienda.carrito_items (usuario_id, producto_id, cantidad)
          SELECT ${usuarioId}, v.id, LEAST(max(e.c), v.stock, ${MAX_UNIDADES})
          FROM jsonb_to_recordset(${json}::jsonb) AS e(p bigint, c int)
          JOIN tienda.v_catalogo v ON v.id = e.p AND v.stock > 0
          GROUP BY v.id, v.stock
          ON CONFLICT (usuario_id, producto_id) DO UPDATE
            SET cantidad = LEAST(GREATEST(tienda.carrito_items.cantidad, EXCLUDED.cantidad), ${MAX_UNIDADES})`);
      }
      return resumen(usuarioId);
    });

    // Vista previa de un cupón sobre el carrito actual (no lo consume).
    privado.post(
      '/carrito/cupon',
      { schema: { body: z.object({ codigo: z.string().trim().min(3).max(30) }) } },
      async (req) => {
        const usuarioId = req.usuarioId();
        const carrito = await resumen(usuarioId);
        if (carrito.subtotal === 0) throw solicitudInvalida('Tu carrito está vacío');
        const { rows } = await db.execute<{ codigo: string; descuento: number }>(
          sql`SELECT codigo, descuento FROM tienda.validar_cupon(${usuarioId}, ${req.body.codigo}, ${carrito.subtotal})`,
        );
        const descuento = Number(rows[0]!.descuento);
        return {
          codigo: rows[0]!.codigo,
          descuento,
          subtotal: carrito.subtotal,
          costoEnvio: carrito.costoEnvio,
          total: carrito.subtotal - descuento + carrito.costoEnvio,
        };
      },
    );
  });
};

export default rutas;
