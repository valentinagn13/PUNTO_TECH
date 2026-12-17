// Lista de favoritos del usuario.
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { favoritos, vCatalogo } from '../db/schema.js';
import { noEncontrado } from '../lib/errores.js';
import { columnasTarjeta } from './catalogo.js';

const params = z.object({ productoId: z.coerce.number().int().positive() });

const rutas: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;
  app.addHook('onRequest', app.autenticar);

  app.get('/favoritos', async (req) =>
    db
      .select(columnasTarjeta)
      .from(favoritos)
      .innerJoin(vCatalogo, eq(vCatalogo.id, favoritos.productoId))
      .where(eq(favoritos.usuarioId, req.usuarioId()))
      .orderBy(desc(favoritos.createdAt)),
  );

  app.put('/favoritos/:productoId', { schema: { params } }, async (req, reply) => {
    const [p] = await db.select({ id: vCatalogo.id }).from(vCatalogo).where(eq(vCatalogo.id, req.params.productoId));
    if (!p) throw noEncontrado('Producto no encontrado');
    await db.insert(favoritos).values({ usuarioId: req.usuarioId(), productoId: p.id }).onConflictDoNothing();
    return reply.status(204).send();
  });

  app.delete('/favoritos/:productoId', { schema: { params } }, async (req, reply) => {
    await db
      .delete(favoritos)
      .where(and(eq(favoritos.usuarioId, req.usuarioId()), eq(favoritos.productoId, req.params.productoId)));
    return reply.status(204).send();
  });
};

export default rutas;
