-- =====================================================================
-- Estados de pedido: admin y caja pueden volver atrás un pedido
-- (en_reparto -> preparado / pendiente, preparado -> pendiente).
-- El repartidor sigue pudiendo solo marcar "en reparto".
-- Entregado y cancelado siguen siendo finales.
-- =====================================================================
create or replace function public.cambiar_estado_pedido(p_pedido_id bigint, p_estado public.estado_pedido)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_rol    public.rol_usuario := public._requerir_rol('admin', 'caja', 'repartidor');
  v_pedido public.pedidos%rowtype;
begin
  select * into v_pedido from public.pedidos where id = p_pedido_id for update;
  if not found then
    perform public._error('El pedido no existe.');
  end if;
  if v_rol = 'repartidor' and v_pedido.reparto_id is distinct from public.reparto_actual() then
    perform public._error('El pedido no es de tu reparto.');
  end if;
  if p_estado not in ('pendiente', 'preparado', 'en_reparto') then
    perform public._error('Para entregar o cancelar usá marcar_entregado / cancelar_pedido.');
  end if;
  if v_pedido.estado in ('entregado', 'cancelado') then
    perform public._error(format('El pedido ya está %s.', v_pedido.estado));
  end if;
  if v_pedido.estado = p_estado then
    return;
  end if;
  if v_rol = 'repartidor' and p_estado <> 'en_reparto' then
    perform public._error('El repartidor solo puede marcar el pedido como "en reparto".');
  end if;
  if p_estado = 'en_reparto' and v_pedido.reparto_id is null then
    perform public._error('Asigná un reparto antes de enviarlo.');
  end if;

  update public.pedidos set estado = p_estado where id = p_pedido_id;
end $$;
