-- =====================================================================
-- Cobros por reparto: el fiado baja cuando el cliente paga su cuenta.
-- Los pagos se registran contra el cliente, sin decir qué cancelan: se
-- imputan a la deuda más vieja primero (pedidos, ventas fiadas del local
-- y deudas cargadas a mano). No se guarda nada nuevo: se calcula siempre
-- desde los movimientos, así vale también para los pagos ya registrados.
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
  with del_dia as (
    select x.id, x.cliente_id
    from public.pedidos x
    where x.estado = 'entregado' and x.medio_pago = 'fiado'
      and x.entregado_at >= v_desde and x.entregado_at < v_desde + interval '1 day'
  ), cli as (
    select distinct d.cliente_id as id from del_dia d
  ), deudas as (
    select x.cliente_id as cli_id, x.entregado_at as fecha, 1 as tipo, x.id as ref, x.total as monto
    from public.pedidos x join cli on cli.id = x.cliente_id
    where x.estado = 'entregado' and x.medio_pago = 'fiado'
    union all
    select v.cliente_id, v.created_at, 2, v.id, vp.monto
    from public.ventas_local v
    join cli on cli.id = v.cliente_id
    join public.venta_pagos vp on vp.venta_id = v.id and vp.medio_pago = 'fiado'
    where not v.anulada
    union all
    select c.cliente_id, c.created_at, 3, c.id, c.monto
    from public.cargos_fiado c join cli on cli.id = c.cliente_id
  ), acumuladas as (
    select d.*, sum(d.monto) over (partition by d.cli_id order by d.fecha, d.tipo, d.ref) as acumulado
    from deudas d
  ), pagado as (
    select g.cliente_id as cli_id, sum(g.monto) as monto
    from public.pagos_fiado g join cli on cli.id = g.cliente_id
    group by g.cliente_id
  )
  select a.ref, least(a.monto, greatest(a.acumulado - coalesce(pg.monto, 0), 0))
  from acumuladas a
  join del_dia d on a.tipo = 1 and d.id = a.ref
  left join pagado pg on pg.cli_id = a.cli_id;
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

-- ---------- permisos ----------
revoke execute on function public.fiado_pendiente_del_dia(date), public.cobros_por_reparto(date)
  from public, anon, authenticated;
grant execute on function public.fiado_pendiente_del_dia(date), public.cobros_por_reparto(date)
  to authenticated;
