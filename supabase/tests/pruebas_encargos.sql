\set ON_ERROR_STOP 1
set role anon;
select * from localidades_publicas();
select * from catalogo_publico();
select crear_pedido_publico('María  José López','342 155-1234','San Martín 1234',2,'[{"producto_id":1,"cantidad":1.5},{"producto_id":3,"cantidad":2}]','después de las 18');
\set ON_ERROR_STOP 0
select crear_pedido_publico('María','342 155-1234','San Martín 1234',null,'[{"producto_id":1,"cantidad":1}]');
select exportar_backup();
\set ON_ERROR_STOP 1
reset role;
select id, nombre, apellido, telefono, localidad_id from clientes where telefono='3421551234';
select id, entrega_nombre, entrega_localidad, total from pedidos order by id desc limit 1;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
set role authenticated;
select crear_producto('Milanesa de pollo','kg',6500,12.5,2,null,true);
\set ON_ERROR_STOP 0
select crear_producto('milanesa de pollo','kg',1,0);
\set ON_ERROR_STOP 1
create temp table bk as select exportar_backup() as b;
select jsonb_object_keys(b->'datos') k, jsonb_array_length(b->'datos'->jsonb_object_keys(b->'datos')) from bk;
reset role;
create temp table antes as select (select count(*) from pedidos) p, (select sum(stock) from productos) s, (select sum(saldo) from clientes) sal;
-- ensuciar datos y restaurar
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
set role authenticated;
select ajustar_stock(1,'ingreso',100,null);
select restaurar_backup((select b from bk), 'RESTAURAR');
reset role;
select (select count(*) from pedidos) = p as pedidos_ok, (select sum(stock) from productos) = s as stock_ok, (select sum(saldo) from clientes) = sal as saldo_ok from antes;
select p.nombre, p.stock = sum(m.cantidad) as consistente from productos p join movimientos_stock m on m.producto_id=p.id group by p.id order by p.id;
-- las secuencias siguen bien: nuevo pedido después de restaurar
set role anon;
select crear_pedido_publico('Pepe Argento','3424000000','Calle 9',1,'[{"producto_id":2,"cantidad":1}]');
reset role;
select count(*) as perfiles from perfiles;
