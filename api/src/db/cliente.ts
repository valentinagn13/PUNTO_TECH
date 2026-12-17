import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

// bigint y numeric llegan como texto desde PostgreSQL. Los convertimos a
// number: los ids y los valores en COP caben de sobra en un número de JS.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

export function crearConexion(databaseUrl: string, max: number) {
  const esLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl);
  const pool = new pg.Pool({
    connectionString: databaseUrl.replace(/[?&]sslmode=[^&]*/, ''),
    // Supabase exige TLS. En producción se recomienda configurar su certificado CA.
    ssl: esLocal ? false : { rejectUnauthorized: false },
    max,
    // Abrir una conexión con Supabase (TLS + autenticación) tarda ~1 s, mucho
    // más que una consulta (~150 ms). Se mantienen abiertas 10 min sin uso para
    // no pagar ese costo en cada navegación; keepAlive evita que la red las corte.
    idleTimeoutMillis: 10 * 60_000,
    keepAlive: true,
    connectionTimeoutMillis: 10_000,
  });
  // Sin este manejador, si Supabase corta una conexión inactiva (mantenimiento,
  // reinicio del pooler) Node lanzaría una excepción y la API se caería.
  pool.on('error', (err) => {
    console.error('[db] Conexión inactiva cerrada por el servidor:', err.message);
  });
  // Nota: las consultas SQL escritas a mano califican el esquema (tienda.*,
  // extensions.unaccent…) para no depender del search_path de la conexión.
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool, precalentar: () => precalentar(pool, Math.min(8, max)) };
}

/**
 * Abre varias conexiones al arrancar, en paralelo, para que las primeras
 * peticiones (que lanzan varias consultas a la vez) no esperen a conectarse.
 */
async function precalentar(pool: pg.Pool, cuantas: number) {
  const clientes = await Promise.all(Array.from({ length: cuantas }, () => pool.connect()));
  await Promise.all(clientes.map((c) => c.query('SELECT 1')));
  clientes.forEach((c) => c.release());
}

export type Db = ReturnType<typeof crearConexion>['db'];
