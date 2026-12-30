# Stock Pollería — Granja LH

Sistema web de stock, pedidos, reparto y caja para una distribuidora de pollo con local físico y 3 repartos.

- **Repo:** https://github.com/jivalentini/Stock-Polleria-Granja-LH
- **Supabase project ref:** `fgtnfhcwpktlslzicnpr`
- **Supabase URL:** `https://fgtnfhcwpktlslzicnpr.supabase.co`

---

## 1. Requisitos (relevados con el cliente)

Orden = prioridad.

1. **Concurrencia de pedidos:** varios usuarios cargando pedidos al mismo tiempo sin que se pierdan ni se asignen a otro cliente.
2. **Página pública para clientes:** catálogo con producto, stock (hay / no hay), precio y cantidad; datos del cliente: nombre, apellido, dirección, teléfono.
3. **Mercado Pago por reparto:** control separado de cobros por reparto para facilitar búsquedas.
4. **Multiusuario:** un usuario por reparto (+ admin + caja local).
5. **Descuento automático de stock** al confirmar un pedido.
6. **Cierre de caja del local**, con stock consistente (cada venta descuenta stock).
7. **Aviso de stock** al cargar un pedido (disponible / insuficiente).
8. **Vista del repartidor:** solo sus pedidos, con nombre, apellido, teléfono, dirección, productos y cantidades.
9. **Resumen mensual y estadísticas:** ventas por mes, comparación con meses anteriores, productos más vendidos, resultado positivo/negativo.
10. **Fiado / cuenta corriente:** lo que debe cada cliente, marcar pagos (parciales o totales).
11. **Caja / punto de venta del local:** atender al público, cargar productos, descontar stock, imprimir ticket.
12. **Ticketera térmica:** conectar más adelante (80 mm; falta marca/modelo).

> Pueden aparecer requisitos nuevos; agregarlos acá.

---

## 2. Arquitectura

| Pieza | Elección | Motivo |
|---|---|---|
| Base de datos, auth, realtime | **Supabase** (Postgres) | Transacciones reales, RLS por rol, Realtime para repartidores. Plan gratis. |
| Frontend | **React + Vite + TypeScript**, PWA | Instalable en el celular de los repartidores. |
| Hosting | **GitHub Pages** (rama `gh-pages`) por ahora; Cloudflare Pages más adelante | Sirve para mostrar la app mientras el repo sea público. |
| Dominio | Cloudflare (o NIC.ar si es `.com.ar`, con DNS en Cloudflare) | |
| Backups | **GitHub Action** diaria con `pg_dump` | El plan gratis de Supabase no tiene backups automáticos. |

### Una sola app, 4 vistas según rol

- **super administrador** (uno solo): todo lo del admin, más los backups.
- **admin:** productos, precios, stock, clientes, fiado, repartos, usuarios, estadísticas.
- **caja:** punto de venta del local, cierre de caja, ticket.
- **repartidor** (uno por reparto): sus pedidos en tiempo real, cambiar estado (entregado / cobrado).
- **cliente** (pública, sin login): catálogo + formulario de pedido.

### Reglas de diseño (no negociables)

- **El stock nunca se calcula ni se descuenta en el navegador.** Toda operación que toca stock es una función de Postgres (`rpc`) que corre en **una transacción**: bloquea las filas de producto (`SELECT ... FOR UPDATE` o `UPDATE ... WHERE stock >= cantidad`), valida, descuenta, registra el movimiento y crea el pedido/venta. Si algo falla, no se guarda nada.
- **Los precios se toman de la base**, nunca del cliente. La página pública llama a `crear_pedido_publico(...)`, que recalcula totales.
- **Cada movimiento de stock queda registrado** en `movimientos_stock` (ingreso, venta, pedido, ajuste, anulación) para auditar y reconstruir.
- **RLS activado en todas las tablas.** El repartidor solo ve pedidos de su reparto; el público solo puede leer el catálogo y ejecutar la función de pedido.
- La clave **anon/publishable** puede ir en el frontend. La **contraseña de la base** y la **service_role key** nunca se suben al repo.

---

## 3. Modelo de datos (borrador)

- `configuracion` — nombre del local, logo, datos del ticket (para poder clonar el sistema a otro cliente).
- `perfiles` — usuario (auth.users) → rol (`super_admin` | `admin` | `caja` | `repartidor`) y `reparto_id`.
- `repartos` — los 3 repartos (nombre, zona, cuenta/caja de Mercado Pago asociada).
- `categorias` — apartados de la lista (nombre, aclaración, orden).
- `productos` — nombre, unidad (kg / unidad), precio, stock actual, stock mínimo, activo, apartado, posición e imagen.
- `movimientos_stock` — producto, tipo, cantidad (+/-), referencia (pedido/venta), usuario, fecha.
- `clientes` — nombre, apellido, teléfono, dirección, reparto, saldo de fiado.
- `pedidos` + `pedido_items` — cliente, reparto, estado (`pendiente` → `preparado` → `en_reparto` → `entregado` / `cancelado`), forma de pago, total.
- `ventas_local` + `venta_items` — ventas en el mostrador.
- `cajas` — apertura/cierre de caja del local: monto inicial, totales por medio de pago, diferencia.
- `venta_pagos` — con qué se pagó cada venta (puede ser más de un medio).
- `salidas_caja` — efectivo que sale de la caja, con motivo.
- `consumos_internos` + `consumo_items` — productos que salen del stock sin venderse (roturas, diferencias).
- `pagos_fiado` — pagos de clientes contra su cuenta corriente.
- `pagos_fiado_detalle` — a qué deuda fue cada pago (pedido, venta del local o deuda cargada a mano).

Funciones previstas: `crear_pedido`, `crear_pedido_publico`, `cancelar_pedido` (devuelve stock), `registrar_venta_local`, `abrir_caja`, `cerrar_caja`, `registrar_pago_fiado`, `ajustar_stock`, vista `resumen_mensual`.

---

## 4. Ticketera

Orden de preferencia:
1. `window.print()` con CSS para 80 mm (ticketera instalada como impresora en la PC de caja). **Implementado.**
2. WebUSB / Web Serial con ESC/POS (sin diálogo, abre cajón; solo Chrome).
3. QZ Tray (puente local, más robusto).

---

## 5. Puesta en marcha

### Variables de entorno

Copiar `.env.example` a `.env.local` (**no se sube**).

```
VITE_SUPABASE_URL=https://fgtnfhcwpktlslzicnpr.supabase.co
VITE_SUPABASE_ANON_KEY=        # Supabase → Project Settings → API Keys (anon / publishable)
SUPABASE_DB_PASSWORD=          # solo CLI / migraciones / backups
```

Cadena de conexión (no commitear con la contraseña):
`postgresql://postgres:[PASSWORD]@db.fgtnfhcwpktlslzicnpr.supabase.co:5432/postgres`

### Pasos

```bash
git init && git remote add origin https://github.com/jivalentini/Stock-Polleria-Granja-LH.git
npm create vite@latest . -- --template react-ts
npm i @supabase/supabase-js react-router-dom
npx supabase init
npx supabase link --project-ref fgtnfhcwpktlslzicnpr
npx supabase db push          # aplica supabase/migrations/*
npm run dev
```

### Primer usuario (super administrador)

1. Supabase → Authentication → Users → *Add user* (email + contraseña). Desactivar el registro público (*Authentication → Sign In / Providers → Allow new users to sign up*: off).
2. En el SQL Editor:

```sql
insert into perfiles (id, nombre, rol)
select id, 'NOMBRE', 'super_admin' from auth.users where email = 'EMAIL_DEL_ADMIN';
```

El resto de los usuarios se crean igual en Authentication y se les asigna rol desde la app (Usuarios).

Hay un único super administrador y es el único que ve, descarga y restaura backups (lo controla la base, no solo el menú). Ese rol se asigna solo por SQL: un admin no puede dárselo ni modificar a quien lo tiene. Al restaurar un backup, quien restaura sigue siendo el super administrador aunque el archivo sea anterior a este rol.

### Decisiones tomadas en Fase 1

- El stock se descuenta **al crear el pedido** (también los de la web) y vuelve si se cancela. Así dos pedidos simultáneos nunca venden el mismo pollo.
- El cobro se registra **al entregar** (`marcar_entregado` con medio de pago). Si es `fiado`, suma a la deuda del cliente.
- Pedido web: si el teléfono ya existe se usa ese cliente sin pisar sus datos; si no, se crea. Queda con el reparto del cliente, o sin reparto para que lo asigne admin/caja. Máximo 3 pedidos web pendientes por teléfono.
- Productos y clientes se editan directo (RLS), pero las columnas `stock` y `saldo` solo cambian por funciones.
- Las tablas nuevas de futuras migraciones necesitan sus `grant` explícitos (la migración de RLS revoca los permisos por defecto de `anon`/`authenticated`).

### Caja del local

- Una sola caja abierta a la vez, con turno (mediodía o tarde / noche). Se puede vender desde más de una PC sobre la misma caja.
- El cajero no cambia precios ni hace descuentos. Una venta puede pagarse con varios medios; los pagos tienen que sumar el total que calcula la base.
- Efectivo esperado = inicial + ventas en efectivo + cobros de fiado en efectivo − salidas. El cajero ve la diferencia al cerrar.
- Con la caja abierta, el cajero puede anular ventas (con motivo) y salidas. Cerrada, no se toca más.
- **Consumo interno:** descuenta stock con un motivo y no suma plata. También se puede anular.
- El dinero de los pedidos **no entra en la caja**: se ve en *Cobros por reparto* (solo admin), por día de entrega. Si se entrega un pedido sin asignarle reparto, figura en un renglón aparte.
- **Fiado en *Cobros por reparto*:** cuando el cliente paga su cuenta, el monto pasa de *Fiado sin pagar* a *Fiado ya pagado* en el día y reparto del pedido. No se suman a lo cobrado al entregar; los pagos en efectivo con la caja abierta cuentan en la caja del local.
- **Qué se paga:** al registrar un pago se elige una o más deudas (`p_deudas`). Los pagos anteriores a esto, los que no indican deuda y lo pagado de una venta que se anula van a la deuda más vieja.
- **Ticket opcional (no fiscal):** la venta se cobra igual que siempre y no imprime nada; si lo piden, *Imprimir ticket* aparece junto al aviso de venta registrada, y se puede reimprimir desde *Ventas del turno* o desde un cierre. Papel de 80 mm con `window.print()`. Nombre del local y textos: Caja → *Datos del ticket* (solo admin).
- Mercado Pago se marca a mano hasta tener la integración.

### Apartados, imágenes y lista de precios

- Los productos se agrupan por apartado (`categorias`) en la página de encargos, la lista de precios, la caja y *Productos y stock*. Lo que no tiene apartado aparece en "Otros".
- La página pública tiene dos vistas: *Hacer un encargo* y *Lista de precios*. Logo, teléfono (también para WhatsApp) y dirección salen de `configuracion`; un `logo_url` sin `https://` es un archivo de `public/`.
- En la lista de precios, si todos los productos de un apartado se llaman `Columna - Fila` (p. ej. `Huevo N°1 - 3 maples`), se muestran como tabla.
- Imagen por producto: Productos y stock → *Imagen* (al lado de *Stock*, solo admin). Sin imagen se ve el logo suave. La app la achica a 800 px y la guarda en Supabase Storage (bucket `productos`, lectura pública, solo el admin sube y borra).
- `supabase/datos/granja-lh.sql` carga los apartados, precios y datos de contacto de Granja LH. Se corre una sola vez, después de las migraciones; los productos anteriores quedan inactivos.

### Publicar en GitHub Pages

```bash
npm run publicar
```

Compila con la subruta `/Stock-Polleria-Granja-LH/` en `dist-pages/` y sube solo lo compilado a la rama `gh-pages`. Toma la URL y la clave publishable de `.env.local`; la contraseña de la base no entra en la compilación. `404.html` es una copia de `index.html` para que recargar una ruta interna abra la app. `npm run dev` y `npm run build` siguen usando la raíz `/`.

### Backups (plan gratis de Supabase)

Solo el super administrador: **Backups** → *Descargar backup* baja a la PC un `.json` con todos los datos: productos con sus imágenes, stock y movimientos, clientes y fiado, pedidos, ventas, cajas, repartos, localidades, roles de usuario y configuración. **No** incluye las cuentas de Supabase Auth (emails y contraseñas).

*Restaurar* reemplaza **todos** los datos por los del archivo: pide escribir `RESTAURAR` y antes descarga automáticamente una copia del estado actual.

Para recuperar en un proyecto Supabase nuevo: aplicar las migraciones, crear el super administrador y su perfil (ver arriba), entrar a la app y restaurar. Los demás usuarios se vuelven a crear en Authentication y se les asigna rol.

### Secrets de GitHub (para backups)

Settings → Secrets and variables → Actions: `SUPABASE_DB_PASSWORD` (y la URL de conexión si hace falta).

---

## 6. Estructura prevista

```
supabase/
  migrations/        # SQL versionado: tablas, RLS, funciones
src/
  lib/supabase.ts
  auth/              # login + guard por rol
  pages/
    publico/         # catálogo y pedido del cliente
    admin/
    caja/
    repartidor/
  components/
.github/workflows/backup.yml
```

---

## 7. Roadmap

- [ ] **Fase 1 — Base:** migraciones (tablas, RLS, funciones de stock), auth con roles, ABM de productos y clientes.
  - [x] Migraciones en `supabase/migrations/` (probadas localmente con `supabase/tests/`, incluye prueba de 25 pedidos simultáneos).
  - [x] App React: login, guard por rol, ABM de productos (con ingreso/ajuste de stock), clientes, repartos y usuarios. Catálogo público de solo lectura.
  - [ ] Aplicar migraciones en Supabase (`supabase db push`) y crear el primer admin.
- [ ] **Fase 2 — Pedidos:** carga de pedidos con aviso de stock, vista repartidor en tiempo real, página pública.
  - [x] Página pública de encargos (`/`): stock disponible, precio, total (aproximado en productos por kilo), nombre, teléfono, dirección y localidad. Descuenta stock al enviarse. El reparto lo asigna el local, salvo que la localidad tenga reparto automático (Repartos y localidades).
  - [x] Backups manuales desde la app (descargar / restaurar), solo para el super administrador.
  - [x] Apartado Pedidos (admin y caja): encargos web y pedidos del local en tiempo real, asignar reparto, preparado / en reparto / entregado con medio de pago, cancelar (devuelve stock). Alta de pedido con aviso de stock en vivo.
  - [x] Vista del repartidor: solo sus pedidos en tiempo real, WhatsApp y mapa, "Lo llevo" y entregado con medio de pago, resumen de cobros del día.
  - [x] Botón en el menú para abrir y copiar el enlace de la página de encargos.
  - [x] Apartados, imagen por producto, lista de precios, logo y WhatsApp en la página pública.
- [ ] **Fase 3 — Local:** punto de venta, apertura/cierre de caja, ticket por `window.print()`.
  - [x] Caja: abrir y cerrar por turno, vender con pago combinado y vuelto, anular ventas, salidas de efectivo, consumo interno y cierres anteriores.
  - [x] Cobros por reparto y por día (admin).
  - [x] Ticket opcional de 80 mm, no fiscal.
  - [ ] Probar el ticket en la ticketera real y definir si necesitan factura de ARCA.
- [ ] **Fase 4 — Cuentas:** fiado y pagos.
  - [x] Cuenta corriente por cliente (Clientes → Cuenta): sumar deuda a mano con motivo, registrar pagos parciales o totales, historial con saldo.
  - [x] Elegir qué deuda se paga al registrar un pago; el fiado de *Cobros por reparto* baja al pagarse.
- [ ] **Fase 5 — Reportes:** resumen mensual y estadísticas.
- [ ] **Fase 6 — Integraciones:** Mercado Pago por reparto, ticketera directa, backups automáticos, dominio.
