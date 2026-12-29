-- =====================================================================
-- Fase 1 — Roles y Row Level Security
-- Regla: las tablas se leen con RLS; las escrituras que tocan stock,
-- saldos, pedidos, ventas o caja solo se hacen por funciones (rpc).
-- =====================================================================

-- ---------- helpers de rol ----------
create or replace function public.rol_actual()
returns public.rol_usuario
language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid() and activo
$$;

create or replace function public.reparto_actual()
returns bigint
language sql stable security definer set search_path = public as $$
  select reparto_id from public.perfiles where id = auth.uid() and activo
$$;

create or replace function public.es_admin()
returns boolean language sql stable as $$
  select coalesce(public.rol_actual() = 'admin', false)
$$;

create or replace function public.es_staff_local()   -- admin o caja
returns boolean language sql stable as $$
  select coalesce(public.rol_actual() in ('admin', 'caja'), false)
$$;

revoke execute on function public.rol_actual(), public.reparto_actual(),
                           public.es_admin(), public.es_staff_local() from public, anon;
grant  execute on function public.rol_actual(), public.reparto_actual(),
                           public.es_admin(), public.es_staff_local() to authenticated;

-- ---------- RLS en todas las tablas ----------
alter table public.configuracion     enable row level security;
alter table public.repartos          enable row level security;
alter table public.perfiles          enable row level security;
alter table public.productos         enable row level security;
alter table public.clientes          enable row level security;
alter table public.pedidos           enable row level security;
alter table public.pedido_items      enable row level security;
alter table public.cajas             enable row level security;
alter table public.ventas_local      enable row level security;
alter table public.venta_items       enable row level security;
alter table public.pagos_fiado       enable row level security;
alter table public.movimientos_stock enable row level security;

-- ---------- privilegios de tabla ----------
-- Partimos de cero: el público (anon) no toca tablas directamente;
-- usa catalogo_publico() y crear_pedido_publico().
revoke all on all tables in schema public from anon, authenticated;

grant select on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Escrituras directas permitidas (además filtradas por RLS = solo admin / caja).
-- Columnas sensibles (stock, saldo) quedan fuera: solo se cambian por funciones.
grant update (nombre_local, logo_url, direccion, telefono, cuit, ticket_encabezado,
              ticket_pie, pedidos_web_activos, max_items_pedido_web)
  on public.configuracion to authenticated;

grant insert, update, delete on public.repartos to authenticated;
grant insert, update, delete on public.perfiles to authenticated;

grant insert (nombre, descripcion, unidad, precio, stock_minimo, activo, visible_web),
      update (nombre, descripcion, unidad, precio, stock_minimo, activo, visible_web)
  on public.productos to authenticated;

grant insert (nombre, apellido, telefono, direccion, reparto_id, notas, activo),
      update (nombre, apellido, telefono, direccion, reparto_id, notas, activo)
  on public.clientes to authenticated;

-- pedidos, items, cajas, ventas, pagos y movimientos: sin escritura directa.

-- ---------- políticas ----------
-- configuracion
create policy configuracion_select on public.configuracion
  for select to authenticated using (true);
create policy configuracion_update on public.configuracion
  for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- repartos
create policy repartos_select on public.repartos
  for select to authenticated using (public.rol_actual() is not null);
create policy repartos_admin on public.repartos
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- perfiles: cada uno ve el suyo; admin ve y gestiona todos
create policy perfiles_select on public.perfiles
  for select to authenticated using (id = auth.uid() or public.es_admin());
create policy perfiles_admin on public.perfiles
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- productos: todo el personal lee; admin gestiona
create policy productos_select on public.productos
  for select to authenticated using (public.rol_actual() is not null);
create policy productos_insert on public.productos
  for insert to authenticated with check (public.es_admin());
create policy productos_update on public.productos
  for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- clientes: admin y caja todos; repartidor solo los de su reparto
create policy clientes_select on public.clientes
  for select to authenticated using (
    public.es_staff_local()
    or (public.rol_actual() = 'repartidor' and reparto_id = public.reparto_actual())
  );
create policy clientes_insert on public.clientes
  for insert to authenticated with check (public.es_staff_local());
create policy clientes_update on public.clientes
  for update to authenticated using (public.es_staff_local()) with check (public.es_staff_local());

-- pedidos: admin y caja todos; repartidor solo los de su reparto
create policy pedidos_select on public.pedidos
  for select to authenticated using (
    public.es_staff_local()
    or (public.rol_actual() = 'repartidor' and reparto_id = public.reparto_actual())
  );

create policy pedido_items_select on public.pedido_items
  for select to authenticated using (
    exists (select 1 from public.pedidos p where p.id = pedido_id)   -- hereda RLS de pedidos
  );

-- local
create policy cajas_select on public.cajas
  for select to authenticated using (public.es_staff_local());
create policy ventas_local_select on public.ventas_local
  for select to authenticated using (public.es_staff_local());
create policy venta_items_select on public.venta_items
  for select to authenticated using (public.es_staff_local());
create policy pagos_fiado_select on public.pagos_fiado
  for select to authenticated using (public.es_staff_local());
create policy movimientos_stock_select on public.movimientos_stock
  for select to authenticated using (public.es_staff_local());

-- ---------- Realtime: el repartidor recibe sus pedidos al instante ----------
-- (Realtime respeta RLS, así que cada repartidor solo recibe los suyos)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.pedidos;
  end if;
end $$;
