// Reseñas de productos. Leerlas es público; escribir requiere sesión y que la
// BD confirme que el usuario recibió el producto (trigger trg_resenas_validar).
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { resenas, usuarios, vCatalogo } from '../db/schema.js';
import { ErrorApi, conflicto, errorPostgres, noEncontrado } from '../lib/errores.js';
import { esquemaPaginacion, paginar } from '../lib/paginacion.js';

const params = z.object({ slug: z.string().max(180) });

const esquemaResena = z.object({
  calificacion: z.number().int().min(1).max(5),
  titulo: z.string().trim().max(100).optional(),
  comentario: z.string().trim().min(3, 'Cuéntanos un poco más (mínimo 3 caracteres)').max(2000),
});

/** "Valentina G." — nunca se expone el nombre completo de otros clientes. */
const autor = sql<string>`${usuarios.nombre} || ' ' || left(${usuarios.apellido}, 1) || '.'`;

const rutas: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;

  async function productoPorSlug(slug: string) {
    const [p] = await db.select({ id: vCatalogo.id }).from(vCatalogo).where(eq(vCatalogo.slug, slug));
    if (!p) throw noEncontrado('Producto no encontrado');
    return p.id;
  }

  app.get(
    '/productos/:slug/resenas',
    {
      schema: {
        params,
        querystring: esquemaPaginacion(10, 50).extend({
          orden: z.enum(['recientes', 'mejores', 'peores']).default('recientes'),
        }),
      },
    },
    async (req) => {
      const productoId = await productoPorSlug(req.params.slug);
      const { pagina, porPagina, orden } = req.query;
      const ordenarPor =
        orden === 'mejores'
          ? [desc(resenas.calificacion), desc(resenas.createdAt)]
          : orden === 'peores'
            ? [asc(resenas.calificacion), desc(resenas.createdAt)]
            : [desc(resenas.createdAt)];

      const filas = await db
        .select({
          id: resenas.id,
          calificacion: resenas.calificacion,
          titulo: resenas.titulo,
          comentario: resenas.comentario,
          autor,
          fecha: resenas.createdAt,
          total: sql<number>`count(*) OVER ()`.mapWith(Number),
        })
        .from(resenas)
        .innerJoin(usuarios, eq(usuarios.id, resenas.usuarioId))
        .where(eq(resenas.productoId, productoId))
        .orderBy(...ordenarPor, desc(resenas.id))
        .limit(porPagina)
        .offset((pagina - 1) * porPagina);

      return paginar(
        filas.map(({ total: _t, ...r }) => ({ ...r, compraVerificada: true })),
        pagina,
        porPagina,
        filas[0]?.total ?? 0,
      );
    },
  );

  app.post(
    '/productos/:slug/resenas',
    { schema: { params, body: esquemaResena }, onRequest: app.autenticar },
    async (req, reply) => {
      const productoId = await productoPorSlug(req.params.slug);
      try {
        const [r] = await db
          .insert(resenas)
          .values({
            usuarioId: req.usuarioId(),
            productoId,
            calificacion: req.body.calificacion,
            titulo: req.body.titulo || null,
            comentario: req.body.comentario,
          })
          .returning();
        return reply.status(201).send({
          id: r!.id,
          calificacion: r!.calificacion,
          titulo: r!.titulo,
          comentario: r!.comentario,
          fecha: r!.createdAt,
        });
      } catch (err) {
        const pg = errorPostgres(err);
        if (pg?.code === '23505') throw conflicto('YA_RESENADO', 'Ya escribiste una reseña para este producto');
        if (pg?.code === 'PT403') {
          throw new ErrorApi(403, 'SIN_COMPRA_RECIBIDA', 'Solo puedes reseñar productos de pedidos que ya recibiste');
        }
        throw err;
      }
    },
  );

  // Editar la reseña propia (la regla de compra recibida ya se cumplió al crearla).
  app.patch(
    '/productos/:slug/resenas/mia',
    { schema: { params, body: esquemaResena.partial() }, onRequest: app.autenticar },
    async (req) => {
      const productoId = await productoPorSlug(req.params.slug);
      const cambios = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
      if (Object.keys(cambios).length === 0) throw new ErrorApi(400, 'SIN_CAMBIOS', 'No enviaste cambios');
      const [r] = await db
        .update(resenas)
        .set(cambios)
        .where(and(eq(resenas.usuarioId, req.usuarioId()), eq(resenas.productoId, productoId)))
        .returning();
      if (!r) throw noEncontrado('No has reseñado este producto');
      return { id: r.id, calificacion: r.calificacion, titulo: r.titulo, comentario: r.comentario, fecha: r.createdAt };
    },
  );
};

export default rutas;
