// Datos generales de la tienda y chequeo de salud.
import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { boldActivo } from '../config.js';
import { DEPARTAMENTOS } from '../lib/colombia.js';
import { costoEnvio } from './carrito.js';

const rutas: FastifyPluginAsyncZod = async (app) => {
  // Para monitoreo: confirma que la API y la base de datos responden.
  app.get('/salud', { config: { rateLimit: false } }, async (_req, reply) => {
    try {
      await app.db.execute(sql`SELECT 1`);
      return { estado: 'ok', baseDeDatos: 'ok', fecha: new Date().toISOString() };
    } catch (err) {
      app.log.error({ err }, 'La base de datos no responde');
      return reply.status(503).send({ estado: 'degradado', baseDeDatos: 'sin conexión' });
    }
  });

  // Configuración pública que necesita el frontend.
  app.get('/tienda', async () => ({
    nombre: 'Punto Tech',
    moneda: 'COP',
    costoEnvio: await costoEnvio(app.db),
    whatsapp: app.config.WHATSAPP_NUMERO,
    metodosPago: [
      // Solo si están las llaves de Bold en el .env.
      ...(boldActivo(app.config) ? [{ id: 'bold', nombre: 'Paga en línea' }] : []),
      { id: 'contra_entrega', nombre: 'Pago contra entrega' },
      // Queda registrado y se termina de acordar (pago y envío) en el chat.
      { id: 'whatsapp', nombre: 'Pedido por WhatsApp' },
    ],
    minutosParaPagar: app.config.BOLD_MINUTOS_RESERVA,
    departamentos: DEPARTAMENTOS,
  }));
};

export default rutas;
