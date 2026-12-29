-- =====================================================================
-- Fase 1 — Esquema base: tipos, tablas e índices
-- Stock y precios viven acá. Ninguna escritura de stock se hace desde
-- el frontend: ver 20261221000300_funciones_stock.sql
-- =====================================================================

-- ---------- Tipos ----------
create type public.rol_usuario     as enum ('admin', 'caja', 'repartidor');
create type public.unidad_medida   as enum ('kg', 'unidad');
create type public.estado_pedido   as enum ('pendiente', 'preparado', 'en_reparto', 'entregado', 'cancelado');
create type public.origen_pedido   as enum ('interno', 'web');
create type public.medio_pago      as enum ('efectivo', 'mercado_pago', 'transferencia', 'fiado', 'otro');
create type public.tipo_movimiento as enum ('ingreso', 'ajuste', 'pedido', 'venta_local', 'anulacion');
create type public.estado_caja     as enum ('abierta', 'cerrada');

-- ---------- updated_at genérico ----------
create or replace function public.tg_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- configuracion (una sola fila; permite clonar el sistema a otro cliente) ----------
create table public.configuracion (
  id                    smallint primary key default 1 check (id = 1),
  nombre_local          text not null default 'Mi Pollería',
  logo_url              text,
  direccion             text,
  telefono              text,
  cuit                  text,
  ticket_encabezado     text,
  ticket_pie            text default '¡Gracias por su compra!',
  pedidos_web_activos   boolean not null default true,
  max_items_pedido_web  integer not null default 30 check (max_items_pedido_web > 0),
  updated_at            timestamptz not null default now()
);
insert into public.configuracion (id) values (1);
create trigger configuracion_updated_at before update on public.configuracion
  for each row execute function public.tg_set_updated_at();

-- ---------- repartos ----------
create table public.repartos (
  id           bigint generated always as identity primary key,
  nombre       text not null unique,
  zona         text,
  mp_caja_id   text,          -- caja / QR de Mercado Pago asociada (Fase 6)
  activo       boolean not null default true,
  created_at   timestamptz not null default now()
);

-- ---------- perfiles (auth.users -> rol) ----------
create table public.perfiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  nombre      text not null,
  rol         public.rol_usuario not null,
  reparto_id  bigint references public.repartos (id),
  activo      boolean not null default true,
  created_at  timestamptz not null default now(),
  constraint repartidor_con_reparto check (rol <> 'repartidor' or reparto_id is not null)
);
create index perfiles_reparto_idx on public.perfiles (reparto_id);

-- ---------- productos ----------
create table public.productos (
  id            bigint generated always as identity primary key,
  nombre        text not null,
  descripcion   text,
  unidad        public.unidad_medida not null default 'kg',
  precio        numeric(12,2) not null check (precio >= 0),
  stock         numeric(12,3) not null default 0 check (stock >= 0),
  stock_minimo  numeric(12,3) not null default 0 check (stock_minimo >= 0),
  activo        boolean not null default true,
  visible_web   boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index productos_nombre_uq on public.productos (lower(nombre));
create trigger productos_updated_at before update on public.productos
  for each row execute function public.tg_set_updated_at();

-- ---------- clientes ----------
create table public.clientes (
  id           bigint generated always as identity primary key,
  nombre       text not null,
  apellido     text not null default '',
  telefono     text,
  direccion    text,
  reparto_id   bigint references public.repartos (id),
  saldo        numeric(12,2) not null default 0,   -- > 0 = el cliente debe (fiado)
  notas        text,
  activo       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index clientes_telefono_idx on public.clientes (telefono);
create index clientes_reparto_idx  on public.clientes (reparto_id);
create index clientes_busqueda_idx on public.clientes (lower(apellido), lower(nombre));
create trigger clientes_updated_at before update on public.clientes
  for each row execute function public.tg_set_updated_at();

-- ---------- pedidos ----------
create table public.pedidos (
  id                 bigint generated always as identity primary key,
  cliente_id         bigint not null references public.clientes (id),
  reparto_id         bigint references public.repartos (id),     -- null = sin asignar (p.ej. web)
  estado             public.estado_pedido not null default 'pendiente',
  origen             public.origen_pedido not null default 'interno',
  medio_pago         public.medio_pago,                           -- se fija al entregar/cobrar
  cobrado            boolean not null default false,
  total              numeric(12,2) not null default 0 check (total >= 0),
  -- datos de entrega "congelados" al momento del pedido
  entrega_nombre     text not null,
  entrega_telefono   text,
  entrega_direccion  text,
  notas              text,
  creado_por         uuid references auth.users (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  entregado_at       timestamptz,
  cancelado_at       timestamptz,
  cancelado_motivo   text
);
create index pedidos_reparto_estado_idx on public.pedidos (reparto_id, estado);
create index pedidos_cliente_idx        on public.pedidos (cliente_id);
create index pedidos_created_idx        on public.pedidos (created_at);
create trigger pedidos_updated_at before update on public.pedidos
  for each row execute function public.tg_set_updated_at();

create table public.pedido_items (
  id               bigint generated always as identity primary key,
  pedido_id        bigint not null references public.pedidos (id) on delete cascade,
  producto_id      bigint not null references public.productos (id),
  cantidad         numeric(12,3) not null check (cantidad > 0),
  precio_unitario  numeric(12,2) not null check (precio_unitario >= 0),
  subtotal         numeric(12,2) not null check (subtotal >= 0)
);
create index pedido_items_pedido_idx   on public.pedido_items (pedido_id);
create index pedido_items_producto_idx on public.pedido_items (producto_id);

-- ---------- caja del local ----------
create table public.cajas (
  id                     bigint generated always as identity primary key,
  estado                 public.estado_caja not null default 'abierta',
  monto_inicial          numeric(12,2) not null default 0 check (monto_inicial >= 0),
  abierta_por            uuid references auth.users (id),
  abierta_at             timestamptz not null default now(),
  cerrada_por            uuid references auth.users (id),
  cerrada_at             timestamptz,
  total_efectivo         numeric(12,2),
  total_mercado_pago     numeric(12,2),
  total_transferencia    numeric(12,2),
  total_fiado            numeric(12,2),
  total_otro             numeric(12,2),
  cobros_fiado_efectivo  numeric(12,2),
  efectivo_esperado      numeric(12,2),
  efectivo_contado       numeric(12,2),
  diferencia             numeric(12,2),
  notas                  text
);
-- Solo puede haber una caja abierta a la vez
create unique index cajas_una_abierta_uq on public.cajas ((true)) where estado = 'abierta';

-- ---------- ventas del mostrador ----------
create table public.ventas_local (
  id            bigint generated always as identity primary key,
  caja_id       bigint not null references public.cajas (id),
  cliente_id    bigint references public.clientes (id),          -- obligatorio si es fiado
  medio_pago    public.medio_pago not null,
  total         numeric(12,2) not null check (total >= 0),
  anulada       boolean not null default false,
  anulada_at    timestamptz,
  anulada_motivo text,
  creado_por    uuid references auth.users (id),
  created_at    timestamptz not null default now(),
  constraint fiado_con_cliente check (medio_pago <> 'fiado' or cliente_id is not null)
);
create index ventas_local_caja_idx    on public.ventas_local (caja_id);
create index ventas_local_created_idx on public.ventas_local (created_at);

create table public.venta_items (
  id               bigint generated always as identity primary key,
  venta_id         bigint not null references public.ventas_local (id) on delete cascade,
  producto_id      bigint not null references public.productos (id),
  cantidad         numeric(12,3) not null check (cantidad > 0),
  precio_unitario  numeric(12,2) not null check (precio_unitario >= 0),
  subtotal         numeric(12,2) not null check (subtotal >= 0)
);
create index venta_items_venta_idx    on public.venta_items (venta_id);
create index venta_items_producto_idx on public.venta_items (producto_id);

-- ---------- fiado ----------
create table public.pagos_fiado (
  id          bigint generated always as identity primary key,
  cliente_id  bigint not null references public.clientes (id),
  monto       numeric(12,2) not null check (monto > 0),
  medio_pago  public.medio_pago not null check (medio_pago <> 'fiado'),
  caja_id     bigint references public.cajas (id),
  nota        text,
  usuario_id  uuid references auth.users (id),
  created_at  timestamptz not null default now()
);
create index pagos_fiado_cliente_idx on public.pagos_fiado (cliente_id);

-- ---------- auditoría de stock ----------
create table public.movimientos_stock (
  id                bigint generated always as identity primary key,
  producto_id       bigint not null references public.productos (id),
  tipo              public.tipo_movimiento not null,
  cantidad          numeric(12,3) not null check (cantidad <> 0),   -- + entra, - sale
  stock_resultante  numeric(12,3) not null,
  pedido_id         bigint references public.pedidos (id),
  venta_id          bigint references public.ventas_local (id),
  motivo            text,
  usuario_id        uuid references auth.users (id),
  created_at        timestamptz not null default now()
);
create index movimientos_stock_producto_idx on public.movimientos_stock (producto_id, created_at);
create index movimientos_stock_pedido_idx   on public.movimientos_stock (pedido_id);
create index movimientos_stock_venta_idx    on public.movimientos_stock (venta_id);
