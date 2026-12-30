-- Fiado: pagos sin elegir (a la más vieja) y eligiendo la deuda; Cobros por reparto baja al pagar.
-- Cada sentencia en su propia transacción (como psql): la imputación se hace al confirmar.
-- Base recién creada con el stub y las migraciones.
-- Cada control corta con error si falla; al final muestra "FIADO COBROS OK".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@x'), ('00000000-0000-0000-0000-0000000000c1', 'caja@x');
insert into repartos (nombre) values ('Reparto 1'), ('Reparto 2');
insert into perfiles (id, nombre, rol) values
  ('00000000-0000-0000-0000-0000000000a1', 'Admin', 'admin'), ('00000000-0000-0000-0000-0000000000c1', 'Caja', 'caja');
insert into clientes (nombre, reparto_id) values ('Ana', 1), ('Beto', 2);

create function pg_temp.ver(p_dia int, p_reparto bigint, p_fiado numeric, p_pagado numeric, p_total numeric, p_caso text)
returns void language plpgsql as $$
declare r record;
begin
  select * into r from cobros_por_reparto((now() at time zone 'America/Argentina/Cordoba')::date - p_dia)
  where reparto_id is not distinct from p_reparto;
  assert r.fiado = p_fiado and r.fiado_pagado = p_pagado and r.total = p_total,
    format('%s: fiado %s, pagado %s, total %s', p_caso, r.fiado, r.fiado_pagado, r.total);
  assert r.total = r.efectivo + r.mercado_pago + r.transferencia + r.fiado + r.fiado_pagado + r.otro, p_caso || ': no suma';
end $$;

-- Ana: 10000 fiado ayer (reparto 1) y 6000 hoy (reparto 2), más 4000 en efectivo hoy. Beto: 3000 fiado hoy.
insert into pedidos (cliente_id, reparto_id, estado, total, entrega_nombre) values
  (1, 1, 'en_reparto', 10000, 'Ana'), (1, 2, 'en_reparto', 6000, 'Ana'), (1, 2, 'en_reparto', 4000, 'Ana'), (2, 2, 'en_reparto', 3000, 'Beto');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select marcar_entregado(1, 'fiado'), marcar_entregado(2, 'fiado'), marcar_entregado(3, 'efectivo'), marcar_entregado(4, 'fiado');
update pedidos set entregado_at = entregado_at - interval '1 day' where id = 1;

set role authenticated;
select pg_temp.ver(1, 1, 10000, 0, 10000, 'ayer sin pagos'), pg_temp.ver(0, 2, 9000, 0, 13000, 'hoy sin pagos');

-- pago parcial: baja lo más viejo, lo de hoy y lo de Beto no se tocan
select registrar_pago_fiado(1, 4000, 'transferencia');
select pg_temp.ver(1, 1, 6000, 4000, 10000, 'parcial ayer'), pg_temp.ver(0, 2, 9000, 0, 13000, 'parcial hoy');

-- con la caja abierta, en efectivo: termina lo de ayer y sigue con lo de hoy. Entra una sola vez, en la caja
select abrir_caja(0, 'tarde');
select registrar_pago_fiado(1, 8000, 'efectivo');
select pg_temp.ver(1, 1, 0, 10000, 10000, 'cruza ayer'), pg_temp.ver(0, 2, 7000, 2000, 13000, 'cruza hoy');
do $$ begin
  assert (select efectivo from cobros_por_reparto((now() at time zone 'America/Argentina/Cordoba')::date) where reparto_id = 2) = 4000, 'efectivo del reparto';
  assert (select cobros_fiado_efectivo from resumen_caja((select id from cajas))) = 8000, 'efectivo de la caja';
  assert (select pendiente from fiado_pendiente_del_dia((now() at time zone 'America/Argentina/Cordoba')::date) where pedido_id = 2) = 4000, 'detalle';
  assert (select count(*) from fiado_pendiente_del_dia((now() at time zone 'America/Argentina/Cordoba')::date)) = 2, 'detalle: solo fiados del día';
end $$;

-- una deuda posterior no cambia lo ya pagado; pagar todo deja en cero
select registrar_deuda(1, 500, 'mercadería');
select pg_temp.ver(0, 2, 7000, 2000, 13000, 'deuda nueva');
select registrar_pago_fiado(1, 4500, 'mercado_pago'), registrar_pago_fiado(2, 3000, 'efectivo');
select pg_temp.ver(0, 2, 0, 9000, 13000, 'todo pagado');

-- una deuda más vieja que el pedido se cancela primero
select registrar_deuda(2, 1000, 'deuda anterior');
reset role;
update cargos_fiado set created_at = created_at - interval '1 hour' where cliente_id = 2;
insert into pedidos (cliente_id, reparto_id, estado, total, entrega_nombre) values (2, 1, 'en_reparto', 2000, 'Beto');
set role authenticated;
select marcar_entregado(5, 'fiado');
select registrar_pago_fiado(2, 1200, 'efectivo');
select pg_temp.ver(0, 1, 1800, 200, 2000, 'deuda a mano primero');
do $$ begin assert (select sum(saldo) from clientes) = 1800, 'saldo de clientes'; end $$;
reset role;

-- ===== eligiendo qué se paga. Carla: pedido 6 (1000) y 7 (2000), y una deuda a mano de 500
insert into clientes (nombre, reparto_id) values ('Carla', 1);
insert into pedidos (cliente_id, reparto_id, estado, total, entrega_nombre) values (3, 2, 'en_reparto', 1000, 'Carla'), (3, 2, 'en_reparto', 2000, 'Carla');
create function pg_temp.falta(p_cliente bigint) returns text language sql as $$
  select coalesce(string_agg(tipo || id || '=' || pendiente::int, ' ' order by tipo desc, id), '') from deudas_cliente(p_cliente) $$;
create function pg_temp.debe_fallar(q text, esperado text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    assert sqlerrm like '%' || esperado || '%', 'otro error: ' || sqlerrm; return; end;
  assert false, 'tenía que fallar: ' || q;
end $$;
set role authenticated;
select marcar_entregado(6, 'fiado');
select marcar_entregado(7, 'fiado');
select registrar_deuda(3, 500, 'bolsas');
-- paga parte del más nuevo: el viejo no se toca
select registrar_pago_fiado(3, 1500, 'efectivo', null, '[{"tipo":"pedido","id":7}]');
do $$ begin assert pg_temp.falta(3) = 'pedido6=1000 pedido7=500 cargo3=500', pg_temp.falta(3); end $$;
select pg_temp.debe_fallar($$select registrar_pago_fiado(3, 501, 'efectivo', null, '[{"tipo":"pedido","id":7}]')$$, 'supera lo que falta de lo elegido');
select pg_temp.debe_fallar($$select registrar_pago_fiado(3, 100, 'efectivo', null, '[{"tipo":"pedido","id":5}]')$$, 'ya está pagada');
select pg_temp.debe_fallar($$select registrar_pago_fiado(3, 100, 'efectivo', null, '[]')$$, 'Elegí qué se está pagando');
do $$ begin assert (select count(*) from pagos_fiado where cliente_id = 3) = 1, 'un error no deja pagos'; end $$;
-- varias juntas, repetidas en la lista no cuentan doble
select registrar_pago_fiado(3, 700, 'transferencia', null, '[{"tipo":"cargo","id":3},{"tipo":"cargo","id":3},{"tipo":"pedido","id":7}]');
do $$ begin
  assert pg_temp.falta(3) = 'pedido6=1000 pedido7=300', pg_temp.falta(3);
  assert exists (select 1 from historial_cuenta(3) where detalle = 'transferencia · deuda cargada a mano, pedido #7'), 'historial';
end $$;

-- venta fiada del local ya pagada que se anula: la plata pasa a lo que sigue debiendo
select crear_producto('pollo', 'unidad', 800, 10);
select registrar_venta_local('[{"producto_id":1,"cantidad":1}]', '[{"medio_pago":"fiado","monto":800}]', 3);
select registrar_pago_fiado(3, 800, 'efectivo', null, '[{"tipo":"venta","id":1}]');
do $$ begin assert pg_temp.falta(3) = 'pedido6=1000 pedido7=300', pg_temp.falta(3); end $$;
select anular_venta_local(1, 'error');
do $$ begin assert pg_temp.falta(3) = 'pedido6=200 pedido7=300', pg_temp.falta(3); end $$;
-- queda plata a favor y la deuda siguiente la usa
select registrar_venta_local('[{"producto_id":1,"cantidad":1}]', '[{"medio_pago":"fiado","monto":800}]', 3);
select registrar_pago_fiado(3, 1300, 'efectivo', null, '[{"tipo":"venta","id":2},{"tipo":"pedido","id":6},{"tipo":"pedido","id":7}]');
select anular_venta_local(2, 'error');
do $$ begin assert (select saldo from clientes where id = 3) = -800, 'a favor'; end $$;
select registrar_deuda(3, 1000, 'nueva');
do $$ begin
  assert pg_temp.falta(3) = 'cargo4=200', pg_temp.falta(3);
  assert not exists (select 1 from clientes c where c.saldo <> (select coalesce(sum(d.pendiente), 0) from deudas_cliente(c.id) d)), 'saldo = suma de lo que falta';
end $$;
reset role;

-- backups: ida y vuelta, y uno anterior sin el detalle
update perfiles set rol = 'super_admin' where nombre = 'Admin';
set role authenticated;
create temp table bk as select exportar_backup() as b;
select restaurar_backup((select b from bk), 'RESTAURAR') is not null as restaurado;
do $$ begin assert (select exportar_backup()->'datos' = b->'datos' from bk), 'ida y vuelta'; end $$;
select restaurar_backup((select b #- '{datos,pagos_fiado_detalle}' from bk), 'RESTAURAR') is not null as anterior;
do $$ begin
  assert not exists (select 1 from clientes c where c.saldo <> (select coalesce(sum(d.pendiente), 0) from deudas_cliente(c.id) d)), 'backup anterior';
end $$;
reset role;

-- solo admin
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
set role authenticated;
do $$ begin
  begin perform fiado_pendiente_del_dia(current_date); assert false, 'caja ve cobros'; exception when assert_failure then raise; when others then
    assert sqlerrm like 'No tenés permiso%', sqlerrm; end;
end $$;
reset role;
select 'FIADO COBROS OK' as resultado;
