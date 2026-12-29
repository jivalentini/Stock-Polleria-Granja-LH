-- Reserva de stock para el local (requiere los datos de pruebas.sql)
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
set role authenticated;
select crear_producto('Maple prueba','unidad',5000,100) as pid \gset
update productos set reserva_local = 20 where id = :pid;
select stock, reserva_local from productos where id = :pid;
reset role;
set role anon;
select nombre, stock_disponible from catalogo_publico() where id = :pid;           -- 80
select crear_pedido_publico('Ana Web','3425550001','Calle 1',1,format('[{"producto_id":%s,"cantidad":81}]', :pid)::jsonb);  -- falla
select crear_pedido_publico('Ana Web','3425550001','Calle 1',1,format('[{"producto_id":%s,"cantidad":80}]', :pid)::jsonb);  -- ok
select nombre, stock_disponible from catalogo_publico() where id = :pid;           -- 0
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
set role authenticated;
select alcanza, disponible, reserva_local from verificar_stock_pedido(format('[{"producto_id":%s,"cantidad":1}]', :pid)::jsonb);  -- f, 0, 20
select crear_pedido(1, format('[{"producto_id":%s,"cantidad":1}]', :pid)::jsonb);  -- falla con aviso de reserva
select stock from productos where id = :pid;   -- 20: el local puede vender los 20
reset role;
