// Construye la aplicación Fastify (separado de server.ts para poder probarla).
import { timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Config } from './config.js';
import { crearConexion, type Db } from './db/cliente.js';
import autenticacion from './lib/autenticacion.js';
import { registrarManejoDeErrores } from './lib/errores.js';
import auth from './modulos/auth.js';
import carrito from './modulos/carrito.js';
import catalogo from './modulos/catalogo.js';
import direcciones from './modulos/direcciones.js';
import favoritos from './modulos/favoritos.js';
import pedidos from './modulos/pedidos.js';
import { rutasPagoCliente, rutasTareas, rutasWebhookBold, vencerPagosPendientes } from './modulos/pagos.js';
import resenas from './modulos/resenas.js';
import tienda from './modulos/tienda.js';

/** Compara la clave interna en tiempo constante. */
function esPeticionInterna(enviada: unknown, esperada?: string): boolean {
  if (!esperada || typeof enviada !== 'string' || enviada.length !== esperada.length) return false;
  return timingSafeEqual(Buffer.from(enviada), Buffer.from(esperada));
}

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    db: Db;
  }
}

export async function construirApp(config: Config) {
  const app = Fastify({
    logger:
      config.NODE_ENV === 'test'
        ? false
        : {
            level: config.NODE_ENV === 'production' ? 'info' : 'debug',
            // Nunca registrar contraseñas, tokens ni cookies en los logs.
            redact: ['req.headers.authorization', 'req.headers.cookie', 'body.password'],
          },
    // Solo se cree en X-Forwarded-For si la petición viene de un proxy de confianza.
    trustProxy:
      config.TRUST_PROXY.trim() === 'true' ? true : config.TRUST_PROXY.split(',').map((ip) => ip.trim()).filter(Boolean),
    bodyLimit: 100 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const { db, pool, precalentar } = crearConexion(config.DATABASE_URL, config.DB_POOL_MAX);
  app.decorate('config', config);
  app.decorate('db', db);
  app.addHook('onClose', async () => pool.end());
  // Conexiones listas antes de recibir tráfico (si falla, la API arranca igual).
  app.addHook('onReady', async () => {
    if (config.NODE_ENV === 'test') return;
    await precalentar().catch((err) => app.log.warn({ err }, 'No se pudieron precalentar las conexiones'));
  });

  registrarManejoDeErrores(app);

  await app.register(helmet, { contentSecurityPolicy: false }); // API JSON: CSP no aplica
  await app.register(cors, {
    origin: config.CORS_ORIGINS.split(',').map((o) => o.trim()),
    credentials: true, // necesario para la cookie del refresh token
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: config.RATE_LIMIT_GLOBAL,
    timeWindow: '1 minute',
    // Las consultas internas del servidor del frontend no cuentan para el límite.
    allowList: (req) => esPeticionInterna(req.headers['x-internal-key'], config.INTERNAL_API_KEY),
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429,
      message: `Demasiadas peticiones. Intenta de nuevo en ${Math.ceil(ctx.ttl / 1000)} segundos.`,
    }),
  });
  await app.register(autenticacion, { secreto: config.JWT_SECRET, minutos: config.ACCESS_TOKEN_MINUTOS });

  await app.register(
    async (api) => {
      await api.register(tienda);
      await api.register(auth, { prefix: '/auth' });
      await api.register(catalogo);
      await api.register(resenas);
      await api.register(carrito);
      await api.register(favoritos);
      await api.register(direcciones);
      await api.register(pedidos);
      await api.register(rutasPagoCliente);
      await api.register(rutasWebhookBold);
      await api.register(rutasTareas);
    },
    { prefix: '/api' },
  );

  // Cada minuto: cancela los pedidos cuyo tiempo para pagar en línea venció
  // y devuelve su stock (en pruebas se llama a mano). En Vercel la función se
  // congela entre peticiones, así que allá lo hace una tarea programada que
  // llama a GET /api/tareas/vencer-pagos.
  if (config.NODE_ENV !== 'test' && !process.env.VERCEL) {
    let enCurso = false;
    const temporizador = setInterval(() => {
      if (enCurso) return;
      enCurso = true;
      vencerPagosPendientes(app)
        .catch((err) => app.log.error({ err }, 'No se pudieron vencer los pagos pendientes'))
        .finally(() => (enCurso = false));
    }, 60_000);
    temporizador.unref();
    app.addHook('onClose', async () => clearInterval(temporizador));
  }

  return app;
}
