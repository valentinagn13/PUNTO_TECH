// =============================================================================
// Punto Tech · Aplica los scripts SQL a la base de datos de DATABASE_URL.
//
//   npm run db:setup   → reinicia el esquema "tienda" + esquema + lógica + datos + pruebas
//   npm run db:test    → solo ejecuta las pruebas de reglas de negocio (no deja cambios)
//   npm run db:migrar  → aplica los scripts incrementales a una BD existente (no borra datos)
//
// Cada archivo se ejecuta en su propia transacción: si algo falla, ese
// archivo no deja nada a medias.
// =============================================================================
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

const SQL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'sql');

const PASOS = {
  setup: [
    '00_reset.sql',
    '01_schema.sql',
    '02_logica.sql',
    '03_seed.sql',
    '03b_imagenes.sql',
    '05_pagos_en_linea.sql',
    '06_pedido_whatsapp.sql',
    '04_pruebas.sql',
  ],
  test: ['04_pruebas.sql'],
  // Cambios incrementales: se pueden aplicar sobre una BD con datos reales.
  migrar: ['05_pagos_en_linea.sql', '06_pedido_whatsapp.sql'],
};

const modo = process.argv[2] ?? 'setup';
const archivos = PASOS[modo];
if (!archivos) {
  console.error(`Modo desconocido "${modo}". Usa: ${Object.keys(PASOS).join(' | ')}`);
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Falta DATABASE_URL. Copia .env.example a .env en la raíz del proyecto y complétala.');
  process.exit(1);
}

// Conexiones remotas (Supabase) usan TLS. En desarrollo no verificamos la
// cadena del certificado; en producción conviene configurar el CA de Supabase.
const esLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const client = new pg.Client({
  connectionString: url.replace(/[?&]sslmode=[^&]*/, ''),
  ssl: esLocal ? false : { rejectUnauthorized: false },
});
client.on('notice', (n) => console.log(`   ${n.message}`));

try {
  await client.connect();
  const { rows } = await client.query('select current_database() db, version() v');
  console.log(`Conectado a "${rows[0].db}" · ${rows[0].v.split(',')[0]}\n`);

  for (const archivo of archivos) {
    const sql = await readFile(path.join(SQL_DIR, archivo), 'utf8');
    const inicio = Date.now();
    // 04_pruebas.sql maneja su propia transacción (termina en ROLLBACK).
    const yaTieneTransaccion = /^\s*BEGIN;/m.test(sql);
    try {
      if (!yaTieneTransaccion) await client.query('BEGIN');
      await client.query(sql);
      if (!yaTieneTransaccion) await client.query('COMMIT');
      console.log(`✔ ${archivo} (${Date.now() - inicio} ms)`);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error(`✘ ${archivo}: ${err.message}`);
      if (err.where) console.error(`  ${err.where}`);
      process.exitCode = 1;
      break;
    }
  }
} catch (err) {
  console.error(`No se pudo conectar: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
