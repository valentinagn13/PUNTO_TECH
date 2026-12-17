-- =============================================================================
-- Punto Tech · 03_seed.sql  — DATOS DE PRUEBA (solo desarrollo)
--
-- Contraseña de TODOS los usuarios de prueba:  PuntoTech2026!
-- Admin: admin@example.com
--
-- Los pedidos se crean con crear_pedido() y se avanzan con
-- cambiar_estado_pedido(), así que los datos pasan por las mismas reglas
-- (stock, historial, pagos) que usará la tienda real.
-- =============================================================================
SET search_path = tienda, extensions, public;

-- -----------------------------------------------------------------------------
-- Marcas
-- -----------------------------------------------------------------------------
INSERT INTO marcas (nombre, slug) VALUES
 ('Samsung','samsung'), ('Apple','apple'), ('Xiaomi','xiaomi'), ('Motorola','motorola'),
 ('Honor','honor'), ('Anker','anker'), ('Ugreen','ugreen'), ('Spigen','spigen'),
 ('Sony','sony'), ('JBL','jbl'), ('Lenovo','lenovo'), ('HP','hp'), ('Asus','asus'),
 ('LG','lg'), ('Logitech','logitech'), ('Kingston','kingston'), ('SanDisk','sandisk'),
 ('Nintendo','nintendo'), ('Microsoft','microsoft'), ('Redragon','redragon'),
 ('HyperX','hyperx'), ('Amazon','amazon'), ('Ezviz','ezviz'), ('TP-Link','tp-link'),
 ('Amazfit','amazfit');

-- -----------------------------------------------------------------------------
-- Categorías (9 principales) y subcategorías
-- -----------------------------------------------------------------------------
INSERT INTO categorias (nombre, slug, descripcion, icono, orden, destacada, imagen_url) VALUES
 ('Celulares',          'celulares',          'Smartphones de todas las gamas, libres y con garantía en Colombia.', 'smartphone', 1, true,  'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Celulares'),
 ('Accesorios',         'accesorios',         'Cargadores, cables, power banks, fundas y protectores.',             'cable',      2, true,  'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Accesorios'),
 ('Audio',              'audio',              'Audífonos, earbuds y parlantes Bluetooth.',                          'headphones', 3, true,  'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Audio'),
 ('Computación',        'computacion',        'Portátiles, monitores, periféricos y almacenamiento.',               'laptop',     4, true,  'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Computacion'),
 ('Gaming',             'gaming',             'Consolas, controles y accesorios gamer.',                            'gamepad-2',  5, true,  'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Gaming'),
 ('Hogar inteligente',  'hogar-inteligente',  'Asistentes de voz, iluminación, cámaras y redes Wi-Fi.',             'house-wifi', 6, true,  'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Hogar+inteligente'),
 ('Relojes y wearables','wearables',          'Smartwatches y bandas deportivas.',                                  'watch',      7, true,  'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Wearables'),
 ('Tablets',            'tablets',            'Tablets para estudiar, trabajar y entretenerse.',                    'tablet',     8, false, 'https://placehold.co/600x400/0f172a/38bdf8/webp?text=Tablets'),
 ('TV y video',         'tv-video',           'Smart TV y dispositivos de streaming.',                              'tv',         9, false, 'https://placehold.co/600x400/0f172a/38bdf8/webp?text=TV+y+video');

INSERT INTO categorias (padre_id, nombre, slug, icono, orden)
SELECT p.id, v.nombre, v.slug, v.icono, v.orden
FROM (VALUES
  ('celulares',         'Gama alta',             'celulares-gama-alta',     'smartphone',     1),
  ('celulares',         'Gama media',            'celulares-gama-media',    'smartphone',     2),
  ('celulares',         'Gama de entrada',       'celulares-gama-entrada',  'smartphone',     3),
  ('accesorios',        'Cargadores y cables',   'cargadores-cables',       'plug-zap',       1),
  ('accesorios',        'Power banks',           'power-banks',             'battery-charging', 2),
  ('accesorios',        'Fundas y protectores',  'fundas-protectores',      'shield',         3),
  ('audio',             'Audífonos',             'audifonos',               'headphones',     1),
  ('audio',             'Parlantes',             'parlantes',               'speaker',        2),
  ('computacion',       'Portátiles',            'portatiles',              'laptop',         1),
  ('computacion',       'Monitores',             'monitores',               'monitor',        2),
  ('computacion',       'Periféricos',           'perifericos',             'mouse',          3),
  ('computacion',       'Almacenamiento',        'almacenamiento',          'hard-drive',     4),
  ('gaming',            'Consolas',              'consolas',                'gamepad',        1),
  ('gaming',            'Controles',             'controles',               'gamepad-2',      2),
  ('gaming',            'Accesorios gamer',      'accesorios-gamer',        'keyboard',       3),
  ('hogar-inteligente', 'Asistentes de voz',     'asistentes-voz',          'mic',            1),
  ('hogar-inteligente', 'Iluminación',           'iluminacion',             'lightbulb',      2),
  ('hogar-inteligente', 'Cámaras de seguridad',  'camaras-seguridad',       'cctv',           3),
  ('hogar-inteligente', 'Redes Wi-Fi',           'redes-wifi',              'router',         4),
  ('wearables',         'Smartwatches',          'smartwatches',            'watch',          1),
  ('wearables',         'Bandas deportivas',     'bandas-deportivas',       'activity',       2),
  ('tv-video',          'Smart TV',              'smart-tv',                'tv',             1),
  ('tv-video',          'Streaming',             'streaming',               'cast',           2)
) AS v(padre, nombre, slug, icono, orden)
JOIN categorias p ON p.slug = v.padre;

-- -----------------------------------------------------------------------------
-- Productos (60). Columnas: sku, nombre, slug, categoría, marca, precio COP,
-- stock, días desde que se publicó, destacado, garantía (meses),
-- descripción corta, descripción, especificaciones.
-- Casos de prueba: 4 agotados (stock 0), ~12 con poco stock (≤5), 1 inactivo.
-- -----------------------------------------------------------------------------
INSERT INTO productos (sku, nombre, slug, categoria_id, marca_id, precio, stock, created_at,
                       destacado, garantia_meses, descripcion_corta, descripcion, especificaciones)
SELECT v.sku, v.nombre, v.slug, c.id, m.id, v.precio, v.stock,
       now() - make_interval(days => v.dias), v.destacado, v.garantia,
       v.corta, v.descr, v.specs::jsonb
FROM (VALUES
-- ===== Celulares · gama alta
('SAM-S25U-256', 'Samsung Galaxy S25 Ultra 256 GB', 'samsung-galaxy-s25-ultra-256gb', 'celulares-gama-alta', 'samsung', 5499900, 8, 120, true, 12,
 'El tope de gama de Samsung con S Pen integrado, cámara de 200 MP y Galaxy AI.',
 'Pantalla Dynamic AMOLED 2X de 6,9" a 120 Hz, procesador Snapdragon 8 Elite for Galaxy y marco de titanio. Cámara principal de 200 MP con zoom óptico 5x, S Pen incluido y 7 años de actualizaciones de sistema.',
 '{"Pantalla":"6,9\" Dynamic AMOLED 2X, 120 Hz","Procesador":"Snapdragon 8 Elite for Galaxy","RAM":"12 GB","Almacenamiento":"256 GB","Cámara principal":"200 MP + 50 MP + 50 MP + 10 MP","Cámara frontal":"12 MP","Batería":"5000 mAh, carga 45 W","Red":"5G","Sistema":"Android 15 · One UI 7"}'),
('APL-IP16P-128', 'iPhone 16 Pro 128 GB', 'iphone-16-pro-128gb', 'celulares-gama-alta', 'apple', 5299900, 6, 150, true, 12,
 'Chip A18 Pro, diseño en titanio y Control de Cámara para fotos y video profesionales.',
 'Pantalla Super Retina XDR de 6,3" con ProMotion y Always-On. Sistema de cámaras Pro de 48 MP con teleobjetivo 5x, grabación 4K a 120 cps y botón de Acción. Conector USB-C con velocidades USB 3.',
 '{"Pantalla":"6,3\" Super Retina XDR, ProMotion 120 Hz","Procesador":"A18 Pro","Almacenamiento":"128 GB","Cámara principal":"48 MP + 48 MP ultra gran angular + 12 MP tele 5x","Batería":"Hasta 27 h de video","Conector":"USB-C (USB 3)","Resistencia":"IP68","Red":"5G"}'),
('XIA-15-512', 'Xiaomi 15 512 GB', 'xiaomi-15-512gb', 'celulares-gama-alta', 'xiaomi', 3799900, 4, 40, false, 12,
 'Compacto y potente: Snapdragon 8 Elite y cámaras co-desarrolladas con Leica.',
 'Pantalla AMOLED de 6,36" a 120 Hz con brillo de hasta 3200 nits. Triple cámara Leica de 50 MP, batería de 5240 mAh con carga rápida de 90 W y carga inalámbrica de 50 W.',
 '{"Pantalla":"6,36\" AMOLED, 120 Hz","Procesador":"Snapdragon 8 Elite","RAM":"12 GB","Almacenamiento":"512 GB","Cámara principal":"50 MP + 50 MP + 50 MP (Leica)","Batería":"5240 mAh, 90 W","Red":"5G"}'),
-- ===== Celulares · gama media
('SAM-A56-256', 'Samsung Galaxy A56 5G 256 GB', 'samsung-galaxy-a56-5g-256gb', 'celulares-gama-media', 'samsung', 1899900, 25, 90, true, 12,
 'Gama media premium con pantalla Super AMOLED de 120 Hz y 6 años de actualizaciones.',
 'Galaxy A56 5G con pantalla Super AMOLED de 6,7", procesador Exynos 1580, cámara principal de 50 MP con OIS y resistencia IP67. Batería de 5000 mAh con carga de 45 W.',
 '{"Pantalla":"6,7\" Super AMOLED, 120 Hz","Procesador":"Exynos 1580","RAM":"8 GB","Almacenamiento":"256 GB","Cámara principal":"50 MP OIS + 12 MP + 5 MP","Batería":"5000 mAh, 45 W","Resistencia":"IP67","Red":"5G"}'),
('XIA-RN14P-256', 'Xiaomi Redmi Note 14 Pro 5G 256 GB', 'xiaomi-redmi-note-14-pro-5g-256gb', 'celulares-gama-media', 'xiaomi', 1449900, 30, 75, true, 12,
 'Cámara de 200 MP, pantalla AMOLED curva y carga turbo de 45 W.',
 'Redmi Note 14 Pro 5G con pantalla AMOLED de 6,67" a 120 Hz y protección Gorilla Glass Victus 2. Cámara de 200 MP con OIS, procesador Dimensity 7300-Ultra y resistencia IP68.',
 '{"Pantalla":"6,67\" AMOLED 1.5K, 120 Hz","Procesador":"MediaTek Dimensity 7300-Ultra","RAM":"8 GB","Almacenamiento":"256 GB","Cámara principal":"200 MP OIS + 8 MP + 2 MP","Batería":"5110 mAh, 45 W","Resistencia":"IP68","Red":"5G"}'),
('MOT-E50F-256', 'Motorola Edge 50 Fusion 256 GB', 'motorola-edge-50-fusion-256gb', 'celulares-gama-media', 'motorola', 1299900, 18, 200, false, 12,
 'Diseño curvo en cuero vegano, pantalla pOLED de 144 Hz y certificación IP68.',
 'Motorola Edge 50 Fusion con pantalla pOLED curva de 6,7" a 144 Hz, cámara de 50 MP con sensor Sony LYTIA 700C y carga TurboPower de 68 W.',
 '{"Pantalla":"6,7\" pOLED curva, 144 Hz","Procesador":"Snapdragon 7s Gen 2","RAM":"8 GB","Almacenamiento":"256 GB","Cámara principal":"50 MP + 13 MP","Batería":"5000 mAh, 68 W","Resistencia":"IP68"}'),
('HON-400L-256', 'Honor 400 Lite 256 GB', 'honor-400-lite-256gb', 'celulares-gama-media', 'honor', 1199900, 0, 60, false, 12,
 'Ultradelgado, con botón de cámara AI y pantalla AMOLED de 3500 nits.',
 'Honor 400 Lite con pantalla AMOLED de 6,7", cámara de 108 MP, batería de 5230 mAh y resistencia a caídas certificada.',
 '{"Pantalla":"6,7\" AMOLED, 120 Hz","Procesador":"Dimensity 7025-Ultra","RAM":"8 GB","Almacenamiento":"256 GB","Cámara principal":"108 MP + 5 MP","Batería":"5230 mAh, 35 W"}'),
-- ===== Celulares · gama de entrada
('SAM-A16-128', 'Samsung Galaxy A16 128 GB', 'samsung-galaxy-a16-128gb', 'celulares-gama-entrada', 'samsung', 699900, 40, 180, false, 12,
 'Pantalla Super AMOLED de 6,7", batería para todo el día y 6 años de actualizaciones.',
 'Galaxy A16 con pantalla Super AMOLED de 6,7" a 90 Hz, triple cámara de 50 MP, batería de 5000 mAh y lector de huella lateral.',
 '{"Pantalla":"6,7\" Super AMOLED, 90 Hz","Procesador":"Exynos 1330","RAM":"4 GB","Almacenamiento":"128 GB (ampliable)","Cámara principal":"50 MP + 5 MP + 2 MP","Batería":"5000 mAh, 25 W"}'),
('MOT-G05-128', 'Motorola Moto G05 128 GB', 'motorola-moto-g05-128gb', 'celulares-gama-entrada', 'motorola', 499900, 3, 100, false, 12,
 'Pantalla de 6,67" a 90 Hz, cámara de 50 MP y sonido Dolby Atmos.',
 'Moto G05 con pantalla HD+ de 6,67" protegida con Gorilla Glass 3, batería de 5200 mAh, parlantes estéreo con Dolby Atmos y Android 15.',
 '{"Pantalla":"6,67\" HD+, 90 Hz","Procesador":"MediaTek Helio G81 Extreme","RAM":"4 GB","Almacenamiento":"128 GB (ampliable)","Cámara principal":"50 MP","Batería":"5200 mAh, 18 W"}'),
('XIA-RA5-128', 'Xiaomi Redmi A5 128 GB', 'xiaomi-redmi-a5-128gb', 'celulares-gama-entrada', 'xiaomi', 429900, 50, 30, false, 12,
 'El celular más económico con pantalla grande de 6,88" y batería de 5200 mAh.',
 'Redmi A5 con pantalla de 6,88" a 120 Hz, cámara dual de 32 MP con IA, desbloqueo facial y conector USB-C.',
 '{"Pantalla":"6,88\" HD+, 120 Hz","Procesador":"Unisoc T7250","RAM":"4 GB","Almacenamiento":"128 GB (ampliable)","Cámara principal":"32 MP","Batería":"5200 mAh, 15 W"}'),
('XIA-RN13-128', 'Xiaomi Redmi Note 13 128 GB (descontinuado)', 'xiaomi-redmi-note-13-128gb', 'celulares-gama-media', 'xiaomi', 799900, 2, 400, false, 12,
 'Modelo anterior de la línea Redmi Note. Producto inactivo para pruebas.',
 'Producto descontinuado: está marcado como inactivo y no debe mostrarse en la tienda.',
 '{"Pantalla":"6,67\" AMOLED, 120 Hz","RAM":"6 GB","Almacenamiento":"128 GB"}'),
-- ===== Accesorios
('SAM-CARG45', 'Cargador Samsung 45 W USB-C Super Fast Charging 2.0', 'cargador-samsung-45w-usb-c', 'cargadores-cables', 'samsung', 149900, 60, 220, false, 6,
 'Carga súper rápida 2.0 para Galaxy S y A. Incluye cable USB-C de 1,8 m.',
 'Adaptador original Samsung de 45 W con tecnología PPS para carga súper rápida 2.0. Compatible con cualquier dispositivo USB-C Power Delivery.',
 '{"Potencia":"45 W","Puertos":"1 × USB-C","Protocolos":"USB PD 3.0 PPS","Cable incluido":"USB-C a USB-C 1,8 m"}'),
('ANK-NANO-65', 'Cargador Anker Nano 65 W GaN 3 puertos', 'cargador-anker-nano-65w-gan', 'cargadores-cables', 'anker', 189900, 22, 45, false, 18,
 'Carga portátil, celular y audífonos al tiempo con un cargador del tamaño de una caja de fósforos.',
 'Cargador Anker Nano con tecnología GaN de 65 W: 2 puertos USB-C y 1 USB-A. Suficiente para un MacBook Air y un celular simultáneamente.',
 '{"Potencia":"65 W máx.","Puertos":"2 × USB-C + 1 × USB-A","Tecnología":"GaN","Enchufe":"Plegable"}'),
('UGR-CBL-C2C', 'Cable Ugreen USB-C a USB-C 100 W 2 m trenzado', 'cable-ugreen-usb-c-100w-2m', 'cargadores-cables', 'ugreen', 49900, 120, 300, false, 12,
 'Cable trenzado en nylon de 2 m con soporte para carga de hasta 100 W.',
 'Cable Ugreen USB-C a USB-C con chip E-Marker, carga de 100 W y transferencia de datos a 480 Mbps. Probado para más de 10.000 dobleces.',
 '{"Potencia":"100 W","Longitud":"2 m","Material":"Nylon trenzado","Datos":"USB 2.0, 480 Mbps"}'),
('APL-CBL-CL1', 'Cable Apple USB-C a Lightning 1 m', 'cable-apple-usb-c-lightning-1m', 'cargadores-cables', 'apple', 109900, 0, 260, false, 12,
 'Cable original Apple para carga rápida de iPhone con conector Lightning.',
 'Cable original Apple USB-C a Lightning de 1 m. Permite carga rápida de iPhone 8 en adelante con un adaptador USB-C de 20 W o más.',
 '{"Longitud":"1 m","Conectores":"USB-C a Lightning","Carga rápida":"Sí"}'),
('XIA-PB-20K', 'Power bank Xiaomi 20000 mAh 22,5 W', 'power-bank-xiaomi-20000mah', 'power-banks', 'xiaomi', 119900, 35, 140, false, 6,
 'Hasta 4 cargas completas para tu celular, con carga rápida de 22,5 W.',
 'Batería portátil Xiaomi de 20000 mAh con salidas USB-A y USB-C, carga rápida bidireccional y modo de baja corriente para audífonos y relojes.',
 '{"Capacidad":"20000 mAh","Potencia":"22,5 W","Puertos":"2 × USB-A + 1 × USB-C","Peso":"440 g"}'),
('ANK-PB-MAG', 'Anker MagGo Power Bank 10000 mAh magnético', 'anker-maggo-power-bank-10000', 'power-banks', 'anker', 289900, 2, 20, false, 18,
 'Batería magnética Qi2 de 15 W con pantalla inteligente y soporte plegable.',
 'Power bank Anker MagGo compatible con MagSafe y certificación Qi2: carga inalámbrica de 15 W, pantalla que muestra el porcentaje y soporte integrado para ver videos.',
 '{"Capacidad":"10000 mAh","Carga inalámbrica":"15 W (Qi2)","Puerto":"USB-C 27 W","Extras":"Pantalla y soporte plegable"}'),
('SPG-UH-IP16P', 'Funda Spigen Ultra Hybrid MagFit iPhone 16 Pro', 'funda-spigen-ultra-hybrid-iphone-16-pro', 'fundas-protectores', 'spigen', 129900, 15, 110, false, 6,
 'Funda transparente antiamarilleo con imanes MagSafe y protección contra caídas.',
 'Spigen Ultra Hybrid MagFit: parte trasera rígida transparente, bordes TPU con tecnología Air Cushion y anillo magnético compatible con MagSafe.',
 '{"Compatibilidad":"iPhone 16 Pro","Material":"Policarbonato + TPU","MagSafe":"Sí","Color":"Transparente"}'),
-- ===== Audio
('APL-APP2', 'AirPods Pro 2 con estuche USB-C', 'airpods-pro-2-usb-c', 'audifonos', 'apple', 1199900, 10, 210, true, 12,
 'Cancelación activa de ruido 2x, audio adaptativo y modo de audición.',
 'AirPods Pro de segunda generación con chip H2, cancelación activa de ruido, modo ambiente adaptativo, audio espacial personalizado y estuche USB-C con parlante y localizador.',
 '{"Tipo":"In-ear","Cancelación de ruido":"Activa (ANC)","Batería":"Hasta 6 h (30 h con estuche)","Resistencia":"IP54","Conector":"USB-C"}'),
('SON-WH1000XM5', 'Audífonos Sony WH-1000XM5', 'sony-wh-1000xm5', 'audifonos', 'sony', 1699900, 5, 240, true, 12,
 'La mejor cancelación de ruido de Sony, 30 horas de batería y llamadas nítidas.',
 'Audífonos over-ear con 8 micrófonos y procesador V1 para cancelación de ruido líder, audio Hi-Res, LDAC y carga rápida: 3 minutos = 3 horas.',
 '{"Tipo":"Over-ear","Cancelación de ruido":"Activa (ANC)","Batería":"30 h","Códecs":"LDAC, AAC, SBC","Peso":"250 g"}'),
('SAM-BUDS3P', 'Samsung Galaxy Buds3 Pro', 'samsung-galaxy-buds3-pro', 'audifonos', 'samsung', 949900, 12, 130, false, 12,
 'Sonido Hi-Fi de 24 bits, ANC inteligente y diseño con luces Blade.',
 'Galaxy Buds3 Pro con doble driver, cancelación de ruido adaptativa, traducción en vivo con Galaxy AI y resistencia IP57.',
 '{"Tipo":"In-ear","Cancelación de ruido":"Adaptativa","Batería":"6 h (26 h con estuche)","Resistencia":"IP57"}'),
('XIA-BUDS6A', 'Xiaomi Redmi Buds 6 Active', 'xiaomi-redmi-buds-6-active', 'audifonos', 'xiaomi', 99900, 80, 50, false, 6,
 'Audífonos inalámbricos económicos con 30 horas de batería total.',
 'Redmi Buds 6 Active con driver de 14,2 mm, 5 ecualizaciones predefinidas, reducción de ruido en llamadas y conexión Bluetooth 5.4.',
 '{"Tipo":"Earbuds","Batería":"6 h (30 h con estuche)","Bluetooth":"5.4","Resistencia":"IPX4"}'),
('JBL-T520BT', 'Audífonos JBL Tune 520BT', 'jbl-tune-520bt', 'audifonos', 'jbl', 229900, 30, 160, false, 12,
 'Sonido JBL Pure Bass, 57 horas de batería y conexión multipunto.',
 'Audífonos on-ear inalámbricos, livianos y plegables, con carga rápida (5 min = 3 h) y app JBL Headphones para personalizar el sonido.',
 '{"Tipo":"On-ear","Batería":"57 h","Bluetooth":"5.3","Multipunto":"Sí"}'),
('JBL-FLIP7', 'Parlante JBL Flip 7', 'parlante-jbl-flip-7', 'parlantes', 'jbl', 649900, 14, 25, true, 12,
 'Sonido potente con AI Sound Boost, resistencia IP68 y 14 horas de música.',
 'JBL Flip 7 con woofer y tweeter separados, resistente al agua, al polvo y a caídas de 1,5 m. Incluye mosquetón y función Auracast para conectar varios parlantes.',
 '{"Potencia":"35 W","Batería":"14 h (+2 h con Playtime Boost)","Resistencia":"IP68","Bluetooth":"5.4 · Auracast"}'),
('JBL-GO4', 'Parlante JBL Go 4', 'parlante-jbl-go-4', 'parlantes', 'jbl', 219900, 45, 170, false, 12,
 'Pequeño, colorido y resistente al agua: lleva tu música a todas partes.',
 'JBL Go 4 con sonido Pro, 7 horas de batería, resistencia IP67 y conexión multipunto.',
 '{"Potencia":"4,2 W","Batería":"7 h","Resistencia":"IP67","Bluetooth":"5.3"}'),
('SON-ULTF1', 'Parlante Sony ULT Field 1', 'parlante-sony-ult-field-1', 'parlantes', 'sony', 549900, 0, 190, false, 12,
 'Graves profundos con botón ULT, resistente a golpes, agua y polvo.',
 'Sony ULT Field 1 con 12 horas de batería, protección IP67, correa multiusos y cancelación de eco para llamadas.',
 '{"Batería":"12 h","Resistencia":"IP67","Bluetooth":"5.3","Peso":"650 g"}'),
-- ===== Computación
('LEN-IPS5-R7', 'Portátil Lenovo IdeaPad Slim 5 14" Ryzen 7 16 GB 512 GB', 'lenovo-ideapad-slim-5-14-ryzen-7', 'portatiles', 'lenovo', 3299900, 7, 80, true, 12,
 'Ultraliviano con pantalla OLED de 14", 16 GB de RAM y batería de hasta 13 horas.',
 'Lenovo IdeaPad Slim 5 con AMD Ryzen 7 8845HS, pantalla OLED WUXGA de 14", 16 GB LPDDR5x y SSD de 512 GB. Chasis de aluminio de 1,4 kg.',
 '{"Procesador":"AMD Ryzen 7 8845HS","RAM":"16 GB LPDDR5x","Almacenamiento":"SSD 512 GB","Pantalla":"14\" OLED WUXGA","Sistema":"Windows 11 Home","Peso":"1,4 kg"}'),
('HP-15-I5', 'Portátil HP 15 Intel Core i5 13ª gen 8 GB 512 GB', 'portatil-hp-15-core-i5-13', 'portatiles', 'hp', 2199900, 12, 140, false, 12,
 'El portátil para estudiar y trabajar: Core i5, SSD de 512 GB y pantalla Full HD.',
 'HP 15 con Intel Core i5-1334U, 8 GB de RAM, SSD de 512 GB, pantalla Full HD de 15,6" antirreflejo y teclado numérico.',
 '{"Procesador":"Intel Core i5-1334U","RAM":"8 GB DDR4","Almacenamiento":"SSD 512 GB","Pantalla":"15,6\" Full HD","Sistema":"Windows 11 Home"}'),
('ASU-TUFA15', 'Portátil Asus TUF Gaming A15 RTX 4050', 'asus-tuf-gaming-a15-rtx-4050', 'portatiles', 'asus', 4899900, 4, 70, true, 12,
 'Gaming sin límites: Ryzen 7, RTX 4050 y pantalla de 144 Hz con durabilidad militar.',
 'Asus TUF Gaming A15 con AMD Ryzen 7 7435HS, NVIDIA GeForce RTX 4050 de 6 GB, 16 GB de RAM y SSD de 512 GB. Certificación MIL-STD-810H.',
 '{"Procesador":"AMD Ryzen 7 7435HS","Gráficos":"NVIDIA RTX 4050 6 GB","RAM":"16 GB DDR5","Almacenamiento":"SSD 512 GB","Pantalla":"15,6\" FHD 144 Hz"}'),
('APL-MBA13-M4', 'MacBook Air 13" chip M4 16 GB 256 GB', 'macbook-air-13-m4', 'portatiles', 'apple', 5199900, 3, 15, true, 12,
 'Ultradelgado, silencioso y con hasta 18 horas de batería gracias al chip M4.',
 'MacBook Air de 13" con chip M4 de 10 núcleos, 16 GB de memoria unificada, pantalla Liquid Retina y cámara Center Stage de 12 MP.',
 '{"Procesador":"Apple M4 (CPU 10 núcleos)","RAM":"16 GB unificada","Almacenamiento":"SSD 256 GB","Pantalla":"13,6\" Liquid Retina","Batería":"Hasta 18 h","Peso":"1,24 kg"}'),
('LG-27MR400', 'Monitor LG 27" IPS Full HD 100 Hz 27MR400', 'monitor-lg-27-ips-27mr400', 'monitores', 'lg', 649900, 16, 210, false, 12,
 'Monitor IPS de 27" sin bordes con AMD FreeSync y modo lectura.',
 'LG 27MR400 con panel IPS Full HD a 100 Hz, 99 % sRGB, FreeSync y entradas HDMI y VGA.',
 '{"Tamaño":"27\"","Panel":"IPS","Resolución":"1920 × 1080","Frecuencia":"100 Hz","Entradas":"HDMI, VGA"}'),
('SAM-ODYG5-27', 'Monitor Samsung Odyssey G5 27" QHD 165 Hz curvo', 'monitor-samsung-odyssey-g5-27', 'monitores', 'samsung', 1299900, 6, 95, false, 12,
 'Curvatura 1000R, resolución QHD y 165 Hz para una experiencia gamer inmersiva.',
 'Samsung Odyssey G5 de 27" con resolución 2560 × 1440, 1 ms de respuesta, HDR10 y FreeSync Premium.',
 '{"Tamaño":"27\"","Panel":"VA curvo 1000R","Resolución":"2560 × 1440","Frecuencia":"165 Hz","Respuesta":"1 ms"}'),
('LOG-MXM3S', 'Mouse Logitech MX Master 3S', 'mouse-logitech-mx-master-3s', 'perifericos', 'logitech', 449900, 18, 230, false, 12,
 'Clics silenciosos, sensor de 8000 DPI que funciona sobre vidrio y scroll MagSpeed.',
 'Logitech MX Master 3S: mouse ergonómico inalámbrico con conexión Bluetooth o receptor Bolt, hasta 70 días de batería y control de hasta 3 equipos.',
 '{"Sensor":"8000 DPI","Conexión":"Bluetooth / Logi Bolt","Batería":"Hasta 70 días (USB-C)","Botones":"7"}'),
('LOG-MK235', 'Combo teclado y mouse inalámbrico Logitech MK235', 'combo-logitech-mk235', 'perifericos', 'logitech', 119900, 50, 330, false, 12,
 'Teclado en español resistente a salpicaduras y mouse inalámbrico de larga duración.',
 'Combo Logitech MK235 con receptor USB único, 3 años de batería en el teclado y distribución en español latino.',
 '{"Conexión":"Inalámbrica 2,4 GHz","Distribución":"Español latino","Batería teclado":"Hasta 36 meses"}'),
('KIN-NV3-1TB', 'SSD Kingston NV3 1 TB NVMe PCIe 4.0', 'ssd-kingston-nv3-1tb', 'almacenamiento', 'kingston', 299900, 25, 120, false, 36,
 'Lectura de hasta 6000 MB/s: tu PC o portátil arranca en segundos.',
 'Unidad de estado sólido Kingston NV3 M.2 2280 PCIe 4.0 NVMe con velocidades de lectura de hasta 6000 MB/s y escritura de 4000 MB/s.',
 '{"Capacidad":"1 TB","Formato":"M.2 2280","Interfaz":"PCIe 4.0 x4 NVMe","Lectura":"6000 MB/s","Escritura":"4000 MB/s"}'),
('SAN-UF-128', 'Memoria USB SanDisk Ultra Flair 128 GB USB 3.0', 'memoria-usb-sandisk-ultra-flair-128gb', 'almacenamiento', 'sandisk', 59900, 100, 360, false, 60,
 'Memoria USB metálica con velocidades de hasta 150 MB/s.',
 'SanDisk Ultra Flair con carcasa metálica resistente, USB 3.0 y software de protección con contraseña.',
 '{"Capacidad":"128 GB","Interfaz":"USB 3.0","Lectura":"150 MB/s"}'),
-- ===== Gaming
('SON-PS5S-DIG', 'Consola PlayStation 5 Slim Digital', 'playstation-5-slim-digital', 'consolas', 'sony', 2399900, 5, 160, true, 12,
 'PS5 más delgada con SSD de 1 TB, gráficos 4K y control DualSense.',
 'PlayStation 5 Slim Edición Digital con SSD de 1 TB, ray tracing, salida 4K a 120 Hz y audio 3D Tempest. Incluye un control DualSense.',
 '{"Almacenamiento":"SSD 1 TB","Resolución":"Hasta 4K 120 Hz","Lector de discos":"No (edición digital)","Incluye":"1 control DualSense"}'),
('NIN-SW2', 'Consola Nintendo Switch 2', 'nintendo-switch-2', 'consolas', 'nintendo', 2599900, 2, 10, true, 12,
 'La nueva Switch: pantalla de 7,9" a 120 Hz, 4K en el televisor y Joy-Con 2 magnéticos.',
 'Nintendo Switch 2 con pantalla LCD Full HD de 7,9" con HDR, 256 GB de almacenamiento, salida 4K en modo TV y chat GameChat integrado.',
 '{"Pantalla":"7,9\" LCD 1080p, 120 Hz, HDR","Almacenamiento":"256 GB","Salida TV":"Hasta 4K","Incluye":"Joy-Con 2 (izq. y der.)"}'),
('MIC-XSS-512', 'Consola Xbox Series S 512 GB', 'xbox-series-s-512gb', 'consolas', 'microsoft', 1799900, 0, 300, false, 12,
 'La Xbox más compacta, 100 % digital, con Quick Resume y Game Pass.',
 'Xbox Series S con SSD de 512 GB, juegos hasta 1440p a 120 fps y compatibilidad con miles de títulos de Xbox.',
 '{"Almacenamiento":"SSD 512 GB","Resolución":"Hasta 1440p 120 fps","Lector de discos":"No"}'),
('SON-DS5-WH', 'Control DualSense PS5 Blanco', 'control-dualsense-ps5-blanco', 'controles', 'sony', 349900, 28, 260, false, 12,
 'Retroalimentación háptica y gatillos adaptativos para sentir cada juego.',
 'Control inalámbrico DualSense con micrófono integrado, botón Crear, conector para audífonos y batería recargable por USB-C.',
 '{"Compatibilidad":"PS5, PC","Conexión":"Bluetooth / USB-C","Batería":"Recargable integrada"}'),
('RED-K552', 'Teclado mecánico Redragon Kumara K552 RGB', 'teclado-redragon-kumara-k552-rgb', 'accesorios-gamer', 'redragon', 169900, 35, 190, false, 12,
 'Teclado TKL con switches Outemu Blue, iluminación RGB y estructura metálica.',
 'Redragon Kumara K552 tenkeyless con 87 teclas, anti-ghosting completo, switches reemplazables y cable USB reforzado.',
 '{"Formato":"TKL (87 teclas)","Switches":"Outemu Blue","Iluminación":"RGB","Distribución":"Español"}'),
('HYP-CLOUD3', 'Audífonos gamer HyperX Cloud III', 'audifonos-hyperx-cloud-iii', 'accesorios-gamer', 'hyperx', 449900, 9, 85, false, 24,
 'Comodidad legendaria, drivers de 53 mm y audio espacial DTS para PC.',
 'HyperX Cloud III con micrófono desmontable con cancelación de ruido, almohadillas de espuma viscoelástica y compatibilidad multiplataforma.',
 '{"Drivers":"53 mm","Conexión":"3,5 mm / USB-C / USB-A","Audio espacial":"DTS Headphone:X","Micrófono":"Desmontable"}'),
('RED-M711', 'Mouse gamer Redragon Cobra M711 RGB', 'mouse-redragon-cobra-m711', 'accesorios-gamer', 'redragon', 89900, 40, 340, false, 12,
 'Sensor de 10000 DPI, 7 botones programables e iluminación RGB.',
 'Redragon Cobra M711 con diseño ergonómico para diestros, 5 niveles de DPI y memoria interna para perfiles.',
 '{"Sensor":"10000 DPI","Botones":"7 programables","Iluminación":"RGB","Conexión":"USB"}'),
-- ===== Hogar inteligente
('AMZ-ECHO5', 'Amazon Echo Dot 5ª generación', 'amazon-echo-dot-5', 'asistentes-voz', 'amazon', 229900, 30, 230, false, 12,
 'Alexa en español: música, recordatorios y control de tu casa con la voz.',
 'Echo Dot de 5ª generación con mejor sonido, sensor de temperatura y compatibilidad con miles de dispositivos inteligentes.',
 '{"Asistente":"Alexa (español)","Conectividad":"Wi-Fi, Bluetooth","Sensores":"Temperatura"}'),
('XIA-BULB-ESS', 'Bombillo inteligente Xiaomi Smart LED Bulb Essential', 'bombillo-xiaomi-smart-led-essential', 'iluminacion', 'xiaomi', 49900, 70, 250, false, 12,
 '16 millones de colores controlados desde el celular o con Alexa y Google.',
 'Bombillo Wi-Fi de 9 W con rosca E27, brillo y temperatura de color ajustables, horarios y escenas desde la app Xiaomi Home.',
 '{"Potencia":"9 W","Rosca":"E27","Colores":"16 millones","Compatibilidad":"Alexa, Google Home"}'),
('EZV-C6N', 'Cámara de seguridad Ezviz C6N 1080p 360°', 'camara-ezviz-c6n-360', 'camaras-seguridad', 'ezviz', 159900, 22, 270, false, 12,
 'Vigila tu casa desde el celular: giro 360°, visión nocturna y audio bidireccional.',
 'Cámara Wi-Fi Ezviz C6N con resolución Full HD, seguimiento inteligente de movimiento y ranura microSD de hasta 256 GB.',
 '{"Resolución":"1080p","Rotación":"360° horizontal","Visión nocturna":"Hasta 10 m","Almacenamiento":"microSD / nube"}'),
('XIA-C500P', 'Cámara Xiaomi Smart Camera C500 Pro 3K', 'camara-xiaomi-c500-pro-3k', 'camaras-seguridad', 'xiaomi', 219900, 1, 35, false, 12,
 'Resolución 3K, detección de personas con IA y visión nocturna a color.',
 'Xiaomi Smart Camera C500 Pro con 5 MP, giro 360°, conexión Wi-Fi 6 y alarmas personalizables.',
 '{"Resolución":"3K (5 MP)","Rotación":"360°","Wi-Fi":"Wi-Fi 6","IA":"Detección de personas"}'),
('TPL-ARCHC6', 'Router TP-Link Archer C6 AC1200 doble banda', 'router-tp-link-archer-c6', 'redes-wifi', 'tp-link', 169900, 26, 350, false, 36,
 'Wi-Fi doble banda de 1200 Mbps con 4 antenas y MU-MIMO.',
 'Router TP-Link Archer C6 con puertos Gigabit, control parental, red de invitados y configuración fácil desde la app Tether.',
 '{"Velocidad":"AC1200 (867 + 300 Mbps)","Bandas":"2,4 GHz y 5 GHz","Puertos":"4 × LAN Gigabit + 1 WAN","Antenas":"4 externas"}'),
-- ===== Wearables
('APL-AW10-42', 'Apple Watch Series 10 GPS 42 mm', 'apple-watch-series-10-42mm', 'smartwatches', 'apple', 2099900, 5, 100, true, 12,
 'El Apple Watch más delgado, con la pantalla más grande y carga más rápida.',
 'Apple Watch Series 10 con pantalla OLED de gran angular, detección de apnea del sueño, ECG y resistencia al agua de 50 m.',
 '{"Caja":"Aluminio 42 mm","Pantalla":"OLED LTPO3","Sensores":"ECG, oxígeno, temperatura","Resistencia":"50 m"}'),
('SAM-GW8-44', 'Samsung Galaxy Watch8 44 mm', 'samsung-galaxy-watch8-44mm', 'smartwatches', 'samsung', 1399900, 9, 20, false, 12,
 'Monitoreo de salud con Galaxy AI, índice antioxidante y entrenador de carrera.',
 'Galaxy Watch8 con pantalla Super AMOLED de 1,5", Wear OS, GPS de doble frecuencia y batería de hasta 40 horas.',
 '{"Pantalla":"1,5\" Super AMOLED","Sistema":"Wear OS","Batería":"Hasta 40 h","Resistencia":"5 ATM + IP68"}'),
('XIA-SB9', 'Xiaomi Smart Band 9', 'xiaomi-smart-band-9', 'bandas-deportivas', 'xiaomi', 199900, 60, 150, false, 12,
 'Pantalla AMOLED, 150 modos deportivos y hasta 21 días de batería.',
 'Smart Band 9 con frecuencia cardíaca, oxígeno en sangre, monitoreo del sueño y notificaciones del celular.',
 '{"Pantalla":"1,62\" AMOLED","Batería":"Hasta 21 días","Resistencia":"5 ATM","Modos deportivos":"150+"}'),
('AMZ-BIP6', 'Reloj Amazfit Bip 6', 'amazfit-bip-6', 'smartwatches', 'amazfit', 399900, 15, 55, false, 12,
 'Smartwatch con GPS, pantalla AMOLED de 1,97" y 14 días de batería.',
 'Amazfit Bip 6 con mapas offline, llamadas por Bluetooth, asistente Zepp Flow y más de 140 modos deportivos.',
 '{"Pantalla":"1,97\" AMOLED","GPS":"Sí, 5 sistemas","Batería":"Hasta 14 días","Resistencia":"5 ATM"}'),
-- ===== Tablets
('APL-IPAD11-128', 'iPad 11" chip A16 128 GB Wi-Fi', 'ipad-11-a16-128gb', 'tablets', 'apple', 1999900, 7, 65, true, 12,
 'El iPad para todo: chip A16, pantalla Liquid Retina de 11" y compatibilidad con Apple Pencil.',
 'iPad de 11" con chip A16, 128 GB, cámara frontal horizontal de 12 MP, USB-C y Touch ID.',
 '{"Pantalla":"11\" Liquid Retina","Procesador":"Apple A16","Almacenamiento":"128 GB","Conectividad":"Wi-Fi 6"}'),
('SAM-TABS10FE', 'Samsung Galaxy Tab S10 FE 128 GB', 'samsung-galaxy-tab-s10-fe-128gb', 'tablets', 'samsung', 2199900, 4, 45, false, 12,
 'Pantalla de 10,9" a 90 Hz, S Pen incluido y resistencia IP68.',
 'Galaxy Tab S10 FE con procesador Exynos 1580, 8 GB de RAM, Galaxy AI y S Pen en la caja.',
 '{"Pantalla":"10,9\" LCD 90 Hz","Procesador":"Exynos 1580","RAM":"8 GB","Almacenamiento":"128 GB","Incluye":"S Pen"}'),
('XIA-PAD7-256', 'Xiaomi Pad 7 256 GB', 'xiaomi-pad-7-256gb', 'tablets', 'xiaomi', 1599900, 10, 60, false, 12,
 'Pantalla 3.2K a 144 Hz y Snapdragon 7+ Gen 3 para trabajar y jugar.',
 'Xiaomi Pad 7 con pantalla de 11,2", 8 GB de RAM, 4 parlantes con Dolby Atmos y batería de 8850 mAh.',
 '{"Pantalla":"11,2\" 3.2K, 144 Hz","Procesador":"Snapdragon 7+ Gen 3","RAM":"8 GB","Almacenamiento":"256 GB","Batería":"8850 mAh"}'),
('LEN-TABM11', 'Lenovo Tab M11 128 GB', 'lenovo-tab-m11-128gb', 'tablets', 'lenovo', 899900, 20, 200, false, 12,
 'Tablet familiar de 11" con lápiz incluido y modo para niños.',
 'Lenovo Tab M11 con pantalla de 11" a 90 Hz, 4 parlantes Dolby Atmos, 4 GB de RAM y Lenovo Tab Pen.',
 '{"Pantalla":"11\" 90 Hz","RAM":"4 GB","Almacenamiento":"128 GB","Incluye":"Lenovo Tab Pen"}'),
-- ===== TV y video
('SAM-TV55-CU8', 'Samsung Smart TV 55" Crystal UHD 4K', 'samsung-smart-tv-55-crystal-uhd-4k', 'smart-tv', 'samsung', 1999900, 6, 110, false, 12,
 'Colores más reales con Crystal Processor 4K y Tizen con apps de streaming.',
 'Televisor Samsung de 55" con resolución 4K UHD, HDR10+, Samsung TV Plus y control por voz.',
 '{"Tamaño":"55\"","Resolución":"4K UHD","HDR":"HDR10+","Sistema":"Tizen","Puertos":"3 × HDMI, 2 × USB"}'),
('XIA-TVSTICK4K', 'Xiaomi TV Stick 4K', 'xiaomi-tv-stick-4k', 'streaming', 'xiaomi', 229900, 40, 175, false, 12,
 'Convierte tu TV en Smart TV con Google TV, 4K y Dolby Vision.',
 'Xiaomi TV Stick 4K con Google TV, Chromecast integrado, Dolby Atmos y control remoto con Asistente de Google.',
 '{"Resolución":"4K","Sistema":"Google TV","HDR":"Dolby Vision, HDR10+","Chromecast":"Sí"}'),
('AMZ-FTV4K', 'Amazon Fire TV Stick 4K', 'amazon-fire-tv-stick-4k', 'streaming', 'amazon', 249900, 3, 80, false, 12,
 'Streaming 4K con Wi-Fi 6 y control por voz con Alexa.',
 'Fire TV Stick 4K con Dolby Vision, HDR10+, Dolby Atmos y acceso a Netflix, Prime Video, Disney+ y más.',
 '{"Resolución":"4K","Wi-Fi":"Wi-Fi 6","HDR":"Dolby Vision, HDR10+","Control":"Alexa"}')
) AS v(sku, nombre, slug, cat, marca, precio, stock, dias, destacado, garantia, corta, descr, specs)
JOIN categorias c ON c.slug = v.cat
JOIN marcas m     ON m.slug = v.marca;

-- Producto inactivo (oculto en la tienda, se conserva en la BD).
UPDATE productos SET activo = false WHERE sku = 'XIA-RN13-128';
-- Umbral de "poco stock" más alto para productos de alta rotación.
UPDATE productos SET stock_bajo_umbral = 10 WHERE sku IN ('UGR-CBL-C2C', 'SAN-UF-128', 'XIA-BUDS6A');

-- -----------------------------------------------------------------------------
-- Imágenes: se cargan en 03b_imagenes.sql (fotos reales de muestra).
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- Ofertas: vigentes, del día (con cuenta regresiva), vencida y programada.
-- -----------------------------------------------------------------------------
INSERT INTO ofertas (producto_id, tipo, valor, inicio, fin, etiqueta, es_oferta_del_dia)
SELECT p.id, v.tipo::tipo_oferta, v.valor,
       now() + make_interval(days => v.inicio_dias),
       now() + make_interval(days => v.fin_dias),
       v.etiqueta, v.del_dia
FROM (VALUES
  -- vigentes
  ('SAM-S25U-256',  'porcentaje',      15,      -10, 25, 'Navidad Tech',   false),
  ('SON-WH1000XM5', 'precio_especial', 1399900,  -5, 20, 'Precio especial', false),
  ('LEN-IPS5-R7',   'porcentaje',      12,       -3, 18, 'Navidad Tech',   false),
  ('XIA-SB9',       'precio_especial', 169900,  -15, 15, NULL,             false),
  ('KIN-NV3-1TB',   'precio_especial', 259900,   -2, 30, NULL,             false),
  ('SAM-GW8-44',    'porcentaje',      18,       -1, 12, 'Lanzamiento',    false),
  ('RED-K552',      'porcentaje',      25,       -7, 10, 'Gamer Week',     false),
  ('XIA-TVSTICK4K', 'precio_especial', 189900,   -4, 16, NULL,             false),
  ('SAM-TV55-CU8',  'porcentaje',      10,       -6, 24, 'Navidad Tech',   false),
  ('HON-400L-256',  'porcentaje',      15,       -8, 20, NULL,             false), -- oferta en producto agotado
  -- ofertas del día (vencen en 24 h; ver README para renovarlas)
  ('XIA-RN14P-256', 'precio_especial', 1299900,  -1,  1, 'Oferta del día', true),
  ('JBL-GO4',       'porcentaje',      20,       -1,  1, 'Oferta del día', true),
  ('SON-DS5-WH',    'porcentaje',      10,       -1,  1, 'Oferta del día', true),
  ('AMZ-ECHO5',     'porcentaje',      30,       -1,  1, 'Oferta del día', true),
  -- vencida (historial) y programada (aún no empieza)
  ('APL-APP2',      'porcentaje',      20,      -40,-10, 'Black Friday',   false),
  ('APL-MBA13-M4',  'porcentaje',       8,        5, 20, 'Navidad Tech',   false)
) AS v(sku, tipo, valor, inicio_dias, fin_dias, etiqueta, del_dia)
JOIN productos p ON p.sku = v.sku;

-- -----------------------------------------------------------------------------
-- Cupones
-- -----------------------------------------------------------------------------
INSERT INTO cupones (codigo, descripcion, tipo, valor, monto_minimo, descuento_maximo,
                     inicio, fin, usos_maximos, usos_por_usuario, activo) VALUES
 ('BIENVENIDA10', '10 % en tu primera compra (tope $50.000)', 'porcentaje', 10, 100000, 50000,
  now() - interval '90 days', now() + interval '365 days', NULL, 1, true),
 ('NAVIDAD15', '15 % en compras desde $500.000 (tope $200.000)', 'porcentaje', 15, 500000, 200000,
  now() - interval '15 days', now() + interval '20 days', 200, 1, true),
 ('TECH50K', '$50.000 de descuento en compras desde $1.000.000', 'monto_fijo', 50000, 1000000, NULL,
  now() - interval '30 days', now() + interval '60 days', 100, 2, true),
 ('VENCIDO2025', 'Cupón vencido (para pruebas)', 'porcentaje', 20, 0, NULL,
  now() - interval '400 days', now() - interval '300 days', NULL, 1, true);

-- -----------------------------------------------------------------------------
-- Usuarios (1 admin + 20 clientes) con su dirección principal.
-- Hash bcrypt (cost 10) generado con pgcrypto; compatible con bcrypt de Node.
-- -----------------------------------------------------------------------------
INSERT INTO usuarios (username, email, password_hash, nombre, apellido, telefono, rol, created_at)
VALUES ('admin', 'admin@example.com', crypt('PuntoTech2026!', gen_salt('bf', 10)),
        'Administrador', 'Punto Tech', '3113630754', 'admin', now() - interval '400 days');

CREATE TEMP TABLE _seed_clientes (
    username text, nombre text, apellido text, telefono text,
    departamento text, ciudad text, direccion text, barrio text, indicaciones text, dias int
);

INSERT INTO _seed_clientes VALUES
 ('valegomez',      'Valentina',     'Gómez Ríos',       '3004128756', 'Bogotá D.C.',        'Bogotá',        'Calle 85 # 15-32 Apto 402',          'Chicó',            'Edificio con portería 24 h', 320),
 ('santirodriguez', 'Santiago',      'Rodríguez Pérez',  '3157784210', 'Antioquia',          'Medellín',      'Carrera 43A # 1 Sur-150 Apto 1203',  'El Poblado',       'Dejar en recepción',         300),
 ('camimartinez',   'Camila',        'Martínez Duque',   '3209981432', 'Valle del Cauca',    'Cali',          'Avenida 6N # 28N-45',                'Granada',          NULL,                         280),
 ('juanplopez',     'Juan Pablo',    'López Arango',     '3012247789', 'Atlántico',          'Barranquilla',  'Carrera 53 # 82-120 Casa 4',         'Alto Prado',       'Casa esquinera, reja blanca', 260),
 ('marianahdz',     'Mariana',       'Hernández Castaño','3116678123', 'Bolívar',            'Cartagena',     'Calle 31 # 2-15 Torre B Apto 801',   'Bocagrande',       NULL,                         250),
 ('andresfgarcia',  'Andrés Felipe', 'García Montoya',   '3183345567', 'Santander',          'Bucaramanga',   'Carrera 33 # 48-56',                 'Cabecera',         'Llamar antes de llegar',     240),
 ('danitorres',     'Daniela',       'Torres Salazar',   '3028876543', 'Risaralda',          'Pereira',       'Calle 14 # 23-18 Apto 302',          'Álamos',           NULL,                         230),
 ('sebasramirez',   'Sebastián',     'Ramírez Giraldo',  '3145569087', 'Caldas',             'Manizales',     'Carrera 23 # 65-12',                 'Palermo',          NULL,                         220),
 ('laurasdiaz',     'Laura Sofía',   'Díaz Cárdenas',    '3001239876', 'Quindío',            'Armenia',       'Avenida Bolívar # 14N-39 Casa 12',   'Conjunto Alcázar', 'Conjunto cerrado, casa 12',  210),
 ('carlosamoreno',  'Carlos Andrés', 'Moreno Pineda',    '3172234455', 'Tolima',             'Ibagué',        'Calle 60 # 5-40',                    'La Floresta',      NULL,                         200),
 ('isarojas',       'Isabella',      'Rojas Medina',     '3108897766', 'Huila',              'Neiva',         'Carrera 7 # 21-33 Apto 501',         'Centro',           NULL,                         190),
 ('mateovargas',    'Mateo',         'Vargas Quintana',  '3054456612', 'Nariño',             'Pasto',         'Calle 18 # 31-22',                   'Las Cuadras',      'Timbre dañado, llamar',      180),
 ('paulacastro',    'Paula Andrea',  'Castro Bermúdez',  '3136671290', 'Meta',               'Villavicencio', 'Carrera 39 # 26C-15',                'El Barzal',        NULL,                         170),
 ('nicojimenez',    'Nicolás',       'Jiménez Ochoa',    '3196623401', 'Boyacá',             'Tunja',         'Calle 47 # 2-64 Apto 204',           'Santa Inés',       NULL,                         160),
 ('juliospina',     'Juliana',       'Ospina Velásquez', '3165590034', 'Cundinamarca',       'Chía',          'Carrera 9 # 11-50 Casa 7',           'Samaria',          'Conjunto Los Robles',        150),
 ('alejorestrepo',  'Alejandro',     'Restrepo Zuluaga', '3014478821', 'Antioquia',          'Envigado',      'Calle 37 Sur # 27-60 Apto 902',      'Zúñiga',           NULL,                         140),
 ('natamunoz',      'Natalia',       'Muñoz Rendón',     '3128890045', 'Valle del Cauca',    'Palmira',       'Calle 31 # 28-14',                   'Las Mercedes',     NULL,                         130),
 ('davidcardona',   'David',         'Cardona Henao',    '3046671123', 'Córdoba',            'Montería',      'Carrera 6 # 62-35',                  'La Castellana',    NULL,                         120),
 ('saravalencia',   'Sara',          'Valencia Londoño', '3185512378', 'Magdalena',          'Santa Marta',   'Carrera 2 # 11-60 Apto 1401',        'El Rodadero',      'Torre frente al mar',        110),
 ('pipequintero',   'Felipe',        'Quintero Mejía',   '3221147789', 'Norte de Santander', 'Cúcuta',        'Avenida 0 # 12-45',                  'Caobos',           NULL,                         100);

INSERT INTO usuarios (username, email, password_hash, nombre, apellido, telefono, created_at)
SELECT s.username, s.username || '@example.com', crypt('PuntoTech2026!', gen_salt('bf', 10)),
       s.nombre, s.apellido, s.telefono, now() - make_interval(days => s.dias)
FROM _seed_clientes s;

INSERT INTO direcciones (usuario_id, alias, destinatario, departamento, ciudad, direccion,
                         barrio, telefono, indicaciones, es_principal)
SELECT u.id, 'Casa', s.nombre || ' ' || s.apellido, s.departamento, s.ciudad, s.direccion,
       s.barrio, s.telefono, s.indicaciones, true
FROM _seed_clientes s JOIN usuarios u ON u.username = s.username;

-- Algunos clientes tienen una segunda dirección (oficina).
INSERT INTO direcciones (usuario_id, alias, destinatario, departamento, ciudad, direccion, barrio, telefono, indicaciones)
SELECT u.id, 'Oficina', u.nombre || ' ' || u.apellido, v.dep, v.ciudad, v.dir, v.barrio, u.telefono, v.ind
FROM (VALUES
  ('valegomez',     'Bogotá D.C.', 'Bogotá',   'Carrera 7 # 71-21 Torre A Piso 9', 'Quinta Camacho', 'Horario de oficina 8 a. m. – 5 p. m.'),
  ('santirodriguez','Antioquia',   'Medellín', 'Calle 10 # 42-45 Oficina 305',     'El Poblado',     NULL),
  ('alejorestrepo', 'Antioquia',   'Medellín', 'Carrera 48 # 26 Sur-181',          'Sabaneta',       'Preguntar en recepción')
) AS v(username, dep, ciudad, dir, barrio, ind)
JOIN usuarios u ON u.username = v.username;

DROP TABLE _seed_clientes;

-- -----------------------------------------------------------------------------
-- Pedidos en distintos estados. Se crean con las funciones reales y luego se
-- ajustan las fechas para simular un historial de los últimos 60 días.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    o            record;
    v_usuario    bigint;
    v_direccion  bigint;
    v_items      jsonb;
    v_pedido     bigint;
    v_pasos      estado_pedido[];
    v_paso       estado_pedido;
    v_creado     timestamptz;
BEGIN
    FOR o IN
        SELECT * FROM (VALUES
          -- recibidos
          ( 1, 'valegomez',      '[{"sku":"XIA-RN14P-256","cantidad":1},{"sku":"XIA-BUDS6A","cantidad":1}]', NULL,           'recibido',  60, NULL),
          ( 2, 'santirodriguez', '[{"sku":"JBL-GO4","cantidad":1}]',                                         NULL,           'recibido',  58, NULL),
          ( 3, 'camimartinez',   '[{"sku":"SAM-A56-256","cantidad":1},{"sku":"SAM-CARG45","cantidad":1}]',   NULL,           'recibido',  55, NULL),
          ( 4, 'juanplopez',     '[{"sku":"SON-DS5-WH","cantidad":2}]',                                      NULL,           'recibido',  52, NULL),
          ( 5, 'marianahdz',     '[{"sku":"APL-APP2","cantidad":1}]',                                        NULL,           'recibido',  50, NULL),
          ( 6, 'andresfgarcia',  '[{"sku":"LEN-IPS5-R7","cantidad":1},{"sku":"LOG-MXM3S","cantidad":1}]',   'TECH50K',      'recibido',  47, NULL),
          ( 7, 'danitorres',     '[{"sku":"XIA-SB9","cantidad":1},{"sku":"UGR-CBL-C2C","cantidad":2}]',     NULL,           'recibido',  45, NULL),
          ( 8, 'sebasramirez',   '[{"sku":"RED-K552","cantidad":1},{"sku":"RED-M711","cantidad":1}]',       NULL,           'recibido',  43, NULL),
          ( 9, 'laurasdiaz',     '[{"sku":"JBL-T520BT","cantidad":1}]',                                      'BIENVENIDA10', 'recibido',  40, NULL),
          (10, 'carlosamoreno',  '[{"sku":"KIN-NV3-1TB","cantidad":1},{"sku":"SAN-UF-128","cantidad":2}]',   NULL,           'recibido',  38, NULL),
          (11, 'isarojas',       '[{"sku":"SAM-A16-128","cantidad":1}]',                                     NULL,           'recibido',  35, NULL),
          (12, 'mateovargas',    '[{"sku":"SON-PS5S-DIG","cantidad":1},{"sku":"SON-DS5-WH","cantidad":1}]', NULL,           'recibido',  33, NULL),
          (13, 'paulacastro',    '[{"sku":"AMZ-ECHO5","cantidad":1},{"sku":"XIA-BULB-ESS","cantidad":3}]',  NULL,           'recibido',  30, NULL),
          (14, 'nicojimenez',    '[{"sku":"XIA-RN14P-256","cantidad":1}]',                                   NULL,           'recibido',  28, NULL),
          (15, 'juliospina',     '[{"sku":"JBL-GO4","cantidad":2}]',                                         NULL,           'recibido',  26, NULL),
          (16, 'alejorestrepo',  '[{"sku":"HP-15-I5","cantidad":1},{"sku":"LOG-MK235","cantidad":1}]',      NULL,           'recibido',  24, NULL),
          (17, 'natamunoz',      '[{"sku":"XIA-BUDS6A","cantidad":2},{"sku":"XIA-PB-20K","cantidad":1}]',   NULL,           'recibido',  21, NULL),
          (18, 'davidcardona',   '[{"sku":"EZV-C6N","cantidad":2}]',                                         NULL,           'recibido',  19, NULL),
          (19, 'saravalencia',   '[{"sku":"SAM-GW8-44","cantidad":1}]',                                      NULL,           'recibido',  17, NULL),
          (20, 'valegomez',      '[{"sku":"JBL-FLIP7","cantidad":1}]',                                       NULL,           'recibido',  15, NULL),
          (21, 'pipequintero',   '[{"sku":"XIA-RA5-128","cantidad":1}]',                                     'BIENVENIDA10', 'recibido',  14, NULL),
          (22, 'santirodriguez', '[{"sku":"XIA-TVSTICK4K","cantidad":1},{"sku":"XIA-BUDS6A","cantidad":1}]', NULL,          'recibido',  12, NULL),
          -- cancelados (el stock vuelve al inventario)
          (23, 'camimartinez',   '[{"sku":"SAM-TV55-CU8","cantidad":1}]',                                    NULL,           'cancelado', 11, 'Cliente desistió de la compra'),
          (24, 'mateovargas',    '[{"sku":"NIN-SW2","cantidad":1}]',                                         NULL,           'cancelado',  9, 'Cliente solicitó cancelación'),
          (25, 'laurasdiaz',     '[{"sku":"APL-AW10-42","cantidad":1}]',                                     NULL,           'cancelado',  7, 'No se pudo contactar al cliente'),
          (26, 'isarojas',       '[{"sku":"TPL-ARCHC6","cantidad":1}]',                                      NULL,           'cancelado',  5, 'Cliente rechazó el pedido en la entrega'),
          -- en camino
          (27, 'juanplopez',     '[{"sku":"XIA-PAD7-256","cantidad":1}]',                                    NULL,           'en_camino',  4, NULL),
          (28, 'danitorres',     '[{"sku":"ANK-NANO-65","cantidad":1},{"sku":"UGR-CBL-C2C","cantidad":1}]',  NULL,           'en_camino',  3, NULL),
          (29, 'marianahdz',     '[{"sku":"APL-IPAD11-128","cantidad":1}]',                                  NULL,           'en_camino',  3, NULL),
          (30, 'nicojimenez',    '[{"sku":"HYP-CLOUD3","cantidad":1}]',                                      NULL,           'en_camino',  2, NULL),
          -- confirmados
          (31, 'sebasramirez',   '[{"sku":"ASU-TUFA15","cantidad":1}]',                                      NULL,           'confirmado', 2, NULL),
          (32, 'paulacastro',    '[{"sku":"LEN-TABM11","cantidad":1},{"sku":"JBL-GO4","cantidad":1}]',       NULL,           'confirmado', 2, NULL),
          (33, 'alejorestrepo',  '[{"sku":"SAM-S25U-256","cantidad":1}]',                                    'NAVIDAD15',    'confirmado', 1, NULL),
          -- pendientes
          (34, 'natamunoz',      '[{"sku":"XIA-SB9","cantidad":1},{"sku":"XIA-BUDS6A","cantidad":1}]',      NULL,           'pendiente',  1, NULL),
          (35, 'saravalencia',   '[{"sku":"SAM-A56-256","cantidad":1}]',                                     NULL,           'pendiente',  0, NULL),
          (36, 'davidcardona',   '[{"sku":"AMZ-FTV4K","cantidad":1}]',                                       NULL,           'pendiente',  0, NULL),
          (37, 'pipequintero',   '[{"sku":"SAM-ODYG5-27","cantidad":1},{"sku":"LOG-MK235","cantidad":1}]',   NULL,           'pendiente',  0, NULL),
          (38, 'carlosamoreno',  '[{"sku":"XIA-C500P","cantidad":1}]',                                       NULL,           'pendiente',  0, NULL) -- se lleva la última unidad
        ) AS t(n, username, items, cupon, estado_final, dias, nota_final)
        ORDER BY n
    LOOP
        SELECT u.id, d.id INTO v_usuario, v_direccion
        FROM usuarios u JOIN direcciones d ON d.usuario_id = u.id AND d.es_principal
        WHERE u.username = o.username;

        SELECT jsonb_agg(jsonb_build_object('producto_id', p.id, 'cantidad', (e->>'cantidad')::int))
          INTO v_items
        FROM jsonb_array_elements(o.items::jsonb) e
        JOIN productos p ON p.sku = e->>'sku';

        -- El envío lo pone crear_pedido() desde la tabla configuracion ($15.000).
        v_pedido := crear_pedido(v_usuario, v_direccion, v_items, o.cupon);

        v_pasos := CASE o.estado_final
            WHEN 'recibido'   THEN ARRAY['confirmado','en_camino','recibido']::estado_pedido[]
            WHEN 'en_camino'  THEN ARRAY['confirmado','en_camino']::estado_pedido[]
            WHEN 'confirmado' THEN ARRAY['confirmado']::estado_pedido[]
            WHEN 'cancelado'  THEN (CASE o.n % 3
                                        WHEN 0 THEN ARRAY['cancelado']
                                        WHEN 1 THEN ARRAY['confirmado','cancelado']
                                        ELSE        ARRAY['confirmado','en_camino','cancelado'] END)::estado_pedido[]
            ELSE ARRAY[]::estado_pedido[]
        END;

        FOREACH v_paso IN ARRAY v_pasos LOOP
            PERFORM cambiar_estado_pedido(
                v_pedido, v_paso, NULL,
                CASE v_paso
                    WHEN 'confirmado' THEN 'Pedido confirmado por WhatsApp'
                    WHEN 'en_camino'  THEN 'Despachado con transportadora'
                    WHEN 'recibido'   THEN 'Entregado y pagado contra entrega'
                    ELSE o.nota_final END);
        END LOOP;

        -- Simular fechas reales: creación hace N días y cada cambio ~1 día después.
        v_creado := now() - make_interval(days => o.dias, hours => (o.n * 7) % 10);
        UPDATE pedidos SET created_at = v_creado WHERE id = v_pedido;
        UPDATE pedido_estados_historial h
           SET created_at = LEAST(now(), v_creado + make_interval(hours => 20 * x.rn::int))
          FROM (SELECT id, row_number() OVER (ORDER BY id) - 1 AS rn
                  FROM pedido_estados_historial WHERE pedido_id = v_pedido) x
         WHERE h.id = x.id;
        UPDATE pedido_items SET created_at = v_creado WHERE pedido_id = v_pedido;
        UPDATE pagos SET created_at = v_creado,
                         pagado_en = CASE WHEN estado = 'aprobado'
                                          THEN LEAST(now(), v_creado + interval '60 hours') END
         WHERE pedido_id = v_pedido;
    END LOOP;
END $$;

-- Un carrito guardado y favoritos, para probar esas funciones.
INSERT INTO carrito_items (usuario_id, producto_id, cantidad)
SELECT u.id, p.id, v.cantidad
FROM (VALUES ('valegomez','APL-AW10-42',1), ('valegomez','ANK-PB-MAG',1),
             ('juliospina','JBL-FLIP7',1), ('juliospina','XIA-BULB-ESS',4)) AS v(username, sku, cantidad)
JOIN usuarios u  ON u.username = v.username
JOIN productos p ON p.sku = v.sku;

INSERT INTO favoritos (usuario_id, producto_id)
SELECT u.id, p.id
FROM (VALUES ('valegomez','SAM-S25U-256'), ('valegomez','APL-MBA13-M4'), ('mateovargas','NIN-SW2'),
             ('camimartinez','SON-WH1000XM5'), ('nicojimenez','ASU-TUFA15'), ('saravalencia','APL-IPAD11-128')
     ) AS v(username, sku)
JOIN usuarios u  ON u.username = v.username
JOIN productos p ON p.sku = v.sku;

-- -----------------------------------------------------------------------------
-- Reseñas: solo de pedidos RECIBIDOS (el trigger lo valida de todos modos).
-- ~80 % de los productos recibidos tienen reseña; calificación y comentario coherentes.
-- -----------------------------------------------------------------------------
WITH comentarios(calificacion, idx, titulo, comentario) AS (VALUES
  (5, 0, 'Excelente compra',        'Llegó en dos días, bien empacado y original. Funciona perfecto, totalmente recomendado.'),
  (5, 1, 'Superó mis expectativas', 'La calidad es muy buena para el precio. El pago contra entrega me dio mucha confianza.'),
  (5, 2, 'Muy buena atención',      'Me asesoraron por WhatsApp antes de comprar y el producto es tal cual la descripción.'),
  (4, 0, 'Muy bueno',               'Buen producto y buen precio. Le quito una estrella porque el envío tardó un día más de lo esperado.'),
  (4, 1, 'Cumple',                  'Hace lo que promete. La caja llegó un poco golpeada pero el producto estaba intacto.'),
  (4, 2, 'Recomendado',             'Contento con la compra, aunque me hubiera gustado que trajera más accesorios en la caja.'),
  (3, 0, 'Está bien',               'Funciona, pero esperaba un poco más por lo que cuesta. La entrega sí fue rápida.'),
  (3, 1, 'Regular',                 'Es correcto para uso básico. Las instrucciones vienen solo en inglés.'),
  (3, 2, 'Normal',                  'Ni bueno ni malo. Cumple con lo básico.'),
  (2, 0, 'No me convenció',         'La batería dura menos de lo anunciado. Estoy en contacto con soporte para la garantía.'),
  (2, 1, 'Podría mejorar',          'El producto llegó bien pero el rendimiento no es el que esperaba.'),
  (2, 2, 'Poco satisfecho',         'Le falta potencia para lo que lo necesitaba.')
),
recibidos AS (
    SELECT DISTINCT ON (p.usuario_id, i.producto_id)
           p.usuario_id, i.producto_id, p.id AS pedido_id,
           -- Distribución determinística: mayoría 5 y 4, algunas 3 y 2.
           CASE ((p.id * 7 + i.producto_id * 3) % 10)
               WHEN 0 THEN 2 WHEN 1 THEN 3 WHEN 2 THEN 4 WHEN 3 THEN 4 WHEN 4 THEN 4
               ELSE 5 END AS calificacion
    FROM pedidos p
    JOIN pedido_items i ON i.pedido_id = p.id
    WHERE p.estado = 'recibido'
    ORDER BY p.usuario_id, i.producto_id, p.id
)
INSERT INTO resenas (usuario_id, producto_id, calificacion, titulo, comentario, created_at)
SELECT r.usuario_id, r.producto_id, r.calificacion, c.titulo, c.comentario,
       LEAST(now(), (SELECT max(h.created_at) FROM pedido_estados_historial h WHERE h.pedido_id = r.pedido_id)
                    + make_interval(days => 1 + (r.producto_id % 4)::int))
FROM recibidos r
JOIN comentarios c ON c.calificacion = r.calificacion AND c.idx = (r.usuario_id + r.producto_id) % 3
WHERE (r.usuario_id * 13 + r.producto_id) % 5 <> 0;   -- ~20 % no deja reseña
