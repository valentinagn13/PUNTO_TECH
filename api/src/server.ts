import { construirApp } from './app.js';
import { cargarConfig } from './config.js';

let config;
try {
  config = cargarConfig();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const app = await construirApp(config);

// Apagado ordenado: termina las peticiones en curso y cierra la conexión a la BD.
for (const senal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(senal, async () => {
    app.log.info(`Recibido ${senal}, cerrando...`);
    await app.close();
    process.exit(0);
  });
}

try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
