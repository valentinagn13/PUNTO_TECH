// Levanta un PostgreSQL temporal en memoria (PGlite) con el esquema y los
// datos de prueba reales (database/sql). Las pruebas NUNCA tocan Supabase.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

import pg from 'pg';

// Bug de @electric-sql/pglite-socket 0.3: tras un error de SQL (p. ej. clave
// duplicada) la SIGUIENTE consulta en esa conexión recibe ECONNRESET. Un
// PostgreSQL real no hace esto. Solo en pruebas, después de un error de SQL se
// lanza una consulta descartable que "absorbe" el corte (el pool usa max: 1).
const queryOriginal = pg.Pool.prototype.query as (...args: unknown[]) => Promise<unknown>;
(pg.Pool.prototype as unknown as { query: unknown }).query = async function (this: pg.Pool, ...args: unknown[]) {
  try {
    return await queryOriginal.apply(this, args);
  } catch (err) {
    if ((err as { code?: string }).code !== 'ECONNRESET') await queryOriginal.call(this, 'SELECT 1').catch(() => {});
    throw err;
  }
};

const SQL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database/sql');

export async function prepararBd(puerto: number) {
  const pglite = await PGlite.create({ extensions: { pgcrypto, citext, pg_trgm, unaccent, btree_gist } });
  for (const archivo of ['01_schema.sql', '02_logica.sql', '03_seed.sql', '03b_imagenes.sql', '05_pagos_en_linea.sql', '06_pedido_whatsapp.sql']) {
    await pglite.exec(`BEGIN;\n${readFileSync(path.join(SQL_DIR, archivo), 'utf8')}\nCOMMIT;`);
  }
  const servidor = new PGLiteSocketServer({ db: pglite, port: puerto, host: '127.0.0.1' });
  await servidor.start();
  return {
    url: `postgres://postgres:postgres@127.0.0.1:${puerto}/postgres`,
    pglite,
    async cerrar() {
      await servidor.stop();
      await pglite.close();
    },
  };
}
