// Catálogo público (no requiere sesión): inicio, categorías, marcas,
// productos con filtros/búsqueda/orden/paginación, detalle y ofertas.
import { and, asc, desc, eq, gt, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../db/cliente.js';
import { categorias, marcas, productoImagenes, resenas, vCatalogo, vProductoCalificaciones } from '../db/schema.js';
import { noEncontrado } from '../lib/errores.js';
import { esquemaPaginacion, paginar } from '../lib/paginacion.js';

// --------------------------------------------------------------- tarjetas
/** Campos de un producto en listados (tarjeta de producto). */
export const columnasTarjeta = {
  id: vCatalogo.id,
  slug: vCatalogo.slug,
  nombre: vCatalogo.nombre,
  marca: vCatalogo.marca,
  marcaSlug: vCatalogo.marcaSlug,
  categoria: vCatalogo.categoria,
  categoriaSlug: vCatalogo.categoriaSlug,
  imagen: vCatalogo.imagenPrincipal,
  precioOriginal: vCatalogo.precioOriginal,
  precio: vCatalogo.precioFinal,
  enOferta: vCatalogo.enOferta,
  porcentajeDescuento: vCatalogo.porcentajeDescuento,
  ofertaEtiqueta: vCatalogo.ofertaEtiqueta,
  ofertaFin: vCatalogo.ofertaFin,
  ofertaDelDia: vCatalogo.ofertaDelDia,
  stock: vCatalogo.stock,
  estadoStock: vCatalogo.estadoStock,
  calificacion: vCatalogo.calificacionPromedio,
  totalResenas: vCatalogo.totalResenas,
};

const ORDENES = [
  'relevancia',
  'popularidad',
  'novedad',
  'precio_asc',
  'precio_desc',
  'calificacion',
  'descuento',
] as const;

const listaSlugs = z
  .string()
  .max(500)
  .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean));

const esquemaFiltros = esquemaPaginacion().extend({
  q: z.string().trim().max(100).optional(),
  categoria: z.string().max(90).optional().describe('slug; incluye sus subcategorías'),
  marca: listaSlugs.optional().describe('uno o varios slugs separados por coma'),
  precioMin: z.coerce.number().int().min(0).optional(),
  precioMax: z.coerce.number().int().min(0).optional(),
  enOferta: z.stringbool().optional(),
  disponible: z.stringbool().optional().describe('solo con stock'),
  orden: z.enum(ORDENES).optional(),
});
type Filtros = z.infer<typeof esquemaFiltros>;

/** Ids de una categoría y sus subcategorías (activas). */
function idsCategoria(slug: string): SQL {
  return sql`(
    SELECT c.id FROM tienda.categorias c
    LEFT JOIN tienda.categorias p ON p.id = c.padre_id
    WHERE c.activa AND (c.slug = ${slug} OR p.slug = ${slug})
  )`;
}

export async function listarProductos(db: Db, f: Filtros) {
  const condiciones: SQL[] = [];
  const termino = f.q && f.q.length >= 2 ? f.q : undefined;

  let rango: SQL | undefined;
  if (termino) {
    // 1) Texto completo en español sin tildes (nombre, marca, descripciones), o
    // 2) cada palabra se parece a alguna palabra del nombre (tolera errores de
    //    tipeo: "samsumg galaxi" → Samsung Galaxy) o aparece dentro de él.
    // Las funciones de extensiones se califican con su esquema ("extensions").
    const consulta = sql`websearch_to_tsquery('spanish', extensions.unaccent(${termino}))`;
    const palabras = termino.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const porPalabra = palabras.map((w) => {
      const n = sql`lower(extensions.unaccent(${w}))`;
      return sql`(${n} OPERATOR(extensions.<%) ${vCatalogo.nombreNormalizado}
                  OR strpos(${vCatalogo.nombreNormalizado}, ${n}) > 0)`;
    });
    condiciones.push(sql`(${vCatalogo.busqueda} @@ ${consulta} OR (${sql.join(porPalabra, sql` AND `)}))`);
    const normalizado = sql`lower(extensions.unaccent(${termino}))`;
    rango = sql`(ts_rank(${vCatalogo.busqueda}, ${consulta})
                 + extensions.word_similarity(${normalizado}, ${vCatalogo.nombreNormalizado}))`;
  }
  if (f.categoria) condiciones.push(sql`${vCatalogo.categoriaId} IN ${idsCategoria(f.categoria)}`);
  if (f.marca?.length) condiciones.push(inArray(vCatalogo.marcaSlug, f.marca));
  if (f.precioMin !== undefined) condiciones.push(gte(vCatalogo.precioFinal, f.precioMin));
  if (f.precioMax !== undefined) condiciones.push(lte(vCatalogo.precioFinal, f.precioMax));
  if (f.enOferta) condiciones.push(eq(vCatalogo.enOferta, true));
  if (f.disponible) condiciones.push(gt(vCatalogo.stock, 0));

  const orden = f.orden ?? (rango ? 'relevancia' : 'popularidad');
  // Los agotados van al final en cualquier orden.
  const ordenarPor: SQL[] = [sql`(${vCatalogo.stock} = 0)`];
  switch (orden) {
    case 'relevancia':
      if (rango) ordenarPor.push(sql`${rango} DESC`);
      ordenarPor.push(desc(vCatalogo.unidadesVendidas));
      break;
    case 'popularidad':
      ordenarPor.push(desc(vCatalogo.unidadesVendidas), desc(vCatalogo.calificacionPromedio));
      break;
    case 'novedad':
      ordenarPor.push(desc(vCatalogo.createdAt));
      break;
    case 'precio_asc':
      ordenarPor.push(asc(vCatalogo.precioFinal));
      break;
    case 'precio_desc':
      ordenarPor.push(desc(vCatalogo.precioFinal));
      break;
    case 'calificacion':
      ordenarPor.push(desc(vCatalogo.calificacionPromedio), desc(vCatalogo.totalResenas));
      break;
    case 'descuento':
      ordenarPor.push(desc(vCatalogo.porcentajeDescuento));
      break;
  }
  ordenarPor.push(asc(vCatalogo.id));

  const filas = await db
    .select({ ...columnasTarjeta, total: sql<number>`count(*) OVER ()`.mapWith(Number) })
    .from(vCatalogo)
    .where(condiciones.length ? and(...condiciones) : undefined)
    .orderBy(...ordenarPor)
    .limit(f.porPagina)
    .offset((f.pagina - 1) * f.porPagina);

  const total = filas[0]?.total ?? 0;
  return {
    ...paginar(
      filas.map(({ total: _t, ...p }) => p),
      f.pagina,
      f.porPagina,
      total,
    ),
    orden,
  };
}

// ------------------------------------------------------------------- rutas
const rutas: FastifyPluginAsyncZod = async (app) => {
  const db = app.db;

  // ---------------------------------------------------------------- inicio
  // Todo lo que necesita la página de inicio en una sola petición.
  app.get('/inicio', async () => {
    const [destacadas, delDia, masVendidos, recientes, ofertas] = await Promise.all([
      db
        .select({
          id: categorias.id,
          nombre: categorias.nombre,
          slug: categorias.slug,
          icono: categorias.icono,
          imagenUrl: categorias.imagenUrl,
        })
        .from(categorias)
        .where(and(eq(categorias.destacada, true), eq(categorias.activa, true), sql`${categorias.padreId} IS NULL`))
        .orderBy(asc(categorias.orden)),
      db
        .select(columnasTarjeta)
        .from(vCatalogo)
        .where(eq(vCatalogo.ofertaDelDia, true))
        .orderBy(sql`(${vCatalogo.stock} = 0)`, desc(vCatalogo.porcentajeDescuento))
        .limit(8),
      db.select(columnasTarjeta).from(vCatalogo).where(gt(vCatalogo.stock, 0))
        .orderBy(desc(vCatalogo.unidadesVendidas), asc(vCatalogo.id)).limit(10),
      db.select(columnasTarjeta).from(vCatalogo).where(gt(vCatalogo.stock, 0))
        .orderBy(desc(vCatalogo.createdAt)).limit(10),
      db
        .select(columnasTarjeta)
        .from(vCatalogo)
        .where(and(eq(vCatalogo.enOferta, true), eq(vCatalogo.ofertaDelDia, false), gt(vCatalogo.stock, 0)))
        .orderBy(desc(vCatalogo.porcentajeDescuento))
        .limit(10),
    ]);
    const finDelDia = delDia
      .map((p) => p.ofertaFin)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    return {
      categoriasDestacadas: destacadas,
      ofertasDelDia: { terminaEn: finDelDia ?? null, productos: delDia },
      masVendidos,
      recienLlegados: recientes,
      ofertas,
    };
  });

  // ------------------------------------------------------------ categorías
  app.get('/categorias', async () => {
    const [lista, conteos] = await Promise.all([
      db
        .select({
          id: categorias.id,
          padreId: categorias.padreId,
          nombre: categorias.nombre,
          slug: categorias.slug,
          descripcion: categorias.descripcion,
          icono: categorias.icono,
          imagenUrl: categorias.imagenUrl,
          destacada: categorias.destacada,
        })
        .from(categorias)
        .where(eq(categorias.activa, true))
        .orderBy(asc(categorias.orden), asc(categorias.nombre)),
      db
        .select({ categoriaId: vCatalogo.categoriaId, total: sql<number>`count(*)::int` })
        .from(vCatalogo)
        .groupBy(vCatalogo.categoriaId),
    ]);
    const conteo = new Map(conteos.map((c) => [c.categoriaId, c.total]));
    const principales = lista.filter((c) => c.padreId === null);
    return principales.map(({ padreId: _p, ...c }) => {
      const subcategorias = lista
        .filter((s) => s.padreId === c.id)
        .map(({ padreId: _x, descripcion: _d, imagenUrl: _i, destacada: _de, ...s }) => ({
          ...s,
          totalProductos: conteo.get(s.id) ?? 0,
        }));
      const totalProductos =
        (conteo.get(c.id) ?? 0) + subcategorias.reduce((suma, s) => suma + s.totalProductos, 0);
      return { ...c, totalProductos, subcategorias };
    });
  });

  // Detalle de categoría con datos para armar filtros (marcas y rango de precios).
  app.get(
    '/categorias/:slug',
    { schema: { params: z.object({ slug: z.string().max(90) }) } },
    async (req) => {
      const [cat] = await db
        .select()
        .from(categorias)
        .where(and(eq(categorias.slug, req.params.slug), eq(categorias.activa, true)));
      if (!cat) throw noEncontrado('Categoría no encontrada');

      const [padre, subcategorias, marcasDisponibles, [rango]] = await Promise.all([
        cat.padreId
          ? db
              .select({ nombre: categorias.nombre, slug: categorias.slug })
              .from(categorias)
              .where(eq(categorias.id, cat.padreId))
              .then((r) => r[0] ?? null)
          : null,
        db
          .select({ nombre: categorias.nombre, slug: categorias.slug, icono: categorias.icono })
          .from(categorias)
          .where(and(eq(categorias.padreId, cat.id), eq(categorias.activa, true)))
          .orderBy(asc(categorias.orden)),
        db
          .select({ nombre: vCatalogo.marca, slug: vCatalogo.marcaSlug, total: sql<number>`count(*)::int` })
          .from(vCatalogo)
          .where(sql`${vCatalogo.categoriaId} IN ${idsCategoria(cat.slug)}`)
          .groupBy(vCatalogo.marca, vCatalogo.marcaSlug)
          .orderBy(asc(vCatalogo.marca)),
        db
          .select({
            min: sql<number | null>`min(${vCatalogo.precioFinal})`,
            max: sql<number | null>`max(${vCatalogo.precioFinal})`,
          })
          .from(vCatalogo)
          .where(sql`${vCatalogo.categoriaId} IN ${idsCategoria(cat.slug)}`),
      ]);

      return {
        id: cat.id,
        nombre: cat.nombre,
        slug: cat.slug,
        descripcion: cat.descripcion,
        icono: cat.icono,
        imagenUrl: cat.imagenUrl,
        metaTitulo: cat.metaTitulo ?? `${cat.nombre} | Punto Tech`,
        metaDescripcion: cat.metaDescripcion ?? cat.descripcion,
        padre,
        subcategorias,
        filtros: {
          marcas: marcasDisponibles,
          precio: { min: rango?.min ?? 0, max: rango?.max ?? 0 },
        },
      };
    },
  );

  // ---------------------------------------------------------------- marcas
  app.get('/marcas', async () =>
    db
      .select({ nombre: vCatalogo.marca, slug: vCatalogo.marcaSlug, totalProductos: sql<number>`count(*)::int` })
      .from(vCatalogo)
      .groupBy(vCatalogo.marca, vCatalogo.marcaSlug)
      .orderBy(asc(vCatalogo.marca)),
  );

  // ------------------------------------------------------------- productos
  app.get('/productos', { schema: { querystring: esquemaFiltros } }, async (req) =>
    listarProductos(db, req.query),
  );

  app.get(
    '/productos/:slug',
    {
      schema: { params: z.object({ slug: z.string().max(180) }) },
      onRequest: app.autenticacionOpcional,
    },
    async (req) => {
      const [p] = await db.select().from(vCatalogo).where(eq(vCatalogo.slug, req.params.slug));
      if (!p) throw noEncontrado('Producto no encontrado');

      const usuarioId = req.user?.id;
      const [imagenes, [calificaciones], relacionados, permiso] = await Promise.all([
        db
          .select({ url: productoImagenes.url, alt: productoImagenes.textoAlt, credito: productoImagenes.credito })
          .from(productoImagenes)
          .where(eq(productoImagenes.productoId, p.id))
          .orderBy(desc(productoImagenes.esPrincipal), asc(productoImagenes.orden)),
        db.select().from(vProductoCalificaciones).where(eq(vProductoCalificaciones.productoId, p.id)),
        db
          .select(columnasTarjeta)
          .from(vCatalogo)
          .where(and(eq(vCatalogo.categoriaId, p.categoriaId), sql`${vCatalogo.id} <> ${p.id}`, gt(vCatalogo.stock, 0)))
          .orderBy(desc(vCatalogo.unidadesVendidas))
          .limit(8),
        usuarioId
          ? db
              .execute<{ puede: boolean; ya_reseno: boolean }>(
                sql`SELECT tienda.puede_resenar(${usuarioId}, ${p.id}) AS puede,
                           EXISTS (SELECT 1 FROM ${resenas}
                                   WHERE ${resenas.usuarioId} = ${usuarioId} AND ${resenas.productoId} = ${p.id}) AS ya_reseno`,
              )
              .then((r) => ({ puede: r.rows[0]!.puede, yaReseno: r.rows[0]!.ya_reseno }))
          : undefined,
      ]);

      return {
        id: p.id,
        sku: p.sku,
        slug: p.slug,
        nombre: p.nombre,
        descripcionCorta: p.descripcionCorta,
        descripcion: p.descripcion,
        especificaciones: p.especificaciones,
        garantiaMeses: p.garantiaMeses,
        marca: { nombre: p.marca, slug: p.marcaSlug },
        categoria: { nombre: p.categoria, slug: p.categoriaSlug },
        imagenes,
        precioOriginal: p.precioOriginal,
        precio: p.precioFinal,
        enOferta: p.enOferta,
        porcentajeDescuento: p.porcentajeDescuento,
        oferta: p.enOferta
          ? { etiqueta: p.ofertaEtiqueta, terminaEn: p.ofertaFin, delDia: p.ofertaDelDia }
          : null,
        stock: p.stock,
        estadoStock: p.estadoStock,
        calificacion: {
          promedio: calificaciones?.promedio ?? 0,
          total: calificaciones?.totalResenas ?? 0,
          distribucion: {
            5: calificaciones?.estrellas5 ?? 0,
            4: calificaciones?.estrellas4 ?? 0,
            3: calificaciones?.estrellas3 ?? 0,
            2: calificaciones?.estrellas2 ?? 0,
            1: calificaciones?.estrellas1 ?? 0,
          },
        },
        // null = visitante sin sesión (el frontend muestra "inicia sesión para reseñar").
        puedeResenar: permiso ? permiso.puede && !permiso.yaReseno : null,
        yaReseno: permiso ? permiso.yaReseno : null,
        seo: { titulo: p.metaTitulo, descripcion: p.metaDescripcion, imagen: imagenes[0]?.url ?? null },
        relacionados,
      };
    },
  );

  // --------------------------------------------------------------- ofertas
  app.get(
    '/ofertas',
    { schema: { querystring: esquemaFiltros.omit({ enOferta: true }) } },
    async (req) => listarProductos(db, { ...req.query, enOferta: true, orden: req.query.orden ?? 'descuento' }),
  );

  app.get('/ofertas/del-dia', async () => {
    const productos = await db
      .select(columnasTarjeta)
      .from(vCatalogo)
      .where(eq(vCatalogo.ofertaDelDia, true))
      .orderBy(sql`(${vCatalogo.stock} = 0)`, desc(vCatalogo.porcentajeDescuento));
    const terminaEn = productos
      .map((p) => p.ofertaFin)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    return { terminaEn: terminaEn ?? null, productos };
  });

  // Para el sitemap del frontend (SEO).
  app.get('/sitemap', async () => {
    const [prods, cats, mars] = await Promise.all([
      db.select({ slug: vCatalogo.slug, actualizado: vCatalogo.updatedAt }).from(vCatalogo),
      db.select({ slug: categorias.slug }).from(categorias).where(eq(categorias.activa, true)),
      db.select({ slug: marcas.slug }).from(marcas).where(eq(marcas.activa, true)),
    ]);
    return {
      productos: prods,
      categorias: cats.map((c) => c.slug),
      marcas: mars.map((m) => m.slug),
    };
  });
};

export default rutas;
