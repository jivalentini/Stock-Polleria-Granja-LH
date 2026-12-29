-- =====================================================================
-- Fase 3 — Caja del local
-- Pago combinado, turnos, salidas de efectivo, consumo interno (roturas,
-- diferencias) y cobros por reparto y por día.
-- =====================================================================

alter type public.tipo_movimiento add value if not exists 'consumo_interno';

-- ---------- tablas ----------
-- Las columnas nuevas en tablas existentes admiten null para poder restaurar backups anteriores.
alter table public.cajas
  add column turno         text check (turno in ('mediodia', 'tarde')),
  add column total_salidas numeric(12,2);

-- Una venta puede pagarse con varios medios: el detalle vive en venta_pagos.
-- ventas_local.medio_pago queda con el medio si fue uno solo, o null si fue combinado.
alter table public.ventas_local
  alter column medio_pago drop not null,
  add column clave uuid unique;   -- la manda la app: si se corta internet y reintenta, no se duplica la venta

create table public.venta_pagos (
  id          bigint generated always as identity primary key,
  venta_id    bigint not null references public.ventas_local (id) on delete cascade,
  medio_pago  public.medio_pago not null,
  monto       numeric(12,2) not null check (monto >= 0),
  unique (venta_id, medio_pago)
);

insert into public.venta_pagos (venta_id, medio_pago, monto)
select id, medio_pago, total from public.ventas_local where medio_pago is not null;

create table public.salidas_caja (
  id              bigint generated always as identity primary key,
  caja_id         bigint not null references public.cajas (id),
  monto           numeric(12,2) not null check (monto > 0),
  motivo          text not null,
  anulada         boolean not null default false,
  anulada_at      timestamptz,
  usuario_id      uuid references auth.users (id),
  created_at      timestamptz not null default now()
);
create index salidas_caja_caja_idx on public.salidas_caja (caja_id);

create table public.consumos_internos (
  id              bigint generated always as identity primary key,
  caja_id         bigint references public.cajas (id),       -- null si no había caja abierta
  motivo          text not null,
  total           numeric(12,2) not null default 0,          -- a precio de venta, solo informativo
  anulado         boolean not null default false,
  anulado_at      timestamptz,
  usuario_id      uuid references auth.users (id),
  created_at      timestamptz not null default now()
);
create index consumos_internos_caja_idx    on public.consumos_internos (caja_id);
create index consumos_internos_created_idx on public.consumos_internos (created_at);

create table public.consumo_items (
  id               bigint generated always as identity primary key,
  consumo_id       bigint not null references public.consumos_internos (id) on delete cascade,
  producto_id      bigint not null references public.productos (id),
  cantidad         numeric(12,3) not null check (cantidad > 0),
  precio_unitario  numeric(12,2) not null,
  subtotal         numeric(12,2) not null
);
create index consumo_items_consumo_idx  on public.consumo_items (consumo_id);
create index consumo_items_producto_idx on public.consumo_items (producto_id);

alter table public.movimientos_stock
  add column consumo_id bigint references public.consumos_internos (id);
create index movimientos_stock_consumo_idx on public.movimientos_stock (consumo_id);

-- ---------- RLS: el personal del local lee; se escribe solo por funciones ----------
alter table public.venta_pagos       enable row level security;
alter table public.salidas_caja      enable row level security;
alter table public.consumos_internos enable row level security;
alter table public.consumo_items     enable row level security;

revoke all on public.venta_pagos, public.salidas_caja, public.consumos_internos, public.consumo_items
  from anon, authenticated;
grant select on public.venta_pagos, public.salidas_caja, public.consumos_internos, public.consumo_items
  to authenticated;

create policy venta_pagos_select on public.venta_pagos
  for select to authenticated using (public.es_staff_local());
create policy salidas_caja_select on public.salidas_caja
  for select to authenticated using (public.es_staff_local());
create policy consumos_internos_select on public.consumos_internos
  for select to authenticated using (public.es_staff_local());
create policy consumo_items_select on public.consumo_items
  for select to authenticated using (public.es_staff_local());

-- =====================================================================
-- Apertura, totales y cierre
-- =====================================================================
drop function public.abrir_caja(numeric);
create function public.abrir_caja(p_monto_inicial numeric, p_turno text)
returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform public._requerir_rol('admin', 'caja');
  if p_monto_inicial is null or p_monto_inicial < 0 then
    perform public._error('Indicá con cuánto efectivo abre la caja.');
  end if;
  if p_turno is null or p_turno not in ('mediodia', 'tarde') then
    perform public._error('Elegí el turno.');
  end if;
  insert into public.cajas (monto_inicial, turno, abierta_por)
  values (round(p_monto_inicial, 2), p_turno, auth.uid())
  returning id into v_id;
  return v_id;
exception when unique_violation then
  perform public._error('Ya hay una caja abierta.');
end $$;

-- Totales de una caja calculados desde sus movimientos. La usan la pantalla y cerrar_caja,
-- así lo que ve el cajero y lo que se guarda en el cierre salen de la misma cuenta.
create function public._totales_caja(p_caja_id bigint)
returns table (ventas bigint, efectivo numeric, mercado_pago numeric, transferencia numeric, fiado numeric,
               otro numeric, cobros_fiado_efectivo numeric, salidas numeric, efectivo_esperado numeric)
language sql stable set search_path = public as $$
  select v.ventas, v.efectivo, v.mp, v.transf, v.fiado, v.otro, f.efectivo, s.total,
         c.monto_inicial + v.efectivo + f.efectivo - s.total
  from public.cajas c,
  lateral (
    select
      count(distinct l.id) as ventas,
      coalesce(sum(p.monto) filter (where p.medio_pago = 'efectivo'), 0)      as efectivo,
      coalesce(sum(p.monto) filter (where p.medio_pago = 'mercado_pago'), 0)  as mp,
      coalesce(sum(p.monto) filter (where p.medio_pago = 'transferencia'), 0) as transf,
      coalesce(sum(p.monto) filter (where p.medio_pago = 'fiado'), 0)         as fiado,
      coalesce(sum(p.monto) filter (where p.medio_pago = 'otro'), 0)          as otro
    from public.ventas_local l join public.venta_pagos p on p.venta_id = l.id
    where l.caja_id = c.id and not l.anulada
  ) v,
  lateral (
    select coalesce(sum(monto), 0) as efectivo
    from public.pagos_fiado where caja_id = c.id and medio_pago = 'efectivo'
  ) f,
  lateral (
    select coalesce(sum(monto), 0) as total
    from public.salidas_caja where caja_id = c.id and not anulada
  ) s
  where c.id = p_caja_id
$$;

create function public.resumen_caja(p_caja_id bigint)
returns table (ventas bigint, efectivo numeric, mercado_pago numeric, transferencia numeric, fiado numeric,
               otro numeric, cobros_fiado_efectivo numeric, salidas numeric, efectivo_esperado numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._requerir_rol('admin', 'caja');
  return query select * from public._totales_caja(p_caja_id);
end $$;

create or replace function public.cerrar_caja(p_efectivo_contado numeric, p_notas text default null)
returns public.cajas
language plpgsql security definer set search_path = public as $$
declare
  v_caja public.cajas%rowtype;
begin
  perform public._requerir_rol('admin', 'caja');
  if p_efectivo_contado is null or p_efectivo_contado < 0 then
    perform public._error('Indicá el efectivo contado.');
  end if;

  -- Espera a las ventas, salidas y cobros en curso (toman la caja "for share")
  select * into v_caja from public.cajas where estado = 'abierta' for update;
  if not found then
    perform public._error('No hay ninguna caja abierta.');
  end if;

  update public.cajas c set
    estado                = 'cerrada',
    cerrada_por           = auth.uid(),
    cerrada_at            = now(),
    total_efectivo        = t.efectivo,
    total_mercado_pago    = t.mercado_pago,
    total_transferencia   = t.transferencia,
    total_fiado           = t.fiado,
    total_otro            = t.otro,
    cobros_fiado_efectivo = t.cobros_fiado_efectivo,
    total_salidas         = t.salidas,
    efectivo_esperado     = t.efectivo_esperado,
    efectivo_contado      = round(p_efectivo_contado, 2),
    diferencia            = round(p_efectivo_contado, 2) - t.efectivo_esperado,
    notas                 = nullif(trim(p_notas), '')
  from public._totales_caja(v_caja.id) t
  where c.id = v_caja.id
  returning c.* into v_caja;

  return v_caja;
end $$;

-- =====================================================================
-- Ventas
-- =====================================================================
-- p_pagos: [{medio_pago, monto}, ...]. Tienen que sumar exactamente el total que calcula la base.
drop function public.registrar_venta_local(jsonb, public.medio_pago, bigint);
create function public.registrar_venta_local(
  p_items       jsonb,
  p_pagos       jsonb,
  p_cliente_id  bigint default null,
  p_clave       uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_caja    bigint;
  v_venta   public.ventas_local%rowtype;
  v_total   numeric;
  v_pagado  numeric;
  v_fiado   numeric;
begin
  perform public._requerir_rol('admin', 'caja');
  select id into v_caja from public.cajas where estado = 'abierta' for share;
  if v_caja is null then
    perform public._error('Abrí la caja antes de vender.');
  end if;

  if p_pagos is null or jsonb_typeof(p_pagos) <> 'array' or jsonb_array_length(p_pagos) = 0 then
    perform public._error('Indicá el medio de pago.');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_pagos) e
    where jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e->'monto') is distinct from 'number'
       or (e->>'monto')::numeric < 0
       or e->>'medio_pago' is null
       or not (e->>'medio_pago' = any (enum_range(null::public.medio_pago)::text[]))
  ) then
    perform public._error('Hay un pago con datos inválidos.');
  end if;

  if p_cliente_id is not null and not exists (select 1 from public.clientes where id = p_cliente_id and activo) then
    perform public._error('El cliente no existe o está inactivo.');
  end if;

  insert into public.ventas_local (caja_id, cliente_id, medio_pago, total, creado_por, clave)
  values (v_caja, p_cliente_id, null, 0, auth.uid(), p_clave)
  on conflict (clave) do nothing
  returning * into v_venta;
  if not found then
    -- reintento de una venta que ya se había guardado
    select * into v_venta from public.ventas_local where clave = p_clave;
    return jsonb_build_object('venta_id', v_venta.id, 'total', v_venta.total, 'caja_id', v_venta.caja_id, 'repetida', true);
  end if;

  v_total := public._descontar_items(p_items, 'venta_local', null, v_venta.id);

  insert into public.venta_pagos (venta_id, medio_pago, monto)
  select v_venta.id, (e->>'medio_pago')::public.medio_pago, sum(round((e->>'monto')::numeric, 2))
  from jsonb_array_elements(p_pagos) e
  group by 2
  having sum(round((e->>'monto')::numeric, 2)) > 0 or v_total = 0;

  select coalesce(sum(monto), 0), coalesce(sum(monto) filter (where medio_pago = 'fiado'), 0)
    into v_pagado, v_fiado
  from public.venta_pagos where venta_id = v_venta.id;

  if v_pagado <> v_total then
    perform public._error(format('Los pagos suman $%s y el total es $%s. Si cambió un precio, actualizá la pantalla.', v_pagado, v_total));
  end if;
  if v_fiado > 0 and p_cliente_id is null then
    perform public._error('Para vender fiado elegí el cliente.');
  end if;

  update public.ventas_local
  set total = v_total,
      medio_pago = (select min(medio_pago) from public.venta_pagos where venta_id = v_venta.id having count(*) = 1)
  where id = v_venta.id;

  if v_fiado > 0 then
    update public.clientes set saldo = saldo + v_fiado where id = p_cliente_id;
  end if;

  return jsonb_build_object('venta_id', v_venta.id, 'total', v_total, 'caja_id', v_caja);
end $$;

create or replace function public.anular_venta_local(p_venta_id bigint, p_motivo text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_venta public.ventas_local%rowtype;
  v_fiado numeric;
begin
  perform public._requerir_rol('admin', 'caja');
  if nullif(trim(p_motivo), '') is null then
    perform public._error('Indicá el motivo de la anulación.');
  end if;
  select * into v_venta from public.ventas_local where id = p_venta_id for update;
  if not found then
    perform public._error('La venta no existe.');
  end if;
  if v_venta.anulada then
    perform public._error('La venta ya está anulada.');
  end if;
  -- con la caja cerrada se descuadraría el cierre ya hecho
  perform 1 from public.cajas where id = v_venta.caja_id and estado = 'abierta' for share;
  if not found then
    perform public._error('La caja de esa venta ya está cerrada.');
  end if;

  update public.ventas_local
  set anulada = true, anulada_at = now(), anulada_motivo = trim(p_motivo)
  where id = p_venta_id;

  select coalesce(sum(monto), 0) into v_fiado
  from public.venta_pagos where venta_id = p_venta_id and medio_pago = 'fiado';
  if v_fiado > 0 then
    update public.clientes set saldo = saldo - v_fiado where id = v_venta.cliente_id;
  end if;

  perform public._devolver_items(null, p_venta_id, trim(p_motivo));
end $$;

-- =====================================================================
-- Salidas de efectivo
-- =====================================================================
create function public.registrar_salida_caja(p_monto numeric, p_motivo text)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_caja bigint;
  v_id   bigint;
begin
  perform public._requerir_rol('admin', 'caja');
  if p_monto is null or round(p_monto, 2) <= 0 then
    perform public._error('El monto debe ser mayor a cero.');
  end if;
  if nullif(trim(p_motivo), '') is null then
    perform public._error('Indicá para qué se saca la plata.');
  end if;
  select id into v_caja from public.cajas where estado = 'abierta' for share;
  if v_caja is null then
    perform public._error('No hay ninguna caja abierta.');
  end if;
  insert into public.salidas_caja (caja_id, monto, motivo, usuario_id)
  values (v_caja, round(p_monto, 2), trim(p_motivo), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create function public.anular_salida_caja(p_salida_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare v_salida public.salidas_caja%rowtype;
begin
  perform public._requerir_rol('admin', 'caja');
  select * into v_salida from public.salidas_caja where id = p_salida_id for update;
  if not found or v_salida.anulada then
    perform public._error('Esa salida no existe o ya está anulada.');
  end if;
  perform 1 from public.cajas where id = v_salida.caja_id and estado = 'abierta' for share;
  if not found then
    perform public._error('La caja de esa salida ya está cerrada.');
  end if;
  update public.salidas_caja set anulada = true, anulada_at = now() where id = p_salida_id;
end $$;

-- =====================================================================
-- Consumo interno: descuenta stock con un motivo, sin sumar plata a la caja
-- =====================================================================
create function public.registrar_consumo_interno(p_items jsonb, p_motivo text)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  r         record;
  v_prod    public.productos%rowtype;
  v_id      bigint;
  v_total   numeric(12,2) := 0;
  v_sub     numeric(12,2);
begin
  perform public._requerir_rol('admin', 'caja');
  if nullif(trim(p_motivo), '') is null then
    perform public._error('Indicá el motivo.');
  end if;

  insert into public.consumos_internos (caja_id, motivo, usuario_id)
  values ((select id from public.cajas where estado = 'abierta'), trim(p_motivo), auth.uid())
  returning id into v_id;

  for r in select * from public._normalizar_items(p_items) loop
    select * into v_prod from public.productos where id = r.producto_id for update;
    if not found then
      perform public._error(format('El producto %s no existe.', r.producto_id));
    end if;
    if v_prod.unidad = 'unidad' and r.cantidad <> trunc(r.cantidad) then
      perform public._error(format('%s se cuenta por unidad: la cantidad debe ser entera.', v_prod.nombre));
    end if;
    if v_prod.stock < r.cantidad then
      perform public._error(format('Stock insuficiente de %s: hay %s.', v_prod.nombre, trim_scale(v_prod.stock)));
    end if;

    update public.productos set stock = stock - r.cantidad where id = v_prod.id;
    v_sub   := round(r.cantidad * v_prod.precio, 2);
    v_total := v_total + v_sub;
    insert into public.consumo_items (consumo_id, producto_id, cantidad, precio_unitario, subtotal)
    values (v_id, v_prod.id, r.cantidad, v_prod.precio, v_sub);
    insert into public.movimientos_stock (producto_id, tipo, cantidad, stock_resultante, consumo_id, motivo, usuario_id)
    values (v_prod.id, 'consumo_interno', -r.cantidad, v_prod.stock - r.cantidad, v_id, trim(p_motivo), auth.uid());
  end loop;

  update public.consumos_internos set total = v_total where id = v_id;
  return v_id;
end $$;

create function public.anular_consumo_interno(p_consumo_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  r         record;
  v_consumo public.consumos_internos%rowtype;
  v_stock   numeric;
begin
  perform public._requerir_rol('admin', 'caja');
  select * into v_consumo from public.consumos_internos where id = p_consumo_id for update;
  if not found or v_consumo.anulado then
    perform public._error('Ese consumo no existe o ya está anulado.');
  end if;
  update public.consumos_internos set anulado = true, anulado_at = now() where id = p_consumo_id;

  for r in select producto_id, cantidad from public.consumo_items where consumo_id = p_consumo_id order by producto_id loop
    update public.productos set stock = stock + r.cantidad where id = r.producto_id returning stock into v_stock;
    insert into public.movimientos_stock (producto_id, tipo, cantidad, stock_resultante, consumo_id, motivo, usuario_id)
    values (r.producto_id, 'anulacion', r.cantidad, v_stock, p_consumo_id, 'Consumo interno anulado', auth.uid());
  end loop;
end $$;

-- =====================================================================
-- Cobros de cada reparto en un día (no entran en la caja del local)
-- reparto_id null = pedidos entregados sin asignarles un reparto (no debería pasar; se muestran para no perderlos).
-- =====================================================================
create function public.cobros_por_reparto(p_fecha date)
returns table (reparto_id bigint, nombre text, entregas bigint, efectivo numeric, mercado_pago numeric,
               transferencia numeric, fiado numeric, otro numeric, total numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  v_desde timestamptz := p_fecha::timestamp at time zone 'America/Argentina/Cordoba';
begin
  perform public._requerir_rol('admin');
  return query
  with p as (
    select x.reparto_id as rid, x.medio_pago as medio, x.total as monto
    from public.pedidos x
    where x.estado = 'entregado' and x.entregado_at >= v_desde and x.entregado_at < v_desde + interval '1 day'
  ), g as (
    select rid, count(*) as n,
      coalesce(sum(monto) filter (where medio = 'efectivo'), 0)      as ef,
      coalesce(sum(monto) filter (where medio = 'mercado_pago'), 0)  as mp,
      coalesce(sum(monto) filter (where medio = 'transferencia'), 0) as tr,
      coalesce(sum(monto) filter (where medio = 'fiado'), 0)         as fi,
      coalesce(sum(monto) filter (where medio = 'otro'), 0)          as ot,
      sum(monto) as tot
    from p group by rid
  )
  select r.id, r.nombre, coalesce(g.n, 0), coalesce(g.ef, 0), coalesce(g.mp, 0), coalesce(g.tr, 0),
         coalesce(g.fi, 0), coalesce(g.ot, 0), coalesce(g.tot, 0)
  from public.repartos r left join g on g.rid = r.id
  where r.activo or g.rid is not null
  union all
  select null, 'Sin reparto asignado', g.n, g.ef, g.mp, g.tr, g.fi, g.ot, g.tot
  from g where g.rid is null
  order by 1 nulls last;
end $$;
create index pedidos_entregado_idx on public.pedidos (entregado_at) where estado = 'entregado';

-- =====================================================================
-- Fiado: ajustes por el pago combinado
-- =====================================================================
create or replace function public.registrar_pago_fiado(
  p_cliente_id  bigint,
  p_monto       numeric,
  p_medio_pago  public.medio_pago,
  p_nota        text default null
) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_saldo numeric;
  v_caja  bigint;
begin
  perform public._requerir_rol('admin', 'caja');
  if p_monto is null or p_monto <= 0 then
    perform public._error('El monto debe ser mayor a cero.');
  end if;
  if p_medio_pago is null or p_medio_pago = 'fiado' then
    perform public._error('Medio de pago inválido.');
  end if;

  -- "for share": si justo se está cerrando la caja, el cobro no queda afuera del cierre.
  -- Se toma antes que el cliente, igual que en registrar_venta_local.
  select id into v_caja from public.cajas where estado = 'abierta' for share;

  select saldo into v_saldo from public.clientes where id = p_cliente_id for update;
  if not found then
    perform public._error('El cliente no existe.');
  end if;
  if round(p_monto, 2) > v_saldo then
    perform public._error(format('El pago supera la deuda del cliente (%s).', v_saldo));
  end if;

  insert into public.pagos_fiado (cliente_id, monto, medio_pago, caja_id, nota, usuario_id)
  values (p_cliente_id, round(p_monto, 2), p_medio_pago, v_caja, nullif(trim(p_nota), ''), auth.uid());

  update public.clientes set saldo = saldo - round(p_monto, 2)
  where id = p_cliente_id
  returning saldo into v_saldo;

  return v_saldo;
end $$;

create or replace function public.historial_cuenta(p_cliente_id bigint)
returns table (fecha timestamptz, concepto text, detalle text, debe numeric, haber numeric, saldo numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._requerir_rol('admin', 'caja');
  return query
  with movs as (
    select p.entregado_at as fecha, format('Pedido #%s', p.id) as concepto,
           'Entregado fiado'::text as detalle, p.total as debe, 0::numeric as haber
    from public.pedidos p
    where p.cliente_id = p_cliente_id and p.estado = 'entregado' and p.medio_pago = 'fiado'
    union all
    select v.created_at, format('Venta en el local #%s', v.id),
           case when vp.monto < v.total then 'Parte fiada' else 'Fiado' end, vp.monto, 0
    from public.ventas_local v join public.venta_pagos vp on vp.venta_id = v.id and vp.medio_pago = 'fiado'
    where v.cliente_id = p_cliente_id and not v.anulada
    union all
    select c.created_at, 'Deuda cargada a mano', c.motivo, c.monto, 0
    from public.cargos_fiado c
    where c.cliente_id = p_cliente_id
    union all
    select g.created_at, 'Pago', concat_ws(' · ', replace(g.medio_pago::text, '_', ' '), g.nota), 0, g.monto
    from public.pagos_fiado g
    where g.cliente_id = p_cliente_id
  )
  select m.fecha, m.concepto, m.detalle, m.debe, m.haber,
         sum(m.debe - m.haber) over (order by m.fecha, m.concepto rows unbounded preceding)
  from movs m
  order by m.fecha desc, m.concepto desc;
end $$;

-- =====================================================================
-- Backups: incluyen las tablas nuevas y aceptan archivos anteriores
-- =====================================================================
create or replace function public._tablas_backup()
returns text[] language sql immutable as $$
  select array['configuracion', 'repartos', 'localidades', 'perfiles', 'productos', 'clientes',
               'cajas', 'pedidos', 'pedido_items', 'ventas_local', 'venta_items', 'venta_pagos',
               'salidas_caja', 'consumos_internos', 'consumo_items',
               'pagos_fiado', 'cargos_fiado', 'movimientos_stock']
$$;

create or replace function public.restaurar_backup(p_backup jsonb, p_confirmacion text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t          text;
  v_datos    jsonb := p_backup->'datos';
  v_yo       public.perfiles%rowtype;
  v_conteo   jsonb := '{}';
  v_n        bigint;
begin
  perform public._requerir_rol('admin');
  if p_confirmacion is distinct from 'RESTAURAR' then
    perform public._error('Falta la confirmación.');
  end if;
  if p_backup->>'formato' is distinct from 'stock-polleria-backup' or jsonb_typeof(v_datos) <> 'object' then
    perform public._error('El archivo no es un backup de este sistema.');
  end if;
  if (p_backup->>'version')::int > 1 then
    perform public._error('El backup es de una versión más nueva del sistema.');
  end if;

  select * into v_yo from public.perfiles where id = auth.uid();

  execute 'truncate ' || (select string_agg(format('public.%I', x), ', ') from unnest(public._tablas_backup()) x)
       || ' restart identity';

  foreach t in array public._tablas_backup() loop
    if t = 'perfiles' then
      -- solo usuarios que existen en Auth de este proyecto
      insert into public.perfiles
      select r.* from jsonb_populate_recordset(null::public.perfiles, coalesce(v_datos->'perfiles', '[]')) r
      where exists (select 1 from auth.users u where u.id = r.id);
    else
      execute format(
        'insert into public.%1$I overriding system value
         select * from jsonb_populate_recordset(null::public.%1$I, $1)', t)
      using coalesce(v_datos->t, '[]');
    end if;
    get diagnostics v_n = row_count;
    v_conteo := v_conteo || jsonb_build_object(t, v_n);

    if t <> 'configuracion' and t <> 'perfiles' then
      execute format(
        'select setval(pg_get_serial_sequence(''public.%1$I'', ''id''),
                       coalesce((select max(id) from public.%1$I), 0) + 1, false)', t);
    end if;
  end loop;

  -- backups anteriores al pago combinado: el medio de pago estaba solo en la venta
  insert into public.venta_pagos (venta_id, medio_pago, monto)
  select v.id, v.medio_pago, v.total from public.ventas_local v
  where v.medio_pago is not null
    and not exists (select 1 from public.venta_pagos p where p.venta_id = v.id);

  if not exists (select 1 from public.configuracion) then
    insert into public.configuracion (id) values (1);
  end if;
  -- quien restaura nunca se queda afuera
  if not exists (select 1 from public.perfiles where id = v_yo.id) then
    insert into public.perfiles values (v_yo.*);
  else
    update public.perfiles set rol = 'admin', activo = true where id = v_yo.id;
  end if;

  return v_conteo;
end $$;

-- ---------- permisos ----------
revoke execute on function
  public.abrir_caja(numeric, text), public._totales_caja(bigint), public.resumen_caja(bigint),
  public.registrar_venta_local(jsonb, jsonb, bigint, uuid),
  public.registrar_salida_caja(numeric, text), public.anular_salida_caja(bigint),
  public.registrar_consumo_interno(jsonb, text), public.anular_consumo_interno(bigint),
  public.cobros_por_reparto(date)
from public, anon, authenticated;

grant execute on function
  public.abrir_caja(numeric, text), public.resumen_caja(bigint),
  public.registrar_venta_local(jsonb, jsonb, bigint, uuid),
  public.registrar_salida_caja(numeric, text), public.anular_salida_caja(bigint),
  public.registrar_consumo_interno(jsonb, text), public.anular_consumo_interno(bigint),
  public.cobros_por_reparto(date)
to authenticated;
