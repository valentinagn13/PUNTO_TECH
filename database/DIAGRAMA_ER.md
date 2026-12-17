# Punto Tech · Diagrama entidad-relación

Esquema `tienda` en PostgreSQL. (GitHub y VS Code, con la extensión *Markdown Preview Mermaid Support*, dibujan este diagrama.)

```mermaid
erDiagram
    usuarios ||--o{ sesiones : "inicia"
    usuarios ||--o{ direcciones : "tiene"
    usuarios ||--o{ pedidos : "realiza"
    usuarios ||--o{ resenas : "escribe"
    usuarios ||--o{ carrito_items : "guarda en carrito"
    usuarios ||--o{ favoritos : "marca"
    usuarios |o--o{ pedido_estados_historial : "cambia estado"

    categorias |o--o{ categorias : "subcategoría de"
    categorias ||--o{ productos : "agrupa"
    marcas ||--o{ productos : "fabrica"

    productos ||--o{ producto_imagenes : "tiene"
    productos ||--o{ ofertas : "tiene"
    productos ||--o{ pedido_items : "se vende en"
    productos ||--o{ resenas : "recibe"
    productos ||--o{ carrito_items : "está en"
    productos ||--o{ favoritos : "es favorito"

    pedidos ||--|{ pedido_items : "contiene"
    pedidos ||--|{ pedido_estados_historial : "registra"
    pedidos ||--o{ pagos : "se paga con"
    direcciones |o--o{ pedidos : "se envía a"
    cupones |o--o{ pedidos : "aplica a"
    ofertas |o--o{ pedido_items : "precio aplicado"

    usuarios {
        bigint id PK
        citext username UK
        citext email UK
        text password_hash "solo bcrypt/argon2"
        varchar nombre
        varchar apellido
        varchar telefono
        rol_usuario rol "cliente | admin"
        boolean activo
        timestamptz ultimo_login
    }
    sesiones {
        bigint id PK
        bigint usuario_id FK
        char token_hash UK "SHA-256 del refresh token"
        timestamptz expira_en
        timestamptz revocada_en
    }
    configuracion {
        varchar clave PK "costo_envio = 15000"
        jsonb valor
    }
    direcciones {
        bigint id PK
        bigint usuario_id FK
        varchar alias
        varchar destinatario
        varchar departamento
        varchar ciudad
        varchar direccion
        varchar barrio
        varchar telefono
        varchar indicaciones
        boolean es_principal "máx. 1 por usuario"
    }
    categorias {
        bigint id PK
        bigint padre_id FK "NULL = principal"
        varchar nombre
        varchar slug UK
        varchar icono
        smallint orden
        boolean destacada
        boolean activa
    }
    marcas {
        bigint id PK
        varchar nombre UK
        varchar slug UK
    }
    productos {
        bigint id PK
        varchar sku UK
        varchar nombre
        varchar slug UK
        bigint categoria_id FK
        bigint marca_id FK
        numeric precio "COP, original"
        integer stock "CHECK >= 0"
        smallint stock_bajo_umbral
        jsonb especificaciones
        boolean activo
        boolean destacado
        integer unidades_vendidas
        varchar meta_titulo "SEO"
        varchar meta_descripcion "SEO"
        tsvector busqueda
    }
    producto_imagenes {
        bigint id PK
        bigint producto_id FK
        text url
        varchar texto_alt
        smallint orden "UK por producto"
        boolean es_principal "máx. 1 por producto"
    }
    ofertas {
        bigint id PK
        bigint producto_id FK
        tipo_oferta tipo "porcentaje | precio_especial"
        numeric valor
        timestamptz inicio
        timestamptz fin
        varchar etiqueta
        boolean es_oferta_del_dia
        boolean activa "sin solapes por producto"
    }
    carrito_items {
        bigint usuario_id PK, FK
        bigint producto_id PK, FK
        integer cantidad "1..99"
    }
    favoritos {
        bigint usuario_id PK, FK
        bigint producto_id PK, FK
    }
    cupones {
        bigint id PK
        citext codigo UK
        tipo_cupon tipo "porcentaje | monto_fijo"
        numeric valor
        numeric monto_minimo
        numeric descuento_maximo
        timestamptz inicio
        timestamptz fin
        integer usos_maximos
        integer usos_por_usuario
    }
    pedidos {
        bigint id PK
        varchar codigo UK "PT-001001"
        bigint usuario_id FK
        estado_pedido estado
        metodo_pago metodo_pago
        bigint direccion_id FK
        varchar envio_ciudad "copia de la dirección"
        numeric subtotal
        numeric descuento
        numeric costo_envio
        numeric total "= subtotal - descuento + envío"
        bigint cupon_id FK
    }
    pedido_items {
        bigint id PK
        bigint pedido_id FK
        bigint producto_id FK
        varchar nombre_producto "copia"
        integer cantidad
        numeric precio_original
        numeric precio_unitario "precio al comprar"
        numeric subtotal "generado"
        bigint oferta_id FK
    }
    pedido_estados_historial {
        bigint id PK
        bigint pedido_id FK
        estado_pedido estado_anterior
        estado_pedido estado_nuevo
        varchar nota
        bigint cambiado_por FK
        timestamptz created_at
    }
    pagos {
        bigint id PK
        bigint pedido_id FK
        metodo_pago metodo
        estado_pago estado
        numeric monto
        varchar proveedor "pasarela futura"
        varchar referencia_externa UK
        jsonb respuesta_proveedor
    }
    resenas {
        bigint id PK
        bigint usuario_id FK "UK con producto_id"
        bigint producto_id FK
        smallint calificacion "1..5"
        varchar titulo
        text comentario
    }
```

Todas las tablas tienen además `created_at` y `updated_at`.

## Ciclo de vida de un pedido

```mermaid
stateDiagram-v2
    [*] --> pendiente : crear_pedido() descuenta stock
    pendiente --> confirmado
    pendiente --> cancelado
    confirmado --> en_camino
    confirmado --> cancelado
    en_camino --> recibido : pago contra entrega aprobado
    en_camino --> cancelado
    cancelado --> [*] : stock restituido, pago anulado
    recibido --> [*] : el cliente ya puede reseñar
```

## Vistas

| Vista | Uso |
|---|---|
| `v_catalogo` | Productos visibles con marca, categoría, imagen principal, oferta vigente, `precio_final`, `porcentaje_descuento`, `estado_stock` (`disponible` / `poco_stock` / `agotado`) y calificación promedio. |
| `v_producto_calificaciones` | Promedio, total y distribución de estrellas por producto. |
| `v_pedidos_resumen` | Lista de "Mis pedidos" con unidades y fecha del último cambio de estado. |
