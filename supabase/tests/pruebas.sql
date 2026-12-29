\set ON_ERROR_STOP 1
-- datos base (como postgres, igual que el SQL editor de Supabase)
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000000a','admin@x'),
 ('00000000-0000-0000-0000-00000000000c','caja@x'),
 ('00000000-0000-0000-0000-000000000001','rep1@x'),
 ('00000000-0000-0000-0000-000000000002','rep2@x'),
 ('00000000-0000-0000-0000-0000000000ff','nuevo@x');
insert into repartos (nombre) values ('Reparto 1'),('Reparto 2'),('Reparto 3');
insert into perfiles (id,nombre,rol,reparto_id) values
 ('00000000-0000-0000-0000-00000000000a','Admin','admin',null),
 ('00000000-0000-0000-0000-00000000000c','Caja','caja',null),
 ('00000000-0000-0000-0000-000000000001','Rep1','repartidor',1),
 ('00000000-0000-0000-0000-000000000002','Rep2','repartidor',2);

create or replace function pg_temp.como(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); end $$;

-- ===== admin
select pg_temp.como('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into productos (nombre, unidad, precio, stock_minimo) values ('Pollo entero','kg',3500,10),('Pata muslo','kg',4200,5),('Huevos maple','unidad',5000,2);
\echo -- admin intenta tocar stock directo (debe fallar)
\set ON_ERROR_STOP 0
update productos set stock = 999 where id = 1;
\set ON_ERROR_STOP 1
select ajustar_stock(1,'ingreso',50,'compra');
select ajustar_stock(2,'ingreso',20,null);
select ajustar_stock(3,'ingreso',10,null);
insert into clientes (nombre,apellido,telefono,direccion,reparto_id) values ('Ana','Pérez','1122334455','Calle 1',1),('Beto','Gómez','1199998888','Calle 2',2);
select crear_pedido(1, '[{"producto_id":1,"cantidad":2.5},{"producto_id":2,"cantidad":1},{"producto_id":1,"cantidad":0.5}]');
select * from verificar_stock('[{"producto_id":1,"cantidad":100},{"producto_id":3,"cantidad":2}]');
\echo -- pedido sin stock (debe fallar)
\set ON_ERROR_STOP 0
select crear_pedido(1, '[{"producto_id":1,"cantidad":1000}]');
select crear_pedido(1, '[{"producto_id":3,"cantidad":1.5}]');
\set ON_ERROR_STOP 1
select id,nombre,stock from productos order by id;
reset role;

-- ===== público
set role anon;
select * from catalogo_publico();
select crear_pedido_publico('Carla Ruiz','11 5555-6666','Av. Siempre Viva 742',1,'[{"producto_id":3,"cantidad":2}]','tocar timbre');
\echo -- anon no puede leer tablas (debe fallar)
\set ON_ERROR_STOP 0
select * from productos;
select crear_pedido(1,'[{"producto_id":1,"cantidad":1}]');
\set ON_ERROR_STOP 1
reset role;

-- ===== repartidor 1
select pg_temp.como('00000000-0000-0000-0000-000000000001');
set role authenticated;
select id, cliente_id, reparto_id, estado, total from pedidos;   -- solo el del reparto 1
select count(*) as clientes_visibles from clientes;
\set ON_ERROR_STOP 0
select crear_pedido(2,'[{"producto_id":1,"cantidad":1}]');  -- cliente de reparto 2: falla
select cancelar_pedido(1);                                   -- falla
\set ON_ERROR_STOP 1
select cambiar_estado_pedido(1,'en_reparto');
select marcar_entregado(1,'fiado');
reset role;

-- ===== repartidor 2 no ve el pedido 1
select pg_temp.como('00000000-0000-0000-0000-000000000002');
set role authenticated;
select count(*) as pedidos_visibles_rep2 from pedidos;
reset role;

-- ===== caja
select pg_temp.como('00000000-0000-0000-0000-00000000000c');
set role authenticated;
\set ON_ERROR_STOP 0
select registrar_venta_local('[{"producto_id":1,"cantidad":1}]','[{"medio_pago":"efectivo","monto":3500}]');  -- sin caja: falla
\set ON_ERROR_STOP 1
select abrir_caja(10000, 'mediodia');
select registrar_venta_local('[{"producto_id":1,"cantidad":2}]','[{"medio_pago":"efectivo","monto":7000}]');
select registrar_venta_local('[{"producto_id":2,"cantidad":1}]','[{"medio_pago":"mercado_pago","monto":4200}]');
select registrar_venta_local('[{"producto_id":2,"cantidad":1}]','[{"medio_pago":"efectivo","monto":4200}]');
select anular_venta_local(3,'error de carga');
select nombre, saldo from clientes order by id;
select registrar_pago_fiado(1, 5000, 'efectivo', 'pago parcial');
select cancelar_pedido(4, 'cliente no contesta');
select id, estado, total_efectivo, total_mercado_pago, cobros_fiado_efectivo, efectivo_esperado, efectivo_contado, diferencia
  from cerrar_caja(24000);
select id,nombre,stock from productos order by id;
reset role;

-- consistencia: stock = suma de movimientos
select p.nombre, p.stock, sum(m.cantidad) as suma_movimientos, p.stock = sum(m.cantidad) as ok
from productos p join movimientos_stock m on m.producto_id = p.id group by p.id order by p.id;
