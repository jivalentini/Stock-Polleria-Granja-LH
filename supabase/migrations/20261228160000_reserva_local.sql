-- =====================================================================
-- Reserva de stock para el local
-- Cada producto puede reservar una cantidad para el mostrador.
-- Pedidos (web y para reparto) venden hasta stock - reserva_local;
-- la caja del local puede vender todo el stock.
-- =====================================================================
alter table public.productos
  add column reserva_local numeric(12,3) not null default 0 check (reserva_local >= 0);

grant insert (reserva_local), update (reserva_local) on public.productos to authenticated;

-- Cuánto se puede vender por pedido (web o reparto)
create function public.disponible_pedidos(p public.productos)
returns numeric language sql immutable as $$
  select greatest(p.stock - p.reserva_local, 0)
$$;

-- Igual que antes, pero los pedidos respetan la reserva del local.
create or replace function public._descontar_items(
  p_items      jsonb,
  p_destino    public.tipo_movimiento,
  p_pedido_id  bigint,
  p_venta_id   bigint,
  p_solo_web   boolean default false
) returns numeric
language plpgsql as $$
declare
  r        record;
  v_prod   public.productos%rowtype;
  v_disp   numeric;
  v_sub    numeric(12,2);
  v_total  numeric(12,2) := 0;
begin
  for r in select * from public._normalizar_items(p_items) loop
    -- Bloquea la fila del producto (otros pedidos del mismo producto esperan acá)
    select * into v_prod from public.productos where id = r.producto_id for update;

    if not found or not v_prod.activo or (p_solo_web and not v_prod.visible_web) then
      perform public._error(format('El producto %s no está disponible.', r.producto_id));
    end if;
    if v_prod.unidad = 'unidad' and r.cantidad <> trunc(r.cantidad) then
      perform public._error(format('%s se vende por unidad: la cantidad debe ser entera.', v_prod.nombre));
    end if;

    v_disp := case when p_destino = 'pedido' then public.disponible_pedidos(v_prod) else v_prod.stock end;
    if v_disp < r.cantidad then
      if p_solo_web then
        perform public._error(format('No hay suficiente stock de %s: quedan %s %s.',
          v_prod.nombre, trim_scale(v_disp), case v_prod.unidad when 'kg' then 'kg' else 'u.' end));
      end if;
      perform public._error(format('Stock insuficiente de %s: hay %s %s disponibles%s, se pidieron %s.',
        v_prod.nombre, trim_scale(v_disp), case v_prod.unidad when 'kg' then 'kg' else 'u.' end,
        case when p_destino = 'pedido' and v_prod.reserva_local > 0
             then format(' (%s reservados para el local)', trim_scale(v_prod.reserva_local)) else '' end,
        trim_scale(r.cantidad)));
    end if;

    update public.productos set stock = stock - r.cantidad where id = v_prod.id;

    v_sub   := round(r.cantidad * v_prod.precio, 2);
    v_total := v_total + v_sub;

    if p_destino = 'pedido' then
      insert into public.pedido_items (pedido_id, producto_id, cantidad, precio_unitario, subtotal)
      values (p_pedido_id, v_prod.id, r.cantidad, v_prod.precio, v_sub);
    else
      insert into public.venta_items (venta_id, producto_id, cantidad, precio_unitario, subtotal)
      values (p_venta_id, v_prod.id, r.cantidad, v_prod.precio, v_sub);
    end if;

    insert into public.movimientos_stock
      (producto_id, tipo, cantidad, stock_resultante, pedido_id, venta_id, usuario_id)
    values
      (v_prod.id, p_destino, -r.cantidad, v_prod.stock - r.cantidad, p_pedido_id, p_venta_id, auth.uid());
  end loop;

  return v_total;
end $$;

-- La página pública muestra lo que se puede encargar (sin la reserva del local)
create or replace function public.catalogo_publico()
returns table (id bigint, nombre text, descripcion text, unidad public.unidad_medida,
               precio numeric, stock_disponible numeric)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre, p.descripcion, p.unidad, p.precio, trim_scale(public.disponible_pedidos(p))
  from public.productos p
  where p.activo and p.visible_web
  order by p.nombre
$$;

-- Aviso de stock para cargar pedidos (respeta la reserva). La caja usa el stock completo.
create function public.verificar_stock_pedido(p_items jsonb)
returns table (producto_id bigint, nombre text, unidad public.unidad_medida,
               solicitado numeric, disponible numeric, reserva_local numeric, alcanza boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._requerir_rol('admin', 'caja', 'repartidor');
  return query
    select i.producto_id, p.nombre, p.unidad, i.cantidad,
           coalesce(public.disponible_pedidos(p), 0), coalesce(p.reserva_local, 0),
           coalesce(p.activo and public.disponible_pedidos(p) >= i.cantidad, false)
    from public._normalizar_items(p_items) i
    left join public.productos p on p.id = i.producto_id;
end $$;

revoke execute on function public.disponible_pedidos(public.productos), public.verificar_stock_pedido(jsonb)
  from public, anon, authenticated;
grant execute on function public.verificar_stock_pedido(jsonb) to authenticated;
grant execute on function public.catalogo_publico() to anon, authenticated;
