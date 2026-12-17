// Autenticación con JWT de vida corta (header Authorization: Bearer <token>).
// La renovación usa un refresh token en cookie httpOnly (ver modulos/auth.ts).
import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { noAutenticado } from './errores.js';

export type Rol = 'cliente' | 'admin';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; rol: Rol };
    user: { id: number; rol: Rol };
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    /** preHandler: exige sesión válida. */
    autenticar: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** preHandler: si hay token válido llena req.user; si no, sigue como visitante. */
    autenticacionOpcional: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    /** id del usuario autenticado (lanza 401 si no hay sesión). */
    usuarioId(): number;
  }
}

export default fp(async (app, opciones: { secreto: string; minutos: number }) => {
  await app.register(jwt, {
    secret: opciones.secreto,
    sign: { expiresIn: `${opciones.minutos}m` },
    formatUser: (p) => ({ id: Number(p.sub), rol: p.rol }),
  });

  app.decorate('autenticar', async (req: FastifyRequest) => {
    if (!req.headers.authorization) throw noAutenticado('Debes iniciar sesión');
    try {
      await req.jwtVerify();
    } catch {
      throw noAutenticado('Tu sesión no es válida o expiró. Inicia sesión de nuevo.');
    }
  });

  app.decorate('autenticacionOpcional', async (req: FastifyRequest) => {
    if (!req.headers.authorization) return;
    try {
      await req.jwtVerify();
    } catch {
      // Token inválido o vencido: se trata como visitante.
    }
  });

  app.decorateRequest('usuarioId', function (this: FastifyRequest) {
    const id = (this.user as { id?: number } | undefined)?.id;
    if (!id) throw noAutenticado();
    return id;
  });
});
