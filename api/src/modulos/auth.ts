// Registro, inicio de sesión, renovación y cierre de sesión.
//
// - Access token (JWT, 15 min) en el cuerpo de la respuesta: el frontend lo
//   guarda en memoria y lo envía en "Authorization: Bearer ...".
// - Refresh token aleatorio en cookie httpOnly (no accesible desde JS). En la
//   BD solo se guarda su hash. Se rota en cada renovación; si alguien reutiliza
//   un token ya rotado (posible robo) se cierran todas las sesiones del usuario.
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sesiones, usuarios } from '../db/schema.js';
import { ErrorApi, conflicto, errorPostgres, noAutenticado } from '../lib/errores.js';
import { REGEX_TELEFONO, limpiarTelefono } from '../lib/colombia.js';

const COOKIE_REFRESH = 'pt_refresh';
const COSTO_BCRYPT = 12;
// Hash de relleno: si el usuario no existe igual se ejecuta bcrypt, así la
// respuesta tarda lo mismo y no revela qué correos están registrados.
const HASH_RELLENO = bcrypt.hashSync('relleno-no-es-una-clave', COSTO_BCRYPT);

const esquemaPassword = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(72, 'La contraseña no puede superar 72 caracteres')
  .regex(/[A-Za-zÁÉÍÓÚáéíóúÑñ]/, 'La contraseña debe tener al menos una letra')
  .regex(/\d/, 'La contraseña debe tener al menos un número');

const esquemaRegistro = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.]{3,30}$/, 'El usuario debe tener 3 a 30 caracteres: letras, números, punto o guion bajo'),
  email: z.email('Correo no válido').trim().toLowerCase().max(160),
  password: esquemaPassword,
  nombre: z.string().trim().min(2).max(80),
  apellido: z.string().trim().min(2).max(80),
  telefono: z
    .string()
    .transform(limpiarTelefono)
    .pipe(z.string().regex(REGEX_TELEFONO, 'Teléfono colombiano no válido'))
    .optional(),
});

const esquemaLogin = z.object({
  usuario: z.string().trim().min(3).max(160).describe('Correo o nombre de usuario'),
  password: z.string().min(1).max(200),
});

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

type UsuarioRow = typeof usuarios.$inferSelect;
export const usuarioPublico = (u: UsuarioRow) => ({
  id: u.id,
  username: u.username,
  email: u.email,
  nombre: u.nombre,
  apellido: u.apellido,
  telefono: u.telefono,
  rol: u.rol,
});

const rutas: FastifyPluginAsyncZod = async (app) => {
  const { REFRESH_TOKEN_DIAS, ACCESS_TOKEN_MINUTOS, NODE_ENV, RATE_LIMIT_LOGIN } = app.config;

  /** Crea la sesión (refresh token en cookie) y devuelve el access token. */
  async function iniciarSesion(u: UsuarioRow, req: FastifyRequest, reply: FastifyReply) {
    const refresh = randomBytes(32).toString('base64url');
    const expiraEn = new Date(Date.now() + REFRESH_TOKEN_DIAS * 86_400_000);
    await app.db.insert(sesiones).values({
      usuarioId: u.id,
      tokenHash: hashToken(refresh),
      expiraEn,
      userAgent: req.headers['user-agent']?.slice(0, 300) ?? null,
      ip: req.ip,
    });
    reply.setCookie(COOKIE_REFRESH, refresh, {
      httpOnly: true,
      secure: NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/auth',
      expires: expiraEn,
    });
    const accessToken = app.jwt.sign({ sub: String(u.id), rol: u.rol });
    return {
      accessToken,
      expiraEn: new Date(Date.now() + ACCESS_TOKEN_MINUTOS * 60_000).toISOString(),
      usuario: usuarioPublico(u),
    };
  }

  // ---------------------------------------------------------------- registro
  app.post(
    '/registro',
    {
      schema: { body: esquemaRegistro },
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
    },
    async (req, reply) => {
      const b = req.body;
      const passwordHash = await bcrypt.hash(b.password, COSTO_BCRYPT);
      let nuevo: UsuarioRow | undefined;
      try {
        [nuevo] = await app.db
          .insert(usuarios)
          .values({
            username: b.username,
            email: b.email,
            passwordHash,
            nombre: b.nombre,
            apellido: b.apellido,
            telefono: b.telefono ?? null,
          })
          .returning();
      } catch (err) {
        const pg = errorPostgres(err);
        if (pg?.code === '23505') {
          throw pg.constraint?.includes('email')
            ? conflicto('CORREO_REGISTRADO', 'Ya existe una cuenta con ese correo')
            : conflicto('USUARIO_REGISTRADO', 'Ese nombre de usuario ya está en uso');
        }
        throw err;
      }
      return reply.status(201).send(await iniciarSesion(nuevo!, req, reply));
    },
  );

  // ------------------------------------------------------------------- login
  app.post(
    '/login',
    {
      schema: { body: esquemaLogin },
      config: {
        rateLimit: {
          max: RATE_LIMIT_LOGIN,
          timeWindow: '15 minutes',
          errorResponseBuilder: (_req, ctx) => ({
            statusCode: 429,
            message: `Demasiados intentos de inicio de sesión. Intenta de nuevo en ${Math.ceil(ctx.ttl / 60000)} minutos.`,
          }),
        },
      },
    },
    async (req, reply) => {
      const identificador = req.body.usuario.toLowerCase();
      const [u] = await app.db
        .select()
        .from(usuarios)
        // citext: comparación sin distinguir mayúsculas (el cast evita que se compare como text).
        .where(or(sql`${usuarios.email} = ${identificador}::extensions.citext`, sql`${usuarios.username} = ${identificador}::extensions.citext`))
        .limit(1);

      const valida = await bcrypt.compare(req.body.password, u?.passwordHash ?? HASH_RELLENO);
      if (!u || !valida) {
        throw new ErrorApi(401, 'CREDENCIALES_INVALIDAS', 'Usuario o contraseña incorrectos');
      }
      if (!u.activo) {
        throw new ErrorApi(403, 'CUENTA_INACTIVA', 'Tu cuenta está desactivada. Escríbenos por WhatsApp.');
      }
      await app.db.update(usuarios).set({ ultimoLogin: new Date() }).where(eq(usuarios.id, u.id));
      return iniciarSesion(u, req, reply);
    },
  );

  // ----------------------------------------------------------------- refresh
  app.post('/refresh', async (req, reply) => {
    const token = req.cookies[COOKIE_REFRESH];
    if (!token) throw noAutenticado('No hay una sesión activa');

    const [sesion] = await app.db
      .select()
      .from(sesiones)
      .where(eq(sesiones.tokenHash, hashToken(token)))
      .limit(1);

    if (!sesion) {
      reply.clearCookie(COOKIE_REFRESH, { path: '/api/auth' });
      throw noAutenticado('La sesión no es válida');
    }
    if (sesion.revocadaEn) {
      // Reutilización de un token ya rotado: se cierran todas las sesiones.
      await app.db
        .update(sesiones)
        .set({ revocadaEn: new Date() })
        .where(and(eq(sesiones.usuarioId, sesion.usuarioId), isNull(sesiones.revocadaEn)));
      reply.clearCookie(COOKIE_REFRESH, { path: '/api/auth' });
      throw noAutenticado('La sesión fue cerrada por seguridad. Inicia sesión de nuevo.');
    }
    if (sesion.expiraEn <= new Date()) {
      reply.clearCookie(COOKIE_REFRESH, { path: '/api/auth' });
      throw noAutenticado('La sesión expiró. Inicia sesión de nuevo.');
    }

    // Rotación: se revoca la sesión usada (solo si nadie la rotó antes, para
    // evitar carreras) y se crea una nueva.
    const revocadas = await app.db
      .update(sesiones)
      .set({ revocadaEn: new Date() })
      .where(and(eq(sesiones.id, sesion.id), isNull(sesiones.revocadaEn)))
      .returning({ id: sesiones.id });
    if (revocadas.length === 0) throw noAutenticado('La sesión ya fue renovada');

    const [u] = await app.db.select().from(usuarios).where(eq(usuarios.id, sesion.usuarioId));
    if (!u?.activo) throw noAutenticado('La cuenta no está activa');
    return iniciarSesion(u, req, reply);
  });

  // ------------------------------------------------------------------ logout
  app.post('/logout', async (req, reply) => {
    const token = req.cookies[COOKIE_REFRESH];
    if (token) {
      await app.db
        .update(sesiones)
        .set({ revocadaEn: new Date() })
        .where(and(eq(sesiones.tokenHash, hashToken(token)), isNull(sesiones.revocadaEn)));
    }
    reply.clearCookie(COOKIE_REFRESH, { path: '/api/auth' });
    return reply.status(204).send();
  });

  // ---------------------------------------------------------------------- yo
  app.get('/yo', { onRequest: app.autenticar }, async (req) => {
    const [u] = await app.db.select().from(usuarios).where(eq(usuarios.id, req.usuarioId()));
    if (!u?.activo) throw noAutenticado();
    return usuarioPublico(u);
  });
};

export default rutas;
