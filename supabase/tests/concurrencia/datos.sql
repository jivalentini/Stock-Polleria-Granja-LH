-- Solo para la base LOCAL de prueba: usuarios, productos y clientes inventados.
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
do $$ begin if not exists(select 1 from pg_roles where rolname='authenticator') then create role authenticator login noinherit; end if; end $$;
grant anon, authenticated to authenticator;
insert into repartos(nombre) values('Reparto 1'),('Reparto 2'),('Reparto 3');
insert into auth.users(id,email) select ('00000000-0000-0000-0000-00000000000'||i)::uuid, i||'@x' from generate_series(1,8) i;
insert into perfiles(id,nombre,rol,reparto_id) select ('00000000-0000-0000-0000-00000000000'||i)::uuid,'U'||i,(case when i<=2 then 'admin' when i<=5 then 'caja' else 'repartidor' end)::rol_usuario, case when i>5 then i-5 end from generate_series(1,8) i;
insert into productos(nombre,unidad,precio,stock) select 'Prod '||i,'kg',1000+i*10,100000 from generate_series(1,8) i;
insert into productos(nombre,unidad,precio,stock) values('Escaso','unidad',500,10);
insert into movimientos_stock(producto_id,tipo,cantidad,stock_resultante) select id,'ingreso',stock,stock from productos;
insert into clientes(nombre,apellido,telefono,direccion,reparto_id) select 'Cli'||i,'Ape'||i,(3420000000+i)::text,'Calle '||i,1+(i%3) from generate_series(1,60) i;
insert into cajas(monto_inicial) values(0);
