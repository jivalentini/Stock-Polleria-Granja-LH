-- =====================================================================
-- Pedidos y encargos sin duplicados
-- 1) La app manda una clave por pedido: si se corta internet después de
--    guardar y se reintenta, la base devuelve el mismo pedido.
-- 2) Dos encargos web simultáneos con un teléfono nuevo crean un solo cliente.
-- La clave es opcional: la versión anterior de la app sigue funcionando.
-- =====================================================================
alter table public.pedidos add column clave uuid unique;

drop function public.crear_pedido(bigint, jsonb, bigint, text);
create function public.crear_pedido(
  p_cliente_id  bigint,
  p_items       jsonb,
  p_reparto_id  bigint default null,
  p_notas       text default null,
  p_clave       uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rol      public.rol_usuario := public._requerir_rol('admin', 'caja', 'repartidor');
  v_cliente  public.clientes%rowtype;
  v_reparto  bigint;
  v_pedido   bigint;
  v_total    numeric;
begin
  select * into v_cliente from public.clientes where id = p_cliente_id and activo;
  if not found then
    perform public._error('El cliente no existe o está inactivo.');
  end if;

  v_reparto := coalesce(p_reparto_id, v_cliente.reparto_id);

  if v_rol = 'repartidor' and v_reparto is distinct from public.reparto_actual() then
    perform public._error('Solo podés cargar pedidos de tu reparto.');
  end if;
  if v_reparto is not null and not exists (select 1 from public.repartos where id = v_reparto and activo) then
    perform public._error('El reparto no existe o está inactivo.');
  end if;

  insert into public.pedidos (cliente_id, reparto_id, origen, entrega_nombre, entrega_telefono,
                              entrega_direccion, localidad_id, entrega_localidad, notas, creado_por, clave)
  values (v_cliente.id, v_reparto, 'interno', trim(v_cliente.nombre || ' ' || v_cliente.apellido),
          v_cliente.telefono, v_cliente.direccion, v_cliente.localidad_id,
          (select nombre from public.localidades where id = v_cliente.localidad_id),
          nullif(trim(p_notas), ''), auth.uid(), p_clave)
  on conflict (clave) do nothing
  returning id into v_pedido;
  if not found then
    -- reintento de un pedido que ya se había guardado
    select id, total into v_pedido, v_total from public.pedidos where clave = p_clave;
    return jsonb_build_object('pedido_id', v_pedido, 'total', v_total, 'repetido', true);
  end if;

  v_total := public._descontar_items(p_items, 'pedido', v_pedido, null);
  update public.pedidos set total = v_total where id = v_pedido;

  return jsonb_build_object('pedido_id', v_pedido, 'total', v_total);
end $$;

drop function public.crear_pedido_publico(text, text, text, bigint, jsonb, text);
create function public.crear_pedido_publico(
  p_nombre        text,          -- nombre y apellido
  p_telefono      text,
  p_direccion     text,
  p_localidad_id  bigint,
  p_items         jsonb,
  p_notas         text default null,
  p_clave         uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cfg       public.configuracion%rowtype;
  v_tel       text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
  v_localidad public.localidades%rowtype;
  v_cliente   public.clientes%rowtype;
  v_pedido    bigint;
  v_total     numeric;
begin
  select * into v_cfg from public.configuracion where id = 1;
  if not v_cfg.pedidos_web_activos then
    perform public._error('Por el momento no estamos tomando encargos por la web.');
  end if;

  p_nombre    := nullif(regexp_replace(trim(p_nombre), '\s+', ' ', 'g'), '');
  p_direccion := nullif(trim(p_direccion), '');
  p_notas     := nullif(trim(p_notas), '');

  if p_nombre is null or p_direccion is null then
    perform public._error('Completá tu nombre y la dirección.');
  end if;
  if length(v_tel) < 8 or length(v_tel) > 15 then
    perform public._error('El teléfono no es válido.');
  end if;
  if length(p_nombre) > 120 or length(p_direccion) > 200 or length(coalesce(p_notas, '')) > 500 then
    perform public._error('Algún dato es demasiado largo.');
  end if;
  select * into v_localidad from public.localidades where id = p_localidad_id and activo;
  if not found then
    perform public._error('Elegí una localidad.');
  end if;
  if jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > v_cfg.max_items_pedido_web then
    perform public._error('El encargo tiene demasiados productos.');
  end if;

  -- Dos encargos simultáneos del mismo teléfono pasan de a uno: si no, un cliente nuevo se crearía dos veces
  perform pg_advisory_xact_lock(hashtextextended('encargo-web:' || v_tel, 0));

  -- Reintento de un encargo que ya se había guardado
  select id, total into v_pedido, v_total from public.pedidos where clave = p_clave;
  if found then
    return jsonb_build_object('pedido_id', v_pedido, 'total', v_total, 'repetido', true);
  end if;

  -- Cliente existente por teléfono (no se pisan sus datos guardados), o uno nuevo
  select * into v_cliente from public.clientes
  where telefono = v_tel and activo
  order by id limit 1
  for update;

  if not found then
    insert into public.clientes (nombre, apellido, telefono, direccion, localidad_id, reparto_id)
    values (split_part(p_nombre, ' ', 1),
            trim(substr(p_nombre, length(split_part(p_nombre, ' ', 1)) + 1)),
            v_tel, p_direccion, v_localidad.id, v_localidad.reparto_id)
    returning * into v_cliente;
  end if;

  if (select count(*) from public.pedidos
      where cliente_id = v_cliente.id and origen = 'web' and estado = 'pendiente') >= 3 then
    perform public._error('Ya tenés encargos pendientes. Comunicate con el local.');
  end if;

  insert into public.pedidos (cliente_id, reparto_id, origen, entrega_nombre, entrega_telefono,
                              entrega_direccion, localidad_id, entrega_localidad, notas, clave)
  values (v_cliente.id, coalesce(v_localidad.reparto_id, v_cliente.reparto_id), 'web', p_nombre, v_tel,
          p_direccion, v_localidad.id, v_localidad.nombre, p_notas, p_clave)
  returning id into v_pedido;

  v_total := public._descontar_items(p_items, 'pedido', v_pedido, null, true);
  update public.pedidos set total = v_total where id = v_pedido;

  return jsonb_build_object('pedido_id', v_pedido, 'total', v_total);
end $$;

revoke execute on function public.crear_pedido(bigint, jsonb, bigint, text, uuid),
                           public.crear_pedido_publico(text, text, text, bigint, jsonb, text, uuid)
  from public, anon, authenticated;
grant execute on function public.crear_pedido(bigint, jsonb, bigint, text, uuid) to authenticated;
grant execute on function public.crear_pedido_publico(text, text, text, bigint, jsonb, text, uuid) to anon, authenticated;
