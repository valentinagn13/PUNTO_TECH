// Definición en TypeScript de las tablas y vistas del esquema "tienda".
// La fuente de verdad es database/sql/*.sql: aquí solo se describe lo que la
// API consulta. Los nombres en camelCase se traducen a snake_case
// automáticamente (opción casing: 'snake_case' en cliente.ts).
import {
  bigint,
  boolean,
  customType,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

export const tienda = pgSchema('tienda');

const id = () => bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
const ref = () => bigint({ mode: 'number' });
const cop = () => numeric({ precision: 12, scale: 0, mode: 'number' });
const fecha = () => timestamp({ withTimezone: true, mode: 'date' });
const fechas = {
  createdAt: fecha().notNull().defaultNow(),
  updatedAt: fecha().notNull().defaultNow(),
};
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const rolUsuario = tienda.enum('rol_usuario', ['cliente', 'admin']);
export const estadoPedido = tienda.enum('estado_pedido', [
  'esperando_pago', // pago en línea pendiente (05_pagos_en_linea.sql)
  'pendiente',
  'confirmado',
  'en_camino',
  'recibido',
  'cancelado',
]);
export const ESTADOS_PEDIDO = estadoPedido.enumValues;
export type EstadoPedido = (typeof ESTADOS_PEDIDO)[number];

// ----------------------------------------------------------------- usuarios
export const usuarios = tienda.table('usuarios', {
  id: id(),
  username: text().notNull(),
  email: text().notNull(),
  passwordHash: text().notNull(),
  nombre: varchar({ length: 80 }).notNull(),
  apellido: varchar({ length: 80 }).notNull(),
  telefono: varchar({ length: 20 }),
  rol: rolUsuario().notNull().default('cliente'),
  activo: boolean().notNull().default(true),
  ultimoLogin: fecha(),
  ...fechas,
});

export const sesiones = tienda.table('sesiones', {
  id: id(),
  usuarioId: ref().notNull(),
  tokenHash: varchar({ length: 64 }).notNull(),
  expiraEn: fecha().notNull(),
  revocadaEn: fecha(),
  userAgent: varchar({ length: 300 }),
  ip: text(),
  ...fechas,
});

export const direcciones = tienda.table('direcciones', {
  id: id(),
  usuarioId: ref().notNull(),
  alias: varchar({ length: 40 }).notNull(),
  destinatario: varchar({ length: 120 }).notNull(),
  departamento: varchar({ length: 60 }).notNull(),
  ciudad: varchar({ length: 80 }).notNull(),
  direccion: varchar({ length: 200 }).notNull(),
  barrio: varchar({ length: 80 }),
  telefono: varchar({ length: 20 }).notNull(),
  indicaciones: varchar({ length: 300 }),
  esPrincipal: boolean().notNull().default(false),
  ...fechas,
});

// ----------------------------------------------------------------- catálogo
export const categorias = tienda.table('categorias', {
  id: id(),
  padreId: ref(),
  nombre: varchar({ length: 80 }).notNull(),
  slug: varchar({ length: 90 }).notNull(),
  descripcion: text(),
  icono: varchar({ length: 50 }),
  imagenUrl: text(),
  orden: smallint().notNull(),
  destacada: boolean().notNull(),
  activa: boolean().notNull(),
  metaTitulo: varchar({ length: 70 }),
  metaDescripcion: varchar({ length: 160 }),
  ...fechas,
});

export const marcas = tienda.table('marcas', {
  id: id(),
  nombre: varchar({ length: 60 }).notNull(),
  slug: varchar({ length: 70 }).notNull(),
  logoUrl: text(),
  activa: boolean().notNull(),
  ...fechas,
});

export const productos = tienda.table('productos', {
  id: id(),
  sku: varchar({ length: 40 }).notNull(),
  nombre: varchar({ length: 160 }).notNull(),
  slug: varchar({ length: 180 }).notNull(),
  stock: integer().notNull(),
  activo: boolean().notNull(),
  ...fechas,
});

export const productoImagenes = tienda.table('producto_imagenes', {
  id: id(),
  productoId: ref().notNull(),
  url: text().notNull(),
  textoAlt: varchar({ length: 200 }),
  credito: varchar({ length: 300 }),
  orden: smallint().notNull(),
  esPrincipal: boolean().notNull(),
  ...fechas,
});

// ------------------------------------------------------- carrito / favoritos
export const carritoItems = tienda.table(
  'carrito_items',
  {
    usuarioId: ref().notNull(),
    productoId: ref().notNull(),
    cantidad: integer().notNull(),
    ...fechas,
  },
  (t) => [primaryKey({ columns: [t.usuarioId, t.productoId] })],
);

export const favoritos = tienda.table(
  'favoritos',
  {
    usuarioId: ref().notNull(),
    productoId: ref().notNull(),
    ...fechas,
  },
  (t) => [primaryKey({ columns: [t.usuarioId, t.productoId] })],
);

// ------------------------------------------------------------------ pedidos
export const pedidos = tienda.table('pedidos', {
  id: id(),
  codigo: varchar({ length: 20 }).notNull(),
  usuarioId: ref().notNull(),
  estado: estadoPedido().notNull(),
  metodoPago: text().notNull(),
  direccionId: ref(),
  envioDestinatario: varchar({ length: 120 }).notNull(),
  envioDepartamento: varchar({ length: 60 }).notNull(),
  envioCiudad: varchar({ length: 80 }).notNull(),
  envioDireccion: varchar({ length: 200 }).notNull(),
  envioBarrio: varchar({ length: 80 }),
  envioTelefono: varchar({ length: 20 }).notNull(),
  envioIndicaciones: varchar({ length: 300 }),
  subtotal: cop().notNull(),
  descuento: cop().notNull(),
  costoEnvio: cop().notNull(),
  total: cop().notNull(),
  cuponId: ref(),
  notas: varchar({ length: 500 }),
  ...fechas,
});

export const pedidoItems = tienda.table('pedido_items', {
  id: id(),
  pedidoId: ref().notNull(),
  productoId: ref().notNull(),
  nombreProducto: varchar({ length: 160 }).notNull(),
  sku: varchar({ length: 40 }).notNull(),
  cantidad: integer().notNull(),
  precioOriginal: cop().notNull(),
  precioUnitario: cop().notNull(),
  subtotal: cop().notNull(),
  ...fechas,
});

export const pedidoEstadosHistorial = tienda.table('pedido_estados_historial', {
  id: id(),
  pedidoId: ref().notNull(),
  estadoAnterior: estadoPedido(),
  estadoNuevo: estadoPedido().notNull(),
  nota: varchar({ length: 300 }),
  cambiadoPor: ref(),
  ...fechas,
});

export const pagos = tienda.table('pagos', {
  id: id(),
  pedidoId: ref().notNull(),
  metodo: text().notNull(),
  estado: text().notNull(),
  monto: cop().notNull(),
  proveedor: varchar({ length: 40 }),
  referenciaExterna: varchar({ length: 120 }), // id de la transacción en Bold
  referenciaPasarela: varchar({ length: 60 }), // order-id del intento enviado a Bold
  expiraEn: fecha(), // fin de la reserva de stock mientras se paga
  ultimoEstadoPasarela: varchar({ length: 30 }),
  requiereRevision: varchar({ length: 200 }),
  respuestaProveedor: jsonb(),
  pagadoEn: fecha(),
  ...fechas,
});

export const cupones = tienda.table('cupones', {
  id: id(),
  codigo: text().notNull(),
  ...fechas,
});

// ------------------------------------------------------------------ reseñas
export const resenas = tienda.table('resenas', {
  id: id(),
  usuarioId: ref().notNull(),
  productoId: ref().notNull(),
  calificacion: smallint().notNull(),
  titulo: varchar({ length: 100 }),
  comentario: text().notNull(),
  ...fechas,
});

// ------------------------------------------------------------------- vistas
export const vCatalogo = tienda
  .view('v_catalogo', {
    id: ref().notNull(),
    sku: varchar().notNull(),
    nombre: varchar().notNull(),
    slug: varchar().notNull(),
    descripcionCorta: varchar().notNull(),
    descripcion: text().notNull(),
    especificaciones: jsonb().$type<Record<string, string>>().notNull(),
    garantiaMeses: smallint().notNull(),
    destacado: boolean().notNull(),
    metaTitulo: varchar(),
    metaDescripcion: varchar(),
    createdAt: fecha().notNull(),
    updatedAt: fecha().notNull(),
    unidadesVendidas: integer().notNull(),
    busqueda: tsvector(),
    nombreNormalizado: text(),
    marcaId: ref().notNull(),
    marca: varchar().notNull(),
    marcaSlug: varchar().notNull(),
    categoriaId: ref().notNull(),
    categoria: varchar().notNull(),
    categoriaSlug: varchar().notNull(),
    categoriaPadreId: ref(),
    imagenPrincipal: text(),
    precioOriginal: cop().notNull(),
    precioFinal: cop().notNull(),
    enOferta: boolean().notNull(),
    porcentajeDescuento: integer().notNull(),
    ofertaId: ref(),
    ofertaEtiqueta: varchar(),
    ofertaFin: fecha(),
    ofertaDelDia: boolean().notNull(),
    stock: integer().notNull(),
    estadoStock: text().$type<'disponible' | 'poco_stock' | 'agotado'>().notNull(),
    calificacionPromedio: numeric({ mode: 'number' }).notNull(),
    totalResenas: integer().notNull(),
  })
  .existing();

export const vProductoCalificaciones = tienda
  .view('v_producto_calificaciones', {
    productoId: ref().notNull(),
    totalResenas: integer().notNull(),
    promedio: numeric({ mode: 'number' }).notNull(),
    estrellas5: integer('estrellas_5').notNull(),
    estrellas4: integer('estrellas_4').notNull(),
    estrellas3: integer('estrellas_3').notNull(),
    estrellas2: integer('estrellas_2').notNull(),
    estrellas1: integer('estrellas_1').notNull(),
  })
  .existing();

export const vPedidosResumen = tienda
  .view('v_pedidos_resumen', {
    id: ref().notNull(),
    codigo: varchar().notNull(),
    usuarioId: ref().notNull(),
    estado: estadoPedido().notNull(),
    metodoPago: text().notNull(),
    subtotal: cop().notNull(),
    descuento: cop().notNull(),
    costoEnvio: cop().notNull(),
    total: cop().notNull(),
    envioCiudad: varchar().notNull(),
    createdAt: fecha().notNull(),
    updatedAt: fecha().notNull(),
    totalUnidades: integer().notNull(),
    ultimoCambioEstado: fecha(),
  })
  .existing();
