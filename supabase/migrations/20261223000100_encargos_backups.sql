-- =====================================================================
-- Localidades, página pública de encargos, alta de producto con stock
-- inicial y backup / restauración desde la app.
-- =====================================================================

-- ---------- localidades ----------
create table public.localidades (
  id          bigint generated always as identity primary key,
  nombre      text not null,
  reparto_id  bigint references public.repartos (id),   -- opcional: si se completa, el encargo entra con ese reparto
  orden       integer not null default 0,
  activo      boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index localidades_nombre_uq on public.localidades (lower(nombre));

insert into public.localidades (nombre, orden) values
  ('Santa Fe', 1), ('Santo Tomé', 2), ('Colastiné', 3), ('Rincón', 4);

alter table public.clientes add column localidad_id bigint references public.localidades (id);
alter table public.pedidos  add column localidad_id bigint references public.localidades (id);
alter table public.pedidos  add column entrega_localidad text;

alter table public.localidades enable row level security;
grant select on public.localidades to authenticated;
grant usage on all sequences in schema public to authenticated;
grant insert (nombre, reparto_id, orden, activo), update (nombre, reparto_id, orden, activo)
  on public.localidades to authenticated;
grant insert (localidad_id), update (localidad_id) on public.clientes to authenticated;

create policy localidades_select on public.localidades
  for select to authenticated using (public.rol_actual() is not null);
create policy localidades_admin on public.localidades
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- ---------- catálogo público: ahora muestra la cantidad disponible ----------
drop function public.catalogo_publico();
create function public.catalogo_publico()
returns table (id bigint, nombre text, descripcion text, unidad public.unidad_medida,
               precio numeric, stock_disponible numeric)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre, p.descripcion, p.unidad, p.precio, trim_scale(p.stock)
  from public.productos p
  where p.activo and p.visible_web
  order by p.nombre
$$;

create function public.localidades_publicas()
returns table (id bigint, nombre text)
language sql stable security definer set search_path = public as $$
  select id, nombre from public.localidades where activo order by orden, nombre
$$;

-- ---------- encargo público (reemplaza la versión anterior) ----------
drop function public.crear_pedido_publico(text, text, text, text, jsonb, text);
create function public.crear_pedido_publico(
  p_nombre        text,          -- nombre y apellido
  p_telefono      text,
  p_direccion     text,
  p_localidad_id  bigint,
  p_items         jsonb,
  p_notas         text default null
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
                              entrega_direccion, localidad_id, entrega_localidad, notas)
  values (v_cliente.id, coalesce(v_localidad.reparto_id, v_cliente.reparto_id), 'web', p_nombre, v_tel,
          p_direccion, v_localidad.id, v_localidad.nombre, p_notas)
  returning id into v_pedido;

  v_total := public._descontar_items(p_items, 'pedido', v_pedido, null, true);
  update public.pedidos set total = v_total where id = v_pedido;

  return jsonb_build_object('pedido_id', v_pedido, 'total', v_total);
end $$;

-- ---------- pedido interno: también guarda la localidad del cliente ----------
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

  if v_rol = 'repartidor' and v_reparto is distinct from public.reparto_actual() then
    perform public._error('Solo podés cargar pedidos de tu reparto.');
  end if;
  if v_reparto is not null and not exists (select 1 from public.repartos where id = v_reparto and activo) then
    perform public._error('El reparto no existe o está inactivo.');
  end if;

  insert into public.pedidos (cliente_id, reparto_id, origen, entrega_nombre, entrega_telefono,
                              entrega_direccion, localidad_id, entrega_localidad, notas, creado_por)
  values (v_cliente.id, v_reparto, 'interno', trim(v_cliente.nombre || ' ' || v_cliente.apellido),
          v_cliente.telefono, v_cliente.direccion, v_cliente.localidad_id,
          (select nombre from public.localidades where id = v_cliente.localidad_id),
          nullif(trim(p_notas), ''), auth.uid())
  returning id into v_pedido;

  v_total := public._descontar_items(p_items, 'pedido', v_pedido, null);
  update public.pedidos set total = v_total where id = v_pedido;

  return jsonb_build_object('pedido_id', v_pedido, 'total', v_total);
end $$;

-- ---------- alta de producto con stock inicial (una sola transacción) ----------
create function public.crear_producto(
  p_nombre        text,
  p_unidad        public.unidad_medida,
  p_precio        numeric,
  p_stock_inicial numeric default 0,
  p_stock_minimo  numeric default 0,
  p_descripcion   text default null,
  p_visible_web   boolean default true
) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform public._requerir_rol('admin');
  if nullif(trim(p_nombre), '') is null then
    perform public._error('Poné el nombre del producto.');
  end if;
  if p_precio is null or p_precio < 0 then
    perform public._error('El precio no es válido.');
  end if;
  if coalesce(p_stock_inicial, 0) < 0 or coalesce(p_stock_minimo, 0) < 0 then
    perform public._error('El stock no puede ser negativo.');
  end if;
  if p_unidad = 'unidad' and coalesce(p_stock_inicial, 0) <> trunc(coalesce(p_stock_inicial, 0)) then
    perform public._error('Un producto por unidad necesita un stock entero.');
  end if;

  begin
    insert into public.productos (nombre, descripcion, unidad, precio, stock_minimo, visible_web)
    values (trim(p_nombre), nullif(trim(p_descripcion), ''), p_unidad, round(p_precio, 2),
            round(coalesce(p_stock_minimo, 0), 3), coalesce(p_visible_web, true))
    returning id into v_id;
  exception when unique_violation then
    perform public._error('Ya existe un producto con ese nombre.');
  end;

  if coalesce(p_stock_inicial, 0) > 0 then
    update public.productos set stock = round(p_stock_inicial, 3) where id = v_id;
    insert into public.movimientos_stock (producto_id, tipo, cantidad, stock_resultante, motivo, usuario_id)
    values (v_id, 'ingreso', round(p_stock_inicial, 3), round(p_stock_inicial, 3), 'Stock inicial', auth.uid());
  end if;
  return v_id;
end $$;

-- =====================================================================
-- Backups desde la app
-- =====================================================================
-- Orden de las tablas: padres antes que hijos (para restaurar).
create function public._tablas_backup()
returns text[] language sql immutable as $$
  select array['configuracion', 'repartos', 'localidades', 'perfiles', 'productos', 'clientes',
               'cajas', 'pedidos', 'pedido_items', 'ventas_local', 'venta_items',
               'pagos_fiado', 'movimientos_stock']
$$;

-- Devuelve TODOS los datos en un único JSON, tomado en un mismo instante (consistente).
create function public.exportar_backup()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t      text;
  v_data jsonb := '{}';
  v_filas jsonb;
begin
  perform public._requerir_rol('admin');
  foreach t in array public._tablas_backup() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id), ''[]'') from public.%I x', t)
      into v_filas;
    v_data := v_data || jsonb_build_object(t, v_filas);
  end loop;

  return jsonb_build_object(
    'formato', 'stock-polleria-backup',
    'version', 1,
    'creado_at', now(),
    'creado_por', (select email from auth.users where id = auth.uid()),
    -- solo de referencia: las cuentas y contraseñas viven en Supabase Auth y no se copian
    'usuarios', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email)), '[]') from auth.users),
    'datos', v_data
  );
end $$;

-- Reemplaza TODOS los datos por los del backup. Irreversible: la app descarga
-- antes un backup del estado actual y pide confirmación escrita.
create function public.restaurar_backup(p_backup jsonb, p_confirmacion text)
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
  public.localidades_publicas(), public.catalogo_publico(),
  public.crear_pedido_publico(text, text, text, bigint, jsonb, text),
  public.crear_producto(text, public.unidad_medida, numeric, numeric, numeric, text, boolean),
  public._tablas_backup(), public.exportar_backup(), public.restaurar_backup(jsonb, text)
from public, anon, authenticated;

grant execute on function
  public.localidades_publicas(), public.catalogo_publico(),
  public.crear_pedido_publico(text, text, text, bigint, jsonb, text)
to anon, authenticated;

grant execute on function
  public.crear_producto(text, public.unidad_medida, numeric, numeric, numeric, text, boolean),
  public.exportar_backup(), public.restaurar_backup(jsonb, text)
to authenticated;
