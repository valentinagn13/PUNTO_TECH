// Direcciones de envío del usuario.
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { direcciones } from '../db/schema.js';
import { DEPARTAMENTOS, REGEX_TELEFONO, limpiarTelefono } from '../lib/colombia.js';
import { noEncontrado, solicitudInvalida } from '../lib/errores.js';

const MAX_DIRECCIONES = 10;
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const esquemaDireccion = z.object({
  alias: z.string().trim().min(2).max(40).default('Casa'),
  destinatario: z.string().trim().min(3).max(120),
  departamento: z.enum(DEPARTAMENTOS, { message: 'Departamento no válido' }),
  ciudad: z.string().trim().min(2).max(80),
  direccion: z.string().trim().min(5).max(200),
  barrio: opcional(80),
  telefono: z
    .string()
    .transform(limpiarTelefono)
    .pipe(z.string().regex(REGEX_TELEFONO, 'Teléfono colombiano no válido (ej. 3001234567)')),
  indicaciones: opcional(300),
  esPrincipal: z.boolean().optional(),
});

const columnas = {
  id: direcciones.id,
  alias: direcciones.alias,
  destinatario: direcciones.destinatario,
  departamento: direcciones.departamento,
  ciudad: direcciones.ciudad,
  direccion: direcciones.direccion,
  barrio: direcciones.barrio,
  telefono: direcciones.telefono,
  indicaciones: direcciones.indicaciones,
  esPrincipal: direcciones.esPrincipal,
};

const params = z.object({ id: z.coerce.number().int().positive() });

const rutas: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;
  app.addHook('onRequest', app.autenticar);

  app.get('/direcciones', async (req) =>
    db
      .select(columnas)
      .from(direcciones)
      .where(eq(direcciones.usuarioId, req.usuarioId()))
      .orderBy(desc(direcciones.esPrincipal), asc(direcciones.createdAt)),
  );

  app.post('/direcciones', { schema: { body: esquemaDireccion } }, async (req, reply) => {
    const usuarioId = req.usuarioId();
    const creada = await db.transaction(async (tx) => {
      const existentes = await tx
        .select({ id: direcciones.id })
        .from(direcciones)
        .where(eq(direcciones.usuarioId, usuarioId));
      if (existentes.length >= MAX_DIRECCIONES) {
        throw solicitudInvalida(`Puedes guardar máximo ${MAX_DIRECCIONES} direcciones`);
      }
      // La primera dirección siempre es la principal.
      const esPrincipal = existentes.length === 0 || req.body.esPrincipal === true;
      if (esPrincipal) {
        await tx.update(direcciones).set({ esPrincipal: false }).where(eq(direcciones.usuarioId, usuarioId));
      }
      const [d] = await tx
        .insert(direcciones)
        .values({ ...req.body, usuarioId, esPrincipal })
        .returning(columnas);
      return d;
    });
    return reply.status(201).send(creada);
  });

  app.patch(
    '/direcciones/:id',
    { schema: { params, body: esquemaDireccion.partial() } },
    async (req) => {
      const usuarioId = req.usuarioId();
      const { esPrincipal, ...cambios } = req.body;
      return db.transaction(async (tx) => {
        const [actual] = await tx
          .select({ id: direcciones.id, esPrincipal: direcciones.esPrincipal })
          .from(direcciones)
          .where(and(eq(direcciones.id, req.params.id), eq(direcciones.usuarioId, usuarioId)));
        if (!actual) throw noEncontrado('Dirección no encontrada');
        if (esPrincipal === false && actual.esPrincipal) {
          throw solicitudInvalida('Para cambiar la principal, marca otra dirección como principal');
        }
        if (esPrincipal === true && !actual.esPrincipal) {
          await tx.update(direcciones).set({ esPrincipal: false }).where(eq(direcciones.usuarioId, usuarioId));
        }
        const [d] = await tx
          .update(direcciones)
          .set({ ...cambios, ...(esPrincipal ? { esPrincipal: true } : {}) })
          .where(eq(direcciones.id, actual.id))
          .returning(columnas);
        return d;
      });
    },
  );

  // Los pedidos guardan una copia de la dirección, así que borrarla no afecta el historial.
  app.delete('/direcciones/:id', { schema: { params } }, async (req, reply) => {
    const usuarioId = req.usuarioId();
    await db.transaction(async (tx) => {
      const [borrada] = await tx
        .delete(direcciones)
        .where(and(eq(direcciones.id, req.params.id), eq(direcciones.usuarioId, usuarioId)))
        .returning({ esPrincipal: direcciones.esPrincipal });
      if (!borrada) throw noEncontrado('Dirección no encontrada');
      if (borrada.esPrincipal) {
        // Otra dirección pasa a ser la principal.
        const [siguiente] = await tx
          .select({ id: direcciones.id })
          .from(direcciones)
          .where(and(eq(direcciones.usuarioId, usuarioId), ne(direcciones.id, req.params.id)))
          .orderBy(asc(direcciones.createdAt))
          .limit(1);
        if (siguiente) {
          await tx.update(direcciones).set({ esPrincipal: true }).where(eq(direcciones.id, siguiente.id));
        }
      }
    });
    return reply.status(204).send();
  });
};

export default rutas;
