-- Apartados, imágenes, lista de Granja LH y backups. Base recién creada con el stub y las migraciones.
-- Cada control corta con error si falla; al final muestra "CATEGORIAS OK".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@x'), ('00000000-0000-0000-0000-0000000000c1', 'caja@x');
insert into perfiles (id, nombre, rol) values
  ('00000000-0000-0000-0000-0000000000a1', 'Admin', 'super_admin'), ('00000000-0000-0000-0000-0000000000c1', 'Caja', 'caja');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);

-- un producto anterior con un pedido pendiente, y un backup "viejo" (sin apartados ni reserva)
set role authenticated;
select crear_producto('pechuga', 'kg', 5000, 19);
select crear_pedido_publico('Ana Web', '3425550001', 'Calle 1', 1, '[{"producto_id":1,"cantidad":2}]');
reset role;
create temp table viejo as
  select jsonb_set(b, '{datos}', (b->'datos') - 'categorias' || jsonb_build_object('productos',
    (select jsonb_agg(p - 'categoria_id' - 'orden' - 'imagen' - 'reserva_local') from jsonb_array_elements(b->'datos'->'productos') p))) as b
  from (select exportar_backup() as b) x;

\ir ../datos/granja-lh.sql

do $$ begin
  assert (select count(*) from productos where activo) = 19, 'activos';
  assert (select array_agg(nombre order by nombre) from productos where not activo) = array['Alita 15 kg', 'Pan rallado 5 kg', 'pechuga'], 'inactivos';
  assert (select stock from productos where nombre = 'pechuga') = 17, 'no toca el stock anterior';
  assert (select sum(stock) from productos where nombre <> 'pechuga') = 0, 'los nuevos entran en 0';
  assert (select sum(precio) from productos where nombre <> 'pechuga') = 435500, 'suma de precios';
end $$;

-- el pedido anterior se puede cancelar aunque el producto esté inactivo
set role authenticated;
select cancelar_pedido(1, 'prueba');
do $$ begin assert (select stock from productos where id = 1) = 19, 'devuelve stock a un inactivo'; end $$;
update productos set imagen = 'foto.jpg' where nombre = 'Suprema 5 kg';
insert into storage.objects (bucket_id, name) values ('productos', 'foto.jpg');
reset role;

-- público: orden de la lista, sin acceso a tablas
set role anon;
do $$ begin
  assert (select array_agg(distinct categoria) from catalogo_publico()) = array['Condimentos', 'Huevos blancos', 'Pollo y derivados'], 'apartados';
  assert (select nombre from catalogo_publico() limit 1) = 'Pollo Prosavic (5, 6 y 7)', 'orden';
  assert (select imagen from catalogo_publico() where nombre = 'Suprema 5 kg') = 'foto.jpg', 'imagen';
  begin perform 1 from categorias; assert false, 'anon lee categorias'; exception when insufficient_privilege then null; end;
  begin insert into storage.objects (bucket_id, name) values ('productos', 'x'); assert false, 'anon sube';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- caja: ve los apartados, no cambia productos ni imágenes
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
set role authenticated;
do $$ declare n int; begin
  assert (select count(*) from categorias) = 3, 'caja ve apartados';
  update productos set imagen = 'x'; get diagnostics n = row_count; assert n = 0, 'caja cambia imagen';
  delete from storage.objects; get diagnostics n = row_count; assert n = 0, 'caja borra imagen';
  begin insert into storage.objects (bucket_id, name) values ('productos', 'x'); assert false, 'caja sube';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- backups: ida y vuelta, y uno anterior conserva los apartados actuales
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
create temp table nuevo as select exportar_backup() as b;
select restaurar_backup((select b from nuevo), 'RESTAURAR') is not null as restaurado;
do $$ begin assert (select exportar_backup()->'datos' = b->'datos' from nuevo), 'ida y vuelta'; end $$;
select restaurar_backup((select b from viejo), 'RESTAURAR') is not null as restaurado_viejo;
do $$ begin
  assert (select count(*) from categorias) = 3 and (select count(*) from productos) = 1, 'backup viejo';
  assert (select reserva_local from productos) = 0, 'reserva del backup viejo';
end $$;
select 'CATEGORIAS OK' as resultado;
