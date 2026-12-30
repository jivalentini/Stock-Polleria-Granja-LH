-- Rol nuevo: super administrador. Va solo en este archivo porque Postgres no deja
-- usar un valor de enum en la misma transacción que lo agrega.
alter type public.rol_usuario add value if not exists 'super_admin' before 'admin';
