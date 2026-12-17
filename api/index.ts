// Punto de entrada en Vercel (en tu PC se usa src/server.ts).
//
// Vercel toma como entrada el primer archivo de esta lista que importe
// "fastify": app, index, server, src/app, src/index, src/server. Por eso este
// archivo está en la raíz de api/ e importa el tipo de Fastify. Exporta una
// función (req, res): la API se construye una sola vez por instancia y cada
// petición se le entrega a Fastify, sin llamar a listen().
import type { FastifyInstance } from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { construirApp } from './src/app.js';
import { cargarConfig } from './src/config.js';

let lista: Promise<FastifyInstance> | undefined;

function obtenerApp() {
  lista ??= (async () => {
    const app = await construirApp(cargarConfig());
    await app.ready();
    return app as unknown as FastifyInstance;
  })().catch((err) => {
    lista = undefined; // reintentar en la próxima petición
    throw err;
  });
  return lista;
}

export default async function manejador(req: IncomingMessage, res: ServerResponse) {
  let app: FastifyInstance;
  try {
    app = await obtenerApp();
  } catch (err) {
    // Variables de entorno faltantes o inválidas: el detalle queda en los logs de Vercel.
    console.error('[api] No se pudo iniciar la API:', (err as Error).message);
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: { codigo: 'API_NO_INICIADA', mensaje: 'La API no pudo iniciar. Revisa los logs.' } }));
    return;
  }
  app.server.emit('request', req, res);
}
