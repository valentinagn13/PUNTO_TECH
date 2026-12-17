// Pruebas de integración de la API contra una BD temporal con los datos de prueba.
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construirApp } from '../src/app.js';
import { cargarConfig } from '../src/config.js';
import { prepararBd } from './preparar-bd.js';

const PASSWORD_SEED = 'PuntoTech2026!';
let app: Awaited<ReturnType<typeof construirApp>>;
let bd: Awaited<ReturnType<typeof prepararBd>>;
let pglite: PGlite;

const consultar = async <T>(sql: string) => (await pglite.query<T>(sql)).rows;

async function login(usuario: string, password = PASSWORD_SEED) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { usuario, password } });
  expect(r.statusCode, r.body).toBe(200);
  return { token: r.json().accessToken as string, headers: { authorization: `Bearer ${r.json().accessToken}` } };
}

beforeAll(async () => {
  bd = await prepararBd(54329);
  pglite = bd.pglite;
  const config = cargarConfig({
    NODE_ENV: 'test',
    DATABASE_URL: bd.url,
    DB_POOL_MAX: '1',
    JWT_SECRET: 'secreto-de-pruebas-con-mas-de-32-caracteres',
    RATE_LIMIT_GLOBAL: '100000',
    RATE_LIMIT_LOGIN: '25',
  });
  app = await construirApp(config);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await bd?.cerrar();
});

// ===================================================================== tienda
describe('tienda', () => {
  it('salud y configuración pública', async () => {
    expect((await app.inject('/api/salud')).json().estado).toBe('ok');
    const t = (await app.inject('/api/tienda')).json();
    expect(t.costoEnvio).toBe(15000);
    expect(t.whatsapp).toBe('573113630754');
    expect(t.departamentos).toHaveLength(33);
  });

  it('ruta inexistente → 404 con formato de error', async () => {
    const r = await app.inject('/api/no-existe');
    expect(r.statusCode).toBe(404);
    expect(r.json().error.codigo).toBe('RUTA_NO_ENCONTRADA');
  });
});

// =================================================================== catálogo
describe('catálogo (sin sesión)', () => {
  it('lista productos paginados, sin incluir inactivos', async () => {
    const r = (await app.inject('/api/productos?porPagina=10')).json();
    expect(r.datos).toHaveLength(10);
    expect(r.paginacion).toMatchObject({ pagina: 1, porPagina: 10, total: 58, totalPaginas: 6 });
    const todos = (await app.inject('/api/productos?porPagina=48&pagina=2')).json();
    expect(todos.datos).toHaveLength(10);
  });

  it('filtra por categoría principal incluyendo subcategorías', async () => {
    const r = (await app.inject('/api/productos?categoria=celulares&porPagina=48')).json();
    expect(r.paginacion.total).toBe(10);
    expect(r.datos.every((p: { categoriaSlug: string }) => p.categoriaSlug.startsWith('celulares'))).toBe(true);
  });

  it('busca sin tildes y tolera errores de tipeo', async () => {
    const audio = (await app.inject('/api/productos?q=audifonos%20sony')).json();
    expect(audio.datos[0].nombre).toContain('Sony WH-1000XM5');
    const tipeo = (await app.inject('/api/productos?q=samsumg%20galaxi')).json();
    expect(tipeo.datos.length).toBeGreaterThan(0);
    expect(tipeo.datos[0].marca).toBe('Samsung');
  });

  it('ordena por precio y deja los agotados al final', async () => {
    const r = (await app.inject('/api/productos?orden=precio_asc&porPagina=48&disponible=true')).json();
    const precios = r.datos.map((p: { precio: number }) => p.precio);
    expect(precios).toEqual([...precios].sort((a, b) => a - b));
    const conAgotados = (await app.inject('/api/productos?orden=precio_desc&porPagina=48&pagina=2')).json();
    expect(conAgotados.datos.at(-1).estadoStock).toBe('agotado');
  });

  it('filtra por marca, rango de precio y ofertas', async () => {
    const r = (await app.inject('/api/productos?marca=jbl,sony&precioMax=700000&porPagina=48')).json();
    expect(r.datos.length).toBeGreaterThan(0);
    for (const p of r.datos) {
      expect(['jbl', 'sony']).toContain(p.marcaSlug);
      expect(p.precio).toBeLessThanOrEqual(700000);
    }
    const ofertas = (await app.inject('/api/ofertas?porPagina=48')).json();
    expect(ofertas.paginacion.total).toBe(14);
    expect(ofertas.datos.every((p: { enOferta: boolean }) => p.enOferta)).toBe(true);
  });

  it('valida los parámetros de consulta', async () => {
    const r = await app.inject('/api/productos?porPagina=500&orden=inventado');
    expect(r.statusCode).toBe(400);
    expect(r.json().error.codigo).toBe('VALIDACION');
  });

  it('detalle de producto con imágenes, especificaciones y reseñas', async () => {
    const r = await app.inject('/api/productos/parlante-jbl-go-4');
    expect(r.statusCode).toBe(200);
    const p = r.json();
    expect(p.imagenes.length).toBeGreaterThanOrEqual(2);
    expect(p.enOferta).toBe(true);
    expect(p.precio).toBeLessThan(p.precioOriginal);
    expect(p.oferta.delDia).toBe(true);
    expect(p.especificaciones.Resistencia).toBe('IP67');
    expect(p.seo.titulo).toContain('Punto Tech');
    expect(p.puedeResenar).toBeNull(); // visitante
  });

  it('producto inactivo o inexistente → 404', async () => {
    expect((await app.inject('/api/productos/xiaomi-redmi-note-13-128gb')).statusCode).toBe(404);
    expect((await app.inject('/api/productos/no-existe')).statusCode).toBe(404);
  });

  it('inicio, categorías y ofertas del día', async () => {
    const inicio = (await app.inject('/api/inicio')).json();
    expect(inicio.categoriasDestacadas.length).toBe(7);
    expect(inicio.ofertasDelDia.productos.length).toBe(4);
    expect(inicio.ofertasDelDia.terminaEn).not.toBeNull();
    expect(inicio.masVendidos.length).toBe(10);
    expect(inicio.recienLlegados.length).toBe(10);

    const cats = (await app.inject('/api/categorias')).json();
    expect(cats).toHaveLength(9);
    const celulares = cats.find((c: { slug: string }) => c.slug === 'celulares');
    expect(celulares.subcategorias).toHaveLength(3);
    expect(celulares.totalProductos).toBe(10);

    const cat = (await app.inject('/api/categorias/audio')).json();
    expect(cat.filtros.marcas.map((m: { slug: string }) => m.slug)).toEqual(
      expect.arrayContaining(['jbl', 'sony', 'apple']),
    );
  });

  it('reseñas públicas con nombre abreviado', async () => {
    const r = (await app.inject('/api/productos/parlante-jbl-go-4/resenas')).json();
    expect(r.datos.length).toBeGreaterThan(0);
    expect(r.datos[0].autor).toMatch(/^\S.* [A-ZÁÉÍÓÚ]\.$/);
  });
});

// ============================================================ autenticación
describe('autenticación', () => {
  const nuevo = {
    username: 'cliente_prueba',
    email: 'Cliente.Prueba@Example.com',
    password: 'ClaveSegura123',
    nombre: 'Andrea',
    apellido: 'Prueba',
    telefono: '300 123 4567',
  };

  it('registra un usuario y devuelve token + cookie httpOnly', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/registro', payload: nuevo });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().accessToken).toBeTruthy();
    expect(r.json().usuario.email).toBe('cliente.prueba@example.com');
    expect(r.json().usuario).not.toHaveProperty('passwordHash');
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toContain('pt_refresh=');
    expect(cookie).toContain('HttpOnly');
    const [fila] = await consultar<{ password_hash: string }>(
      "SELECT password_hash FROM tienda.usuarios WHERE username = 'cliente_prueba'",
    );
    expect(fila!.password_hash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('rechaza correo duplicado (sin importar mayúsculas) y contraseñas débiles', async () => {
    const dup = await app.inject({
      method: 'POST',
      url: '/api/auth/registro',
      payload: { ...nuevo, username: 'otro_usuario', email: 'cliente.prueba@EXAMPLE.com' },
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.codigo).toBe('CORREO_REGISTRADO');

    const debil = await app.inject({
      method: 'POST',
      url: '/api/auth/registro',
      payload: { ...nuevo, username: 'otro2', email: 'otro2@example.com', password: 'solotexto' },
    });
    expect(debil.statusCode).toBe(400);
    expect(debil.json().error.detalles[0].campo).toBe('body.password');
  });

  it('inicia sesión con correo o usuario y rechaza credenciales malas', async () => {
    await login('VALEGOMEZ@example.com');
    await login('valegomez');
    const mal = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { usuario: 'valegomez', password: 'incorrecta1' },
    });
    expect(mal.statusCode).toBe(401);
    expect(mal.json().error.mensaje).toBe('Usuario o contraseña incorrectos');
  });

  it('rota el refresh token y detecta su reutilización', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { usuario: 'santirodriguez', password: PASSWORD_SEED },
    });
    const cookie1 = r.cookies.find((c) => c.name === 'pt_refresh')!.value;

    const r2 = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { pt_refresh: cookie1 } });
    expect(r2.statusCode).toBe(200);
    const cookie2 = r2.cookies.find((c) => c.name === 'pt_refresh')!.value;
    expect(cookie2).not.toBe(cookie1);

    // Reusar el token viejo → se cierran todas las sesiones (incluida la nueva).
    const reuso = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { pt_refresh: cookie1 } });
    expect(reuso.statusCode).toBe(401);
    const nueva = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { pt_refresh: cookie2 } });
    expect(nueva.statusCode).toBe(401);
  });

  it('logout revoca la sesión', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { usuario: 'camimartinez', password: PASSWORD_SEED },
    });
    const cookie = r.cookies.find((c) => c.name === 'pt_refresh')!.value;
    expect((await app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { pt_refresh: cookie } })).statusCode).toBe(204);
    expect((await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { pt_refresh: cookie } })).statusCode).toBe(401);
  });

  it('/auth/yo exige token válido', async () => {
    expect((await app.inject('/api/auth/yo')).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/auth/yo', headers: { authorization: 'Bearer basura' } })).statusCode).toBe(401);
    const { headers } = await login('valegomez');
    expect((await app.inject({ url: '/api/auth/yo', headers })).json().username).toBe('valegomez');
  });
});

// ======================================================== carrito y pedidos
describe('carrito y pedidos', () => {
  let headers: Record<string, string>;
  let direccionId: number;
  const idDe = async (slug: string) =>
    (await consultar<{ id: number }>(`SELECT id FROM tienda.productos WHERE slug = '${slug}'`))[0]!.id;
  const stockDe = async (slug: string) =>
    (await consultar<{ stock: number }>(`SELECT stock FROM tienda.productos WHERE slug = '${slug}'`))[0]!.stock;

  beforeAll(async () => {
    ({ headers } = await login('cliente_prueba', 'ClaveSegura123'));
  });

  it('crear pedido, carrito y favoritos requieren sesión', async () => {
    for (const [method, url] of [
      ['POST', '/api/pedidos'],
      ['GET', '/api/carrito'],
      ['GET', '/api/favoritos'],
      ['GET', '/api/direcciones'],
    ] as const) {
      expect((await app.inject({ method, url, payload: method === 'POST' ? {} : undefined })).statusCode).toBe(401);
    }
  });

  it('cotiza un carrito de visitante con precios de la BD y envío de $15.000', async () => {
    const jbl = await idDe('parlante-jbl-go-4');
    const xbox = await idDe('xbox-series-s-512gb'); // agotado
    const r = (
      await app.inject({
        method: 'POST',
        url: '/api/carrito/cotizar',
        payload: { items: [{ productoId: jbl, cantidad: 2 }, { productoId: xbox, cantidad: 1 }] },
      })
    ).json();
    const linea = r.items.find((i: { productoId: number }) => i.productoId === jbl);
    expect(linea.subtotal).toBe(linea.precioUnitario * 2);
    expect(r.costoEnvio).toBe(15000);
    expect(r.total).toBe(r.subtotal + 15000);
    expect(r.items.find((i: { productoId: number }) => i.productoId === xbox).problema).toBe('Producto agotado');
    expect(r.puedeComprar).toBe(false);
  });

  it('valida la dirección (departamento y teléfono colombianos)', async () => {
    const mala = await app.inject({
      method: 'POST',
      url: '/api/direcciones',
      headers,
      payload: { destinatario: 'Andrea Prueba', departamento: 'Texas', ciudad: 'X', direccion: 'Calle 1', telefono: '123' },
    });
    expect(mala.statusCode).toBe(400);

    const r = await app.inject({
      method: 'POST',
      url: '/api/direcciones',
      headers,
      payload: {
        destinatario: 'Andrea Prueba',
        departamento: 'Antioquia',
        ciudad: 'Medellín',
        direccion: 'Calle 10 # 43-20 Apto 501',
        barrio: 'El Poblado',
        telefono: '+57 300 123 4567',
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().esPrincipal).toBe(true); // la primera siempre es principal
    direccionId = r.json().id;
  });

  it('no permite agregar más unidades que el stock', async () => {
    const motoG05 = await idDe('motorola-moto-g05-128gb');
    const r = await app.inject({ method: 'PUT', url: `/api/carrito/items/${motoG05}`, headers, payload: { cantidad: 50 } });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.detalles.disponibles).toBe(3);
  });

  it('fusiona el carrito de visitante, crea el pedido y descuenta stock', async () => {
    const jbl = await idDe('parlante-jbl-go-4');
    const cable = await idDe('cable-ugreen-usb-c-100w-2m');
    const stockJbl = await stockDe('parlante-jbl-go-4');

    await app.inject({ method: 'PUT', url: `/api/carrito/items/${jbl}`, headers, payload: { cantidad: 1 } });
    const fusion = (
      await app.inject({
        method: 'POST',
        url: '/api/carrito/fusionar',
        headers,
        payload: { items: [{ productoId: jbl, cantidad: 2 }, { productoId: cable, cantidad: 1 }] },
      })
    ).json();
    expect(fusion.items).toHaveLength(2);
    expect(fusion.items.find((i: { productoId: number }) => i.productoId === jbl).cantidad).toBe(2);

    const cupon = await app.inject({ method: 'POST', url: '/api/carrito/cupon', headers, payload: { codigo: 'bienvenida10' } });
    expect(cupon.statusCode, cupon.body).toBe(200);
    expect(cupon.json().descuento).toBeGreaterThan(0);

    const r = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: { direccionId, cupon: 'BIENVENIDA10', notas: 'Llamar antes' },
    });
    expect(r.statusCode, r.body).toBe(201);
    const p = r.json();
    expect(p.codigo).toMatch(/^PT-\d{6}$/);
    expect(p.estado).toBe('pendiente');
    expect(p.costoEnvio).toBe(15000);
    expect(p.descuento).toBe(cupon.json().descuento);
    expect(p.total).toBe(p.subtotal - p.descuento + 15000);
    expect(p.envio.ciudad).toBe('Medellín');
    expect(p.historial).toHaveLength(1);
    expect(p.pago).toMatchObject({ metodo: 'contra_entrega', estado: 'pendiente', monto: p.total });

    expect(await stockDe('parlante-jbl-go-4')).toBe(stockJbl - 2);
    expect((await app.inject({ url: '/api/carrito', headers })).json().items).toHaveLength(0);

    // Carrito vacío → no se puede pedir otra vez (protege contra doble clic).
    const otra = await app.inject({ method: 'POST', url: '/api/pedidos', headers, payload: { direccionId } });
    expect(otra.statusCode).toBe(400);

    // Mis pedidos
    const lista = (await app.inject({ url: '/api/pedidos', headers })).json();
    expect(lista.datos[0]).toMatchObject({ codigo: p.codigo, estado: 'pendiente', estadoEtiqueta: 'Pendiente de confirmación' });
    expect(lista.datos[0].productos).toHaveLength(2);

    // Cancelar restituye el stock
    const cancelado = await app.inject({ method: 'POST', url: `/api/pedidos/${p.codigo}/cancelar`, headers, payload: {} });
    expect(cancelado.statusCode, cancelado.body).toBe(200);
    expect(cancelado.json().estado).toBe('cancelado');
    expect(cancelado.json().historial).toHaveLength(2);
    expect(await stockDe('parlante-jbl-go-4')).toBe(stockJbl);
  });

  it('no deja ver pedidos de otros usuarios', async () => {
    const [ajeno] = await consultar<{ codigo: string }>(
      "SELECT codigo FROM tienda.pedidos p JOIN tienda.usuarios u ON u.id = p.usuario_id WHERE u.username = 'valegomez' LIMIT 1",
    );
    expect((await app.inject({ url: `/api/pedidos/${ajeno!.codigo}`, headers })).statusCode).toBe(404);
  });

  it('un pedido confirmado ya no lo puede cancelar el cliente', async () => {
    const { headers: h } = await login('sebasramirez');
    const lista = (await app.inject({ url: '/api/pedidos?estado=confirmado', headers: h })).json();
    const r = await app.inject({ method: 'POST', url: `/api/pedidos/${lista.datos[0].codigo}/cancelar`, headers: h, payload: {} });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.codigo).toBe('NO_CANCELABLE');
  });

  it('favoritos', async () => {
    const id = await idDe('nintendo-switch-2');
    expect((await app.inject({ method: 'PUT', url: `/api/favoritos/${id}`, headers })).statusCode).toBe(204);
    expect((await app.inject({ method: 'PUT', url: `/api/favoritos/${id}`, headers })).statusCode).toBe(204); // idempotente
    expect((await app.inject({ url: '/api/favoritos', headers })).json()).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: `/api/favoritos/${id}`, headers })).statusCode).toBe(204);
  });
});

// =================================================================== reseñas
describe('reseñas', () => {
  it('solo quien recibió el producto puede reseñar, y una sola vez', async () => {
    const [caso] = await consultar<{ username: string; slug: string }>(`
      SELECT u.username, p.slug
      FROM tienda.pedidos pe
      JOIN tienda.pedido_items i ON i.pedido_id = pe.id
      JOIN tienda.usuarios u ON u.id = pe.usuario_id
      JOIN tienda.productos p ON p.id = i.producto_id AND p.activo
      WHERE pe.estado = 'recibido'
        AND NOT EXISTS (SELECT 1 FROM tienda.resenas r WHERE r.usuario_id = pe.usuario_id AND r.producto_id = i.producto_id)
      LIMIT 1`);
    const resena = { calificacion: 5, titulo: 'Excelente', comentario: 'Llegó rápido y funciona perfecto.' };

    // Usuario que no lo compró → 403
    const { headers: ajeno } = await login('cliente_prueba', 'ClaveSegura123');
    const r403 = await app.inject({ method: 'POST', url: `/api/productos/${caso!.slug}/resenas`, headers: ajeno, payload: resena });
    expect(r403.statusCode).toBe(403);
    expect(r403.json().error.codigo).toBe('SIN_COMPRA_RECIBIDA');

    // Comprador → el detalle indica que puede reseñar, y la reseña se crea
    const { headers } = await login(caso!.username);
    expect((await app.inject({ url: `/api/productos/${caso!.slug}`, headers })).json().puedeResenar).toBe(true);
    const r201 = await app.inject({ method: 'POST', url: `/api/productos/${caso!.slug}/resenas`, headers, payload: resena });
    expect(r201.statusCode, r201.body).toBe(201);

    // Segunda reseña → 409
    const r409 = await app.inject({ method: 'POST', url: `/api/productos/${caso!.slug}/resenas`, headers, payload: resena });
    expect(r409.statusCode).toBe(409);
    expect(r409.json().error.codigo).toBe('YA_RESENADO');
    expect((await app.inject({ url: `/api/productos/${caso!.slug}`, headers })).json().puedeResenar).toBe(false);

    // Calificación fuera de rango → 400
    const r400 = await app.inject({
      method: 'PATCH',
      url: `/api/productos/${caso!.slug}/resenas/mia`,
      headers,
      payload: { calificacion: 7 },
    });
    expect(r400.statusCode).toBe(400);
  });
});

// ============================================================== rate limit
describe('límite de intentos de login', () => {
  it('bloquea tras demasiados intentos (429)', async () => {
    let ultimo = 0;
    for (let i = 0; i < 30 && ultimo !== 429; i++) {
      ultimo = (
        await app.inject({ method: 'POST', url: '/api/auth/login', payload: { usuario: 'nadie', password: 'x' } })
      ).statusCode;
    }
    expect(ultimo).toBe(429);
  });
});
