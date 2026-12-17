// Variables de entorno validadas al arrancar: si falta algo, la API no inicia
// y dice exactamente qué corregir.
import { z } from 'zod';

const esquema = z.object({
  // En Vercel es producción aunque no se defina (cookies seguras, logs en nivel info).
  NODE_ENV: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['development', 'production', 'test']).default(process.env.VERCEL ? 'production' : 'development'),
  ),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'Falta DATABASE_URL (cadena de conexión de PostgreSQL)'),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  ACCESS_TOKEN_MINUTOS: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_DIAS: z.coerce.number().int().positive().default(30),
  // Orígenes permitidos para CORS, separados por coma.
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  WHATSAPP_NUMERO: z.string().regex(/^\d{10,15}$/).default('573113630754'),
  // Límites de peticiones (se pueden subir en pruebas).
  RATE_LIMIT_GLOBAL: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_LOGIN: z.coerce.number().int().positive().default(10),
  // IPs de proxies de confianza (el servidor del frontend). Solo de ellas se
  // acepta X-Forwarded-For para conocer la IP real del cliente. En Vercel usa
  // "true": su proxy reescribe X-Forwarded-For con la IP real del visitante.
  TRUST_PROXY: z.string().default('127.0.0.1,::1,::ffff:127.0.0.1'),
  // Clave de la tarea programada que vence los pagos sin completar
  // (GET /api/tareas/vencer-pagos con "Authorization: Bearer <CRON_SECRET>").
  CRON_SECRET: opcional(z.string().min(16, 'CRON_SECRET debe tener al menos 16 caracteres')),
  // Clave compartida con el servidor del frontend: sus consultas internas
  // (render del catálogo) no cuentan para el límite de peticiones.
  INTERNAL_API_KEY: z.string().min(32).optional(),
  // Dirección pública de la tienda: a ella vuelve el cliente después de pagar.
  WEB_URL: z.url().default('http://localhost:3000'),
  // Bold (Botón de pagos). Sin las dos llaves, el pago en línea queda
  // desactivado y la tienda solo ofrece contra entrega.
  BOLD_LLAVE_IDENTIDAD: opcional(z.string().min(10)),
  BOLD_LLAVE_SECRETA: opcional(z.string().min(10)),
  // Minutos que se reserva el stock de un pedido mientras se paga.
  BOLD_MINUTOS_RESERVA: z.coerce.number().int().min(5).max(1440).default(30),
});

/** Variable opcional: una línea vacía en el .env ("CLAVE=") cuenta como no definida. */
function opcional<T extends z.ZodType>(tipo: T) {
  return z.preprocess((v) => (v === '' ? undefined : v), tipo.optional());
}

/** ¿Están las llaves de Bold? (Si no, el pago en línea no se ofrece.) */
export const boldActivo = (c: Config) => Boolean(c.BOLD_LLAVE_IDENTIDAD && c.BOLD_LLAVE_SECRETA);

export type Config = z.infer<typeof esquema>;

export function cargarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquema.safeParse(env);
  if (!resultado.success) {
    const errores = resultado.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuración inválida en .env:\n${errores}`);
  }
  return resultado.data;
}
