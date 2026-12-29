-- =====================================================================
-- Fase 1 — Funciones transaccionales (rpc)
-- Cada función corre en UNA transacción: si algo falla, no se guarda nada.
-- El stock se descuenta con UPDATE ... WHERE stock >= cantidad, procesando
-- los productos en orden de id para evitar deadlocks entre pedidos simultáneos.
-- Los precios SIEMPRE salen de la tabla productos, nunca del navegador.
-- =====================================================================

-- ---------- utilidades internas ----------
create or replace function public._error(p_mensaje text)
returns void language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = p_mensaje;
end $$;

-- Normaliza [{producto_id, cantidad}, ...] agrupando repetidos y validando forma.
create or replace function public._normalizar_items(p_items jsonb)
returns table (producto_id bigint, cantidad numeric)
language plpgsql immutable as $$
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    perform public._error('El pedido no tiene productos.');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) e
    where jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e->'producto_id') <> 'number'
       or jsonb_typeof(e->'cantidad') <> 'number'
       or (e->>'cantidad')::numeric <= 0
  ) then
    perform public._error('Hay productos con datos inválidos (producto o cantidad).');
  end if;

  return query
    select (e->>'producto_id')::bigint, round(sum((e->>'cantidad')::numeric), 3)
    from jsonb_array_elements(p_items) e
    group by 1
    order by 1;
end $$;

-- Descuenta stock, inserta items y movimientos. Devuelve el total.
-- p_destino: 'pedido' o 'venta_local'.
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
    if v_prod.stock < r.cantidad then
      perform public._error(format('Stock insuficiente de %s: hay %s %s, se pidieron %s.',
        v_prod.nombre, trim_scale(v_prod.stock), v_prod.unidad, trim_scale(r.cantidad)));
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

-- Devuelve al stock los items de un pedido o venta (anulación).
create or replace function public._devolver_items(p_pedido_id bigint, p_venta_id bigint, p_motivo text)
returns void
language plpgsql as $$
declare
  r       record;
  v_stock numeric;
begin
  for r in
    select producto_id, sum(cantidad) as cantidad
    from (
      select producto_id, cantidad from public.pedido_items where p_pedido_id is not null and pedido_id = p_pedido_id
      union all
      select producto_id, cantidad from public.venta_items  where p_venta_id  is not null and venta_id  = p_venta_id
    ) x
    group by producto_id
    order by producto_id
  loop
    update public.productos set stock = stock + r.cantidad
    where id = r.producto_id
    returning stock into v_stock;

    insert into public.movimientos_stock
      (producto_id, tipo, cantidad, stock_resultante, pedido_id, venta_id, motivo, usuario_id)
    values
      (r.producto_id, 'anulacion', r.cantidad, v_stock, p_pedido_id, p_venta_id, p_motivo, auth.uid());
  end loop;
end $$;

create or replace function public._requerir_rol(variadic p_roles public.rol_usuario[])
returns public.rol_usuario
language plpgsql stable security definer set search_path = public as $$
declare v_rol public.rol_usuario := public.rol_actual();
begin
  if v_rol is null or not (v_rol = any (p_roles)) then
    perform public._error('No tenés permiso para esta operación.');
  end if;
  return v_rol;
end $$;

-- =====================================================================
-- Catálogo y pedido público (sin login)
-- =====================================================================
create or replace function public.configuracion_publica()
returns table (nombre_local text, logo_url text, telefono text, direccion text, pedidos_web_activos boolean)
language sql stable security definer set search_path = public as $$
  select nombre_local, logo_url, telefono, direccion, pedidos_web_activos from public.configuracion where id = 1
$$;

create or replace function public.catalogo_publico()
returns table (id bigint, nombre text, descripcion text, unidad public.unidad_medida, precio numeric, hay_stock boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre, p.descripcion, p.unidad, p.precio, p.stock > 0
  from public.productos p
  where p.activo and p.visible_web
  order by p.nombre
$$;

create or replace function public.crear_pedido_publico(
  p_nombre     text,
  p_apellido   text,
  p_telefono   text,
  p_direccion  text,
  p_items      jsonb,
  p_notas      text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cfg      public.configuracion%rowtype;
  v_tel      text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
  v_cliente  public.clientes%rowtype;
  v_pedido   bigint;
  v_total    numeric;
begin
  select * into v_cfg from public.configuracion where id = 1;
  if not v_cfg.pedidos_web_activos then
    perform public._error('Por el momento no estamos tomando pedidos por la web.');
  end if;

  p_nombre    := nullif(trim(p_nombre), '');
  p_apellido  := nullif(trim(p_apellido), '');
  p_direccion := nullif(trim(p_direccion), '');
  p_notas     := nullif(trim(p_notas), '');

  if p_nombre is null or p_apellido is null or p_direccion is null then
    perform public._error('Completá nombre, apellido y dirección.');
  end if;
  if length(v_tel) < 8 or length(v_tel) > 15 then
    perform public._error('El teléfono no es válido.');
  end if;
  if length(p_nombre) > 80 or length(p_apellido) > 80 or length(p_direccion) > 200
     or length(coalesce(p_notas, '')) > 500 then
    perform public._error('Algún dato es demasiado largo.');
  end if;
  if jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > v_cfg.max_items_pedido_web then
    perform public._error('El pedido tiene demasiados productos.');
  end if;

  -- Cliente existente por teléfono (no se pisan sus datos guardados), o uno nuevo
  select * into v_cliente from public.clientes
  where telefono = v_tel and activo
  order by id limit 1
  for update;

  if not found then
    insert into public.clientes (nombre, apellido, telefono, direccion)
    values (p_nombre, p_apellido, v_tel, p_direccion)
    returning * into v_cliente;
  end if;

  -- Freno básico contra pedidos falsos que bloqueen stock
  if (select count(*) from public.pedidos
      where cliente_id = v_cliente.id and origen = 'web' and estado = 'pendiente') >= 3 then
    perform public._error('Ya tenés pedidos pendientes. Comunicate con el local.');
  end if;

  insert into public.pedidos (cliente_id, reparto_id, origen, entrega_nombre, entrega_telefono,
                              entrega_direccion, notas)
  values (v_cliente.id, v_cliente.reparto_id, 'web', p_nombre || ' ' || p_apellido, v_tel,
          p_direccion, p_notas)
  returning id into v_pedido;

  v_total := public._descontar_items(p_items, 'pedido', v_pedido, null, true);
  update public.pedidos set total = v_total where id = v_pedido;

  return jsonb_build_object('pedido_id', v_pedido, 'total', v_total);
end $$;

-- =====================================================================
-- Pedidos internos
-- =====================================================================

-- Aviso de stock antes de confirmar (no modifica nada)
create or replace function public.verificar_stock(p_items jsonb)
returns table (producto_id bigint, nombre text, unidad public.unidad_medida,
               solicitado numeric, disponible numeric, alcanza boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._requerir_rol('admin', 'caja', 'repartidor');
  return query
    select i.producto_id, p.nombre, p.unidad, i.cantidad, coalesce(p.stock, 0),
           coalesce(p.activo and p.stock >= i.cantidad, false)
    from public._normalizar_items(p_items) i
    left join public.productos p on p.id = i.producto_id;
end $$;

create or replace function public.crear_pedido(
  p_cliente_id  bigint,
  p_items       jsonb,
  p_reparto_id  bigint default null,
  p_notas       text default null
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

  if v_rol = 'repartidor' then
    -- el repartidor solo carga pedidos para su propio reparto
    if v_reparto is distinct from public.reparto_actual() then
      perform public._error('Solo podés cargar pedidos de tu reparto.');
    end if;
  end if;

  if v_reparto is not null and not exists (select 1 from public.repartos where id = v_reparto and activo) then
    perform public._error('El reparto no existe o está inactivo.');
  end if;

  insert into public.pedidos (cliente_id, reparto_id, origen, entrega_nombre, entrega_telefono,
                              entrega_direccion, notas, creado_por)
  values (v_cliente.id, v_reparto, 'interno', trim(v_cliente.nombre || ' ' || v_cliente.apellido),
          v_cliente.telefono, v_cliente.direccion, nullif(trim(p_notas), ''), auth.uid())
  returning id into v_pedido;

  v_total := public._descontar_items(p_items, 'pedido', v_pedido, null);
  update public.pedidos set total = v_total where id = v_pedido;

  return jsonb_build_object('pedido_id', v_pedido, 'total', v_total);
end $$;

create or replace function public.asignar_reparto(p_pedido_id bigint, p_reparto_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._requerir_rol('admin', 'caja');
  if not exists (select 1 from public.repartos where id = p_reparto_id and activo) then
    perform public._error('El reparto no existe o está inactivo.');
  end if;
  update public.pedidos set reparto_id = p_reparto_id
  where id = p_pedido_id and estado in ('pendiente', 'preparado');
  if not found then
    perform public._error('Solo se puede reasignar un pedido pendiente o preparado.');
  end if;
end $$;

-- pendiente -> preparado -> en_reparto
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
  if p_estado not in ('preparado', 'en_reparto') then
    perform public._error('Para entregar o cancelar usá marcar_entregado / cancelar_pedido.');
  end if;
  if v_rol = 'repartidor' and p_estado <> 'en_reparto' then
    perform public._error('El repartidor solo puede marcar el pedido como "en reparto".');
  end if;
  if not (
       (v_pedido.estado = 'pendiente' and p_estado in ('preparado', 'en_reparto'))
    or (v_pedido.estado = 'preparado' and p_estado = 'en_reparto')
  ) then
    perform public._error(format('No se puede pasar de "%s" a "%s".', v_pedido.estado, p_estado));
  end if;
  if p_estado = 'en_reparto' and v_pedido.reparto_id is null then
    perform public._error('Asigná un reparto antes de enviarlo.');
  end if;

  update public.pedidos set estado = p_estado where id = p_pedido_id;
end $$;

-- Entrega + forma de cobro. Si es fiado, suma a la cuenta corriente del cliente.
create or replace function public.marcar_entregado(p_pedido_id bigint, p_medio_pago public.medio_pago)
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
  if v_pedido.estado in ('entregado', 'cancelado') then
    perform public._error(format('El pedido ya está %s.', v_pedido.estado));
  end if;
  if p_medio_pago is null then
    perform public._error('Indicá cómo se cobró el pedido.');
  end if;

  update public.pedidos
  set estado = 'entregado', entregado_at = now(), medio_pago = p_medio_pago,
      cobrado = (p_medio_pago <> 'fiado')
  where id = p_pedido_id;

  if p_medio_pago = 'fiado' then
    update public.clientes set saldo = saldo + v_pedido.total where id = v_pedido.cliente_id;
  end if;
end $$;

-- Cancela y devuelve el stock
create or replace function public.cancelar_pedido(p_pedido_id bigint, p_motivo text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_pedido public.pedidos%rowtype;
begin
  perform public._requerir_rol('admin', 'caja');
  select * into v_pedido from public.pedidos where id = p_pedido_id for update;
  if not found then
    perform public._error('El pedido no existe.');
  end if;
  if v_pedido.estado in ('entregado', 'cancelado') then
    perform public._error(format('No se puede cancelar: el pedido ya está %s.', v_pedido.estado));
  end if;

  update public.pedidos
  set estado = 'cancelado', cancelado_at = now(), cancelado_motivo = nullif(trim(p_motivo), '')
  where id = p_pedido_id;

  perform public._devolver_items(p_pedido_id, null, coalesce(nullif(trim(p_motivo), ''), 'Pedido cancelado'));
end $$;

-- =====================================================================
-- Stock manual
-- =====================================================================
-- p_tipo 'ingreso': p_cantidad > 0 (llegó mercadería)
-- p_tipo 'ajuste' : p_cantidad con signo (merma, conteo, corrección); motivo obligatorio
create or replace function public.ajustar_stock(
  p_producto_id bigint,
  p_tipo        public.tipo_movimiento,
  p_cantidad    numeric,
  p_motivo      text default null
) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_stock numeric;
begin
  perform public._requerir_rol('admin');
  if p_tipo not in ('ingreso', 'ajuste') then
    perform public._error('Tipo de movimiento inválido.');
  end if;
  if p_cantidad is null or p_cantidad = 0 or (p_tipo = 'ingreso' and p_cantidad < 0) then
    perform public._error('Cantidad inválida.');
  end if;
  if p_tipo = 'ajuste' and nullif(trim(p_motivo), '') is null then
    perform public._error('Indicá el motivo del ajuste.');
  end if;

  update public.productos set stock = stock + round(p_cantidad, 3)
  where id = p_producto_id and stock + round(p_cantidad, 3) >= 0
  returning stock into v_stock;

  if not found then
    if not exists (select 1 from public.productos where id = p_producto_id) then
      perform public._error('El producto no existe.');
    end if;
    perform public._error('El ajuste dejaría el stock en negativo.');
  end if;

  insert into public.movimientos_stock (producto_id, tipo, cantidad, stock_resultante, motivo, usuario_id)
  values (p_producto_id, p_tipo, round(p_cantidad, 3), v_stock, nullif(trim(p_motivo), ''), auth.uid());

  return v_stock;
end $$;

-- =====================================================================
-- Caja y ventas del local
-- =====================================================================
create or replace function public.abrir_caja(p_monto_inicial numeric default 0)
returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform public._requerir_rol('admin', 'caja');
  if exists (select 1 from public.cajas where estado = 'abierta') then
    perform public._error('Ya hay una caja abierta.');
  end if;
  insert into public.cajas (monto_inicial, abierta_por)
  values (coalesce(p_monto_inicial, 0), auth.uid())
  returning id into v_id;
  return v_id;
exception when unique_violation then
  perform public._error('Ya hay una caja abierta.');
end $$;

create or replace function public.registrar_venta_local(
  p_items       jsonb,
  p_medio_pago  public.medio_pago,
  p_cliente_id  bigint default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_caja   bigint;
  v_venta  bigint;
  v_total  numeric;
begin
  perform public._requerir_rol('admin', 'caja');
  select id into v_caja from public.cajas where estado = 'abierta' for share;
  if v_caja is null then
    perform public._error('Abrí la caja antes de vender.');
  end if;
  if p_medio_pago is null then
    perform public._error('Indicá el medio de pago.');
  end if;
  if p_medio_pago = 'fiado' and p_cliente_id is null then
    perform public._error('Para vender fiado elegí el cliente.');
  end if;
  if p_cliente_id is not null and not exists (select 1 from public.clientes where id = p_cliente_id and activo) then
    perform public._error('El cliente no existe o está inactivo.');
  end if;

  insert into public.ventas_local (caja_id, cliente_id, medio_pago, total, creado_por)
  values (v_caja, p_cliente_id, p_medio_pago, 0, auth.uid())
  returning id into v_venta;

  v_total := public._descontar_items(p_items, 'venta_local', null, v_venta);
  update public.ventas_local set total = v_total where id = v_venta;

  if p_medio_pago = 'fiado' then
    update public.clientes set saldo = saldo + v_total where id = p_cliente_id;
  end if;

  return jsonb_build_object('venta_id', v_venta, 'total', v_total, 'caja_id', v_caja);
end $$;

create or replace function public.anular_venta_local(p_venta_id bigint, p_motivo text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_rol   public.rol_usuario := public._requerir_rol('admin', 'caja');
  v_venta public.ventas_local%rowtype;
  v_caja  public.estado_caja;
begin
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
  select estado into v_caja from public.cajas where id = v_venta.caja_id;
  if v_caja = 'cerrada' then
    -- con la caja cerrada se descuadraría el cierre ya hecho
    perform public._error('La caja de esa venta ya está cerrada.');
  end if;

  update public.ventas_local
  set anulada = true, anulada_at = now(), anulada_motivo = trim(p_motivo)
  where id = p_venta_id;

  if v_venta.medio_pago = 'fiado' then
    update public.clientes set saldo = saldo - v_venta.total where id = v_venta.cliente_id;
  end if;

  perform public._devolver_items(null, p_venta_id, trim(p_motivo));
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

  select * into v_caja from public.cajas where estado = 'abierta' for update;
  if not found then
    perform public._error('No hay ninguna caja abierta.');
  end if;

  update public.cajas c set
    estado              = 'cerrada',
    cerrada_por         = auth.uid(),
    cerrada_at          = now(),
    total_efectivo      = t.efectivo,
    total_mercado_pago  = t.mp,
    total_transferencia = t.transf,
    total_fiado         = t.fiado,
    total_otro          = t.otro,
    cobros_fiado_efectivo = f.efectivo,
    efectivo_esperado   = c.monto_inicial + t.efectivo + f.efectivo,
    efectivo_contado    = p_efectivo_contado,
    diferencia          = p_efectivo_contado - (c.monto_inicial + t.efectivo + f.efectivo),
    notas               = nullif(trim(p_notas), '')
  from (
    select
      coalesce(sum(total) filter (where medio_pago = 'efectivo'), 0)      as efectivo,
      coalesce(sum(total) filter (where medio_pago = 'mercado_pago'), 0)  as mp,
      coalesce(sum(total) filter (where medio_pago = 'transferencia'), 0) as transf,
      coalesce(sum(total) filter (where medio_pago = 'fiado'), 0)         as fiado,
      coalesce(sum(total) filter (where medio_pago = 'otro'), 0)          as otro
    from public.ventas_local where caja_id = v_caja.id and not anulada
  ) t,
  (
    select coalesce(sum(monto) filter (where medio_pago = 'efectivo'), 0) as efectivo
    from public.pagos_fiado where caja_id = v_caja.id
  ) f
  where c.id = v_caja.id
  returning c.* into v_caja;

  return v_caja;
end $$;

-- =====================================================================
-- Fiado / cuenta corriente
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

  select saldo into v_saldo from public.clientes where id = p_cliente_id for update;
  if not found then
    perform public._error('El cliente no existe.');
  end if;
  if round(p_monto, 2) > v_saldo then
    perform public._error(format('El pago supera la deuda del cliente (%s).', v_saldo));
  end if;

  select id into v_caja from public.cajas where estado = 'abierta';

  insert into public.pagos_fiado (cliente_id, monto, medio_pago, caja_id, nota, usuario_id)
  values (p_cliente_id, round(p_monto, 2), p_medio_pago, v_caja, nullif(trim(p_nota), ''), auth.uid());

  update public.clientes set saldo = saldo - round(p_monto, 2)
  where id = p_cliente_id
  returning saldo into v_saldo;

  return v_saldo;
end $$;

-- =====================================================================
-- Administración de usuarios
-- Los usuarios se crean en Supabase → Authentication; acá el admin les asigna rol.
-- =====================================================================
create or replace function public.usuarios_sin_perfil()
returns table (id uuid, email text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._requerir_rol('admin');
  return query
    select u.id, u.email::text, u.created_at
    from auth.users u
    left join public.perfiles p on p.id = u.id
    where p.id is null
    order by u.created_at desc;
end $$;

-- =====================================================================
-- Permisos de ejecución
-- =====================================================================
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.configuracion_publica(),
  public.catalogo_publico(),
  public.crear_pedido_publico(text, text, text, text, jsonb, text)
to anon, authenticated;

grant execute on function
  public.rol_actual(), public.reparto_actual(), public.es_admin(), public.es_staff_local(),
  public.verificar_stock(jsonb),
  public.crear_pedido(bigint, jsonb, bigint, text),
  public.asignar_reparto(bigint, bigint),
  public.cambiar_estado_pedido(bigint, public.estado_pedido),
  public.marcar_entregado(bigint, public.medio_pago),
  public.cancelar_pedido(bigint, text),
  public.ajustar_stock(bigint, public.tipo_movimiento, numeric, text),
  public.abrir_caja(numeric),
  public.registrar_venta_local(jsonb, public.medio_pago, bigint),
  public.anular_venta_local(bigint, text),
  public.cerrar_caja(numeric, text),
  public.registrar_pago_fiado(bigint, numeric, public.medio_pago, text),
  public.usuarios_sin_perfil()
to authenticated;
