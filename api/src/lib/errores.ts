// Manejo de errores centralizado. Todas las respuestas de error tienen la forma:
//   { "error": { "codigo": "STOCK_INSUFICIENTE", "mensaje": "...", "detalles": [...] } }
import type { FastifyError, FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

export class ErrorApi extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    mensaje: string,
    public readonly detalles?: unknown,
  ) {
    super(mensaje);
  }
}

export const noEncontrado = (mensaje = 'Recurso no encontrado') =>
  new ErrorApi(404, 'NO_ENCONTRADO', mensaje);
export const solicitudInvalida = (mensaje: string, detalles?: unknown) =>
  new ErrorApi(400, 'SOLICITUD_INVALIDA', mensaje, detalles);
export const conflicto = (codigo: string, mensaje: string, detalles?: unknown) =>
  new ErrorApi(409, codigo, mensaje, detalles);
export const noAutenticado = (mensaje = 'Debes iniciar sesión') =>
  new ErrorApi(401, 'NO_AUTENTICADO', mensaje);

// Códigos propios que lanzan las funciones y triggers de la BD (02_logica.sql).
const ERRORES_BD: Record<string, { status: number; codigo: string }> = {
  PT400: { status: 400, codigo: 'SOLICITUD_INVALIDA' },
  PT403: { status: 403, codigo: 'NO_PERMITIDO' },
  PT404: { status: 404, codigo: 'NO_ENCONTRADO' },
  PT409: { status: 409, codigo: 'CONFLICTO' },
};

interface ErrorPg {
  code?: string;
  message: string;
  constraint?: string;
}

/** Drizzle envuelve los errores de PostgreSQL; extraemos el original. */
export function errorPostgres(err: unknown): ErrorPg | undefined {
  const candidato = (err as { cause?: unknown })?.cause ?? err;
  const code = (candidato as ErrorPg | undefined)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? (candidato as ErrorPg) : undefined;
}

export function registrarManejoDeErrores(app: FastifyInstance) {
  app.setNotFoundHandler((req, reply) => {
    reply.status(404).send({
      error: { codigo: 'RUTA_NO_ENCONTRADA', mensaje: `No existe ${req.method} ${req.url}` },
    });
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const responder = (status: number, codigo: string, mensaje: string, detalles?: unknown) =>
      reply.status(status).send({ error: { codigo, mensaje, ...(detalles ? { detalles } : {}) } });

    if (err instanceof ErrorApi) {
      return responder(err.status, err.codigo, err.message, err.detalles);
    }

    if (hasZodFastifySchemaValidationErrors(err)) {
      const detalles = err.validation.map((v) => ({
        campo: [err.validationContext, ...v.instancePath.split('/').filter(Boolean)].join('.'),
        mensaje: v.message,
      }));
      return responder(400, 'VALIDACION', 'Los datos enviados no son válidos', detalles);
    }

    const pg = errorPostgres(err);
    if (pg?.code) {
      const propio = ERRORES_BD[pg.code];
      if (propio) {
        const codigo = /stock insuficiente/i.test(pg.message) ? 'STOCK_INSUFICIENTE' : propio.codigo;
        return responder(propio.status, codigo, pg.message);
      }
      if (pg.code === '23505') return responder(409, 'DUPLICADO', 'El registro ya existe');
      if (pg.code === '23514' || pg.code === '22P02' || pg.code === '23502') {
        return responder(400, 'SOLICITUD_INVALIDA', 'Los datos no cumplen las reglas de la tienda');
      }
      if (pg.code === '23503') return responder(400, 'REFERENCIA_INVALIDA', 'Uno de los datos referenciados no existe');
    }

    if (err.statusCode === 429) {
      return responder(429, 'DEMASIADAS_PETICIONES', err.message);
    }
    if (err.statusCode && err.statusCode < 500) {
      return responder(err.statusCode, err.code ?? 'SOLICITUD_INVALIDA', err.message);
    }

    req.log.error({ err }, 'Error no controlado');
    // En pruebas el logger está apagado: DEBUG_ERRORES=1 npm test muestra el error completo.
    if (process.env.DEBUG_ERRORES) console.error(err);
    return responder(500, 'ERROR_INTERNO', 'Ocurrió un error inesperado. Intenta de nuevo en unos minutos.');
  });
}
