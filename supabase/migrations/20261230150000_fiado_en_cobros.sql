-- =====================================================================
-- Fiado: elegir qué deuda cancela cada pago, y verlo en Cobros por reparto.
-- pagos_fiado_detalle dice cuánto de cada pago fue a cada deuda (pedido,
-- venta del local o deuda cargada a mano). Lo que falta de una deuda es su
-- monto menos lo imputado. Los pagos sin deuda elegida (los anteriores a
-- esta migración) se imputan a la deuda más vieja.
-- =====================================================================
create table public.pagos_fiado_detalle (
  id         bigint generated always as identity primary key,
  pago_id    bigint not null references public.pagos_fiado (id) on delete cascade,
  pedido_id  bigint references public.pedidos (id),
  venta_id   bigint references public.ventas_local (id),
  cargo_id   bigint references public.cargos_fiado (id),
  monto      numeric(12,2) not null check (monto > 0),
  check (num_nonnulls(pedido_id, venta_id, cargo_id) = 1)
);
create index pagos_fiado_detalle_pago_idx   on public.pagos_fiado_detalle (pago_id);
create index pagos_fiado_detalle_pedido_idx on public.pagos_fiado_detalle (pedido_id) where pedido_id is not null;
create index pagos_fiado_detalle_venta_idx  on public.pagos_fiado_detalle (venta_id)  where venta_id is not null;
create index pagos_fiado_detalle_cargo_idx  on public.pagos_fiado_detalle (cargo_id)  where cargo_id is not null;

alter table public.pagos_fiado_detalle enable row level security;
revoke all on public.pagos_fiado_detalle from anon, authenticated;
grant select on public.pagos_fiado_detalle to authenticated;
create policy pagos_fiado_detalle_select on public.pagos_fiado_detalle
  for select to authenticated using (public.es_staff_local());

-- Todas las deudas de un cliente y cuánto falta de cada una.
create function public._deudas_fiado(p_cliente_id bigint)
returns table (tipo text, id bigint, fecha timestamptz, detalle text, monto numeric, pendiente numeric)
language sql stable set search_path = public as $$
  select 'pedido', p.id, p.entregado_at, r.nombre, p.total,
         p.total - coalesce((select sum(i.monto) from public.pagos_fiado_detalle i where i.pedido_id = p.id), 0)
  from public.pedidos p left join public.repartos r on r.id = p.reparto_id
  where p.cliente_id = p_cliente_id and p.estado = 'entregado' and p.medio_pago = 'fiado'
  union all
  select 'venta', v.id, v.created_at, null, vp.monto,
         vp.monto - coalesce((select sum(i.monto) from public.pagos_fiado_detalle i where i.venta_id = v.id), 0)
  from public.ventas_local v join public.venta_pagos vp on vp.venta_id = v.id and vp.medio_pago = 'fiado'
  where v.cliente_id = p_cliente_id and not v.anulada
  union all
  select 'cargo', c.id, c.created_at, c.motivo, c.monto,
         c.monto - coalesce((select sum(i.monto) from public.pagos_fiado_detalle i where i.cargo_id = c.id), 0)
  from public.cargos_fiado c
  where c.cliente_id = p_cliente_id
$$;

create function public.deudas_cliente(p_cliente_id bigint)
returns table (tipo text, id bigint, fecha timestamptz, detalle text, monto numeric, pendiente numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._requerir_rol('admin', 'caja');
  return query select * from public._deudas_fiado(p_cliente_id) d where d.pendiente > 0 order by d.fecha, d.tipo, d.id;
end $$;

-- Reparte la plata de los pagos que no está asignada a ninguna deuda, de la más vieja a la más nueva.
-- Lo que se había imputado a una venta que después se anuló vuelve a quedar disponible.
create function public._imputar_pagos(p_cliente_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  g       record;
  d       record;
  v_resto numeric;
begin
  delete from public.pagos_fiado_detalle i using public.ventas_local v
  where v.id = i.venta_id and v.anulada and v.cliente_id = p_cliente_id;

  for g in
    select p.id, p.monto - coalesce((select sum(i.monto) from public.pagos_fiado_detalle i where i.pago_id = p.id), 0) as resto
    from public.pagos_fiado p where p.cliente_id = p_cliente_id order by p.created_at, p.id
  loop
    v_resto := g.resto;
    continue when v_resto <= 0;
    for d in select * from public._deudas_fiado(p_cliente_id) x where x.pendiente > 0 order by x.fecha, x.tipo, x.id loop
      exit when v_resto <= 0;
      insert into public.pagos_fiado_detalle (pago_id, pedido_id, venta_id, cargo_id, monto)
      values (g.id, case when d.tipo = 'pedido' then d.id end, case when d.tipo = 'venta' then d.id end,
              case when d.tipo = 'cargo' then d.id end, least(v_resto, d.pendiente));
      v_resto := v_resto - least(v_resto, d.pendiente);
    end loop;
    exit when v_resto > 0;   -- no quedan deudas
  end loop;
end $$;

select public._imputar_pagos(c.id) from public.clientes c;

-- Al terminar cualquier operación que cambie el saldo (deuda nueva, pago, anulación), no queda
-- plata sin asignar mientras haya deuda. Se ejecuta al final de la transacción.
create function public.tg_imputar_pagos()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._imputar_pagos(new.id);
  return null;
end $$;
create constraint trigger clientes_imputar_pagos after update of saldo on public.clientes
  deferrable initially deferred for each row execute function public.tg_imputar_pagos();

-- p_deudas: [{tipo: 'pedido'|'venta'|'cargo', id}, ...] lo que se paga, en ese orden.
-- Sin p_deudas se imputa a la deuda más vieja.
drop function public.registrar_pago_fiado(bigint, numeric, public.medio_pago, text);
create function public.registrar_pago_fiado(
  p_cliente_id  bigint,
  p_monto       numeric,
  p_medio_pago  public.medio_pago,
  p_nota        text default null,
  p_deudas      jsonb default null
) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_monto numeric := round(p_monto, 2);
  v_resto numeric := round(p_monto, 2);
  v_saldo numeric;
  v_caja  bigint;
  v_pago  bigint;
  d       record;
begin
  perform public._requerir_rol('admin', 'caja');
  if v_monto is null or v_monto <= 0 then
    perform public._error('El monto debe ser mayor a cero.');
  end if;
  if p_medio_pago is null or p_medio_pago = 'fiado' then
    perform public._error('Medio de pago inválido.');
  end if;
  if p_deudas is not null and (jsonb_typeof(p_deudas) <> 'array' or jsonb_array_length(p_deudas) = 0) then
    perform public._error('Elegí qué se está pagando.');
  end if;

  -- "for share": si justo se está cerrando la caja, el cobro no queda afuera del cierre.
  -- Se toma antes que el cliente, igual que en registrar_venta_local.
  select id into v_caja from public.cajas where estado = 'abierta' for share;

  select saldo into v_saldo from public.clientes where id = p_cliente_id for update;
  if not found then
    perform public._error('El cliente no existe.');
  end if;
  if v_monto > v_saldo then
    perform public._error(format('El pago supera la deuda del cliente (%s).', v_saldo));
  end if;

  insert into public.pagos_fiado (cliente_id, monto, medio_pago, caja_id, nota, usuario_id)
  values (p_cliente_id, v_monto, p_medio_pago, v_caja, nullif(trim(p_nota), ''), auth.uid())
  returning id into v_pago;

  if p_deudas is not null then
    for d in
      select e.tipo, e.id, x.pendiente
      from (select o->>'tipo' as tipo, (o->>'id')::bigint as id, min(n) as n
            from jsonb_array_elements(p_deudas) with ordinality as j(o, n) group by 1, 2) e
      left join public._deudas_fiado(p_cliente_id) x on x.tipo = e.tipo and x.id = e.id
      order by e.n
    loop
      if d.pendiente is null or d.pendiente <= 0 then
        perform public._error('Una de las deudas elegidas ya está pagada. Actualizá la pantalla.');
      end if;
      exit when v_resto <= 0;
      insert into public.pagos_fiado_detalle (pago_id, pedido_id, venta_id, cargo_id, monto)
      values (v_pago, case when d.tipo = 'pedido' then d.id end, case when d.tipo = 'venta' then d.id end,
              case when d.tipo = 'cargo' then d.id end, least(v_resto, d.pendiente));
      v_resto := v_resto - least(v_resto, d.pendiente);
    end loop;
    if v_resto > 0 then
      perform public._error(format('El pago supera lo que falta de lo elegido (%s).', v_monto - v_resto));
    end if;
  end if;

  update public.clientes set saldo = saldo - v_monto
  where id = p_cliente_id
  returning saldo into v_saldo;

  return v_saldo;
end $$;

-- Igual que antes, más qué canceló cada pago.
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
    select g.created_at, 'Pago', concat_ws(' · ', replace(g.medio_pago::text, '_', ' '),
             (select string_agg(x.que, ', ' order by x.que) from (
                select distinct case when i.pedido_id is not null then format('pedido #%s', i.pedido_id)
                                     when i.venta_id is not null then format('venta #%s', i.venta_id)
                                     else 'deuda cargada a mano' end as que
                from public.pagos_fiado_detalle i where i.pago_id = g.id) x),
             g.nota), 0, g.monto
    from public.pagos_fiado g
    where g.cliente_id = p_cliente_id
  )
  select m.fecha, m.concepto, m.detalle, m.debe, m.haber,
         sum(m.debe - m.haber) over (order by m.fecha, m.concepto rows unbounded preceding)
  from movs m
  order by m.fecha desc, m.concepto desc;
end $$;

-- =====================================================================
-- Cobros por reparto
-- =====================================================================
-- Pedidos entregados fiados en un día y cuánto falta pagar de cada uno.
create function public.fiado_pendiente_del_dia(p_fecha date)
returns table (pedido_id bigint, pendiente numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  v_desde timestamptz := p_fecha::timestamp at time zone 'America/Argentina/Cordoba';
begin
  perform public._requerir_rol('admin');
  return query
  select x.id, x.total - coalesce((select sum(i.monto) from public.pagos_fiado_detalle i where i.pedido_id = x.id), 0)
  from public.pedidos x
  where x.estado = 'entregado' and x.medio_pago = 'fiado'
    and x.entregado_at >= v_desde and x.entregado_at < v_desde + interval '1 day';
end $$;

-- fiado = lo que todavía se debe; fiado_pagado = lo que se fió ese día y el cliente pagó después.
-- Lo pagado después no se suma a efectivo, transferencia, etc.: esas columnas son lo cobrado al
-- entregar, y un pago en efectivo ya cuenta en la caja del local que lo recibió.
drop function public.cobros_por_reparto(date);
create function public.cobros_por_reparto(p_fecha date)
returns table (reparto_id bigint, nombre text, entregas bigint, efectivo numeric, mercado_pago numeric,
               transferencia numeric, fiado numeric, fiado_pagado numeric, otro numeric, total numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  v_desde timestamptz := p_fecha::timestamp at time zone 'America/Argentina/Cordoba';
begin
  perform public._requerir_rol('admin');
  return query
  with p as (
    select x.reparto_id as rid, x.medio_pago as medio, x.total as monto, coalesce(f.pendiente, 0) as debe
    from public.pedidos x
    left join public.fiado_pendiente_del_dia(p_fecha) f on f.pedido_id = x.id
    where x.estado = 'entregado' and x.entregado_at >= v_desde and x.entregado_at < v_desde + interval '1 day'
  ), g as (
    select rid, count(*) as n,
      coalesce(sum(monto) filter (where medio = 'efectivo'), 0)      as ef,
      coalesce(sum(monto) filter (where medio = 'mercado_pago'), 0)  as mp,
      coalesce(sum(monto) filter (where medio = 'transferencia'), 0) as tr,
      sum(debe)                                                      as fi,
      coalesce(sum(monto - debe) filter (where medio = 'fiado'), 0)  as fp,
      coalesce(sum(monto) filter (where medio = 'otro'), 0)          as ot,
      sum(monto) as tot
    from p group by rid
  )
  select r.id, r.nombre, coalesce(g.n, 0), coalesce(g.ef, 0), coalesce(g.mp, 0), coalesce(g.tr, 0),
         coalesce(g.fi, 0), coalesce(g.fp, 0), coalesce(g.ot, 0), coalesce(g.tot, 0)
  from public.repartos r left join g on g.rid = r.id
  where r.activo or g.rid is not null
  union all
  select null, 'Sin reparto asignado', g.n, g.ef, g.mp, g.tr, g.fi, g.fp, g.ot, g.tot
  from g where g.rid is null
  order by 1 nulls last;
end $$;

-- =====================================================================
-- Backups: incluyen el detalle de los pagos y aceptan archivos anteriores
-- =====================================================================
create or replace function public._tablas_backup()
returns text[] language sql immutable as $$
  select array['configuracion', 'repartos', 'localidades', 'perfiles', 'categorias', 'productos', 'clientes',
               'cajas', 'pedidos', 'pedido_items', 'ventas_local', 'venta_items', 'venta_pagos',
               'salidas_caja', 'consumos_internos', 'consumo_items',
               'pagos_fiado', 'cargos_fiado', 'pagos_fiado_detalle', 'movimientos_stock']
$$;

create or replace function public.restaurar_backup(p_backup jsonb, p_confirmacion text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t          text;
  v_datos    jsonb := p_backup->'datos';
  v_yo       public.perfiles%rowtype;
  v_perfiles jsonb;
  v_conteo   jsonb := '{}';
  v_n        bigint;
begin
  perform public._requerir_rol('super_admin');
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

  -- el único super administrador es quien restaura: cualquier otro del archivo entra como admin
  select coalesce(jsonb_agg(case when p->>'rol' = 'super_admin' then p || '{"rol": "admin"}' else p end), '[]')
    into v_perfiles
  from jsonb_array_elements(coalesce(v_datos->'perfiles', '[]')) p;

  -- backups anteriores a los apartados: se conservan los actuales
  if not v_datos ? 'categorias' then
    v_datos := v_datos || jsonb_build_object('categorias',
      (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.categorias c));
  end if;
  -- backups anteriores a la reserva para el local
  v_datos := v_datos || jsonb_build_object('productos',
    (select coalesce(jsonb_agg('{"reserva_local": 0}'::jsonb || p), '[]')
     from jsonb_array_elements(coalesce(v_datos->'productos', '[]')) p));

  execute 'truncate ' || (select string_agg(format('public.%I', x), ', ') from unnest(public._tablas_backup()) x)
       || ' restart identity';

  foreach t in array public._tablas_backup() loop
    if t = 'perfiles' then
      -- solo usuarios que existen en Auth de este proyecto
      insert into public.perfiles
      select r.* from jsonb_populate_recordset(null::public.perfiles, v_perfiles) r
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

  -- backups anteriores a elegir la deuda: sus pagos se imputan a la más vieja
  perform public._imputar_pagos(c.id) from public.clientes c;

  if not exists (select 1 from public.configuracion) then
    insert into public.configuracion (id) values (1);
  end if;
  -- quien restaura nunca se queda afuera ni pierde el rol, aunque el archivo sea anterior
  if not exists (select 1 from public.perfiles where id = v_yo.id) then
    insert into public.perfiles values (v_yo.*);
  else
    update public.perfiles set rol = 'super_admin', activo = true where id = v_yo.id;
  end if;

  return v_conteo;
end $$;

-- ---------- permisos ----------
revoke execute on function
  public._deudas_fiado(bigint), public.deudas_cliente(bigint), public._imputar_pagos(bigint), public.tg_imputar_pagos(),
  public.registrar_pago_fiado(bigint, numeric, public.medio_pago, text, jsonb),
  public.fiado_pendiente_del_dia(date), public.cobros_por_reparto(date)
from public, anon, authenticated;
grant execute on function
  public.deudas_cliente(bigint),
  public.registrar_pago_fiado(bigint, numeric, public.medio_pago, text, jsonb),
  public.fiado_pendiente_del_dia(date), public.cobros_por_reparto(date)
to authenticated;
