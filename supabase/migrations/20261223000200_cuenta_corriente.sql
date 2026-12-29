-- =====================================================================
-- Cuenta corriente (fiado): cargar deuda a mano e historial por cliente
-- =====================================================================

-- Deudas cargadas a mano (por ejemplo, lo que el cliente ya debía antes del sistema)
create table public.cargos_fiado (
  id          bigint generated always as identity primary key,
  cliente_id  bigint not null references public.clientes (id),
  monto       numeric(12,2) not null check (monto > 0),
  motivo      text not null,
  usuario_id  uuid references auth.users (id),
  created_at  timestamptz not null default now()
);
create index cargos_fiado_cliente_idx on public.cargos_fiado (cliente_id);

alter table public.cargos_fiado enable row level security;
grant select on public.cargos_fiado to authenticated;
create policy cargos_fiado_select on public.cargos_fiado
  for select to authenticated using (public.es_staff_local());

create function public.registrar_deuda(p_cliente_id bigint, p_monto numeric, p_motivo text)
returns numeric
language plpgsql security definer set search_path = public as $$
declare v_saldo numeric;
begin
  perform public._requerir_rol('admin', 'caja');
  if p_monto is null or round(p_monto, 2) <= 0 then
    perform public._error('El monto debe ser mayor a cero.');
  end if;
  if nullif(trim(p_motivo), '') is null then
    perform public._error('Indicá el motivo de la deuda.');
  end if;

  update public.clientes set saldo = saldo + round(p_monto, 2)
  where id = p_cliente_id
  returning saldo into v_saldo;
  if not found then
    perform public._error('El cliente no existe.');
  end if;

  insert into public.cargos_fiado (cliente_id, monto, motivo, usuario_id)
  values (p_cliente_id, round(p_monto, 2), trim(p_motivo), auth.uid());

  return v_saldo;
end $$;

-- Todo lo que suma o resta a la deuda del cliente, con el saldo acumulado.
create function public.historial_cuenta(p_cliente_id bigint)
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
    select v.created_at, format('Venta en el local #%s', v.id), 'Fiado', v.total, 0
    from public.ventas_local v
    where v.cliente_id = p_cliente_id and v.medio_pago = 'fiado' and not v.anulada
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

-- El backup también incluye las deudas cargadas a mano (después de clientes)
create or replace function public._tablas_backup()
returns text[] language sql immutable as $$
  select array['configuracion', 'repartos', 'localidades', 'perfiles', 'productos', 'clientes',
               'cajas', 'pedidos', 'pedido_items', 'ventas_local', 'venta_items',
               'pagos_fiado', 'cargos_fiado', 'movimientos_stock']
$$;

revoke execute on function public.registrar_deuda(bigint, numeric, text), public.historial_cuenta(bigint),
                           public._tablas_backup()
  from public, anon, authenticated;
grant execute on function public.registrar_deuda(bigint, numeric, text), public.historial_cuenta(bigint)
  to authenticated;
