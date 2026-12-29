import {rpc,sql,pool,rnd,cuadra} from './lib.mjs'
const it=(id,c)=>[{producto_id:id,cantidad:c}]
const res=r=>r.reduce((a,x)=>{const k=x.err?x.err.code+' '+x.err.message:'ok';a[k]=(a[k]??0)+1;return a},{})
const ped=(c,p,q,u=1)=>rpc(u,'crear_pedido',{p_cliente_id:c,p_items:it(p,q)})
const web=(n,t,p=1,q=1,nota)=>rpc(0,'crear_pedido_publico',{p_nombre:n,p_telefono:t,p_direccion:'Dir '+n,p_localidad_id:1,p_items:it(p,q),p_notas:nota})
// B stock escaso
console.log('B 40 a la vez por 10 u.',res(await Promise.all(Array.from({length:40},(_,i)=>i%2?ped(1+i,9,1,1+i%5):web('E'+i,'34266600'+(10+i),9,1)))),sql('select stock from productos where id=9'))
// C1 mismo teléfono nuevo a la vez, x20 rondas
let dup=0;for(let i=0;i<20;i++){const t='34277700'+(10+i);await Promise.all([web('Ana Uno',t),web('Ana Uno',t)]);if(sql(`select id from clientes where telefono='${t}'`).length>1)dup++}
console.log('C1 rondas con cliente duplicado:',dup,'/20')
// C2 teléfono ya cargado con otro nombre
await web('Pedro Distinto','3420000005')
console.log('C2',sql(`select p.entrega_nombre,p.entrega_direccion,c.nombre||' '||c.apellido cliente,c.direccion from pedidos p join clientes c on c.id=p.cliente_id where entrega_nombre like 'Pedro%'`))
// C3 teléfono escrito con otro formato
await web('Cli7 Ape7','+54 9 3420000007');await web('Cli7 Ape7','0342 0000007')
console.log('C3',sql(`select id,nombre,telefono from clientes where nombre='Cli7'`))
console.log('C4 misma clave x5 a la vez', res(await (async()=>{const k=crypto.randomUUID();return Promise.all(Array.from({length:5},()=>rpc(1,'crear_pedido',{p_cliente_id:12,p_items:it(4,2),p_clave:k})))})()), sql('select count(*) n from pedidos where cliente_id=12 and id in (select pedido_id from pedido_items where producto_id=4)'), 'web', res(await (async()=>{const k=crypto.randomUUID();return Promise.all(Array.from({length:5},()=>rpc(0,'crear_pedido_publico',{p_nombre:'Clave Web',p_telefono:'3428881111',p_direccion:'x',p_localidad_id:1,p_items:it(4,2),p_clave:k})))})()), sql("select count(*) n from pedidos where entrega_nombre='Clave Web'"))
// D carreras sobre el mismo pedido
const D={};for(let i=0;i<60;i++){const c=1+rnd(60);const {ok}=await ped(c,2,1);const id=ok.pedido_id
 const s0=+sql(`select saldo from clientes where id=${c}`)[0].saldo
 const r=await Promise.all([rpc(1,'cancelar_pedido',{p_pedido_id:id}),rpc(3,'cancelar_pedido',{p_pedido_id:id}),rpc(2,'marcar_entregado',{p_pedido_id:id,p_medio_pago:'fiado'}),rpc(4,'marcar_entregado',{p_pedido_id:id,p_medio_pago:'fiado'}),rpc(5,'cambiar_estado_pedido',{p_pedido_id:id,p_estado:'preparado'}),rpc(5,'asignar_reparto',{p_pedido_id:id,p_reparto_id:2})].sort(()=>Math.random()-.5))
 const f=r.slice(0,4)
 const p=sql(`select estado,total,cliente_id,(select count(*) from movimientos_stock m where m.pedido_id=p.id and tipo='anulacion') dev from pedidos p where id=${id}`)[0]
 const ds=+sql(`select saldo from clientes where id=${c}`)[0].saldo-s0
 const bien=p.cliente_id==c&&(p.estado=='cancelado'?p.dev==1&&ds==0:p.estado=='entregado'&&p.dev==0&&ds==+p.total)
 const k=p.estado+(bien?' coherente':' MAL');D[k]=(D[k]??0)+1}
console.log('D',D,'stock',cuadra())
// F reintento tras corte
await ped(10,3,2);await ped(10,3,2)
console.log('F pedidos tras reintento:',sql('select count(*) n from pedidos where cliente_id=10 and id in (select pedido_id from pedido_items where producto_id=3)'))
// E todo mezclado
const base=sql('select sum(saldo) s from clientes')[0].s, fi0=sql(`select coalesce(sum(total),0) t from pedidos where medio_pago='fiado'`)[0].t
const ids=[];const ac=Array.from({length:3000},(_,k)=>async()=>{const c=1+rnd(6),u=1+rnd(5),x=rnd(10)
 const items=[1,2,3,4,5,6,7,8].sort(()=>Math.random()-.5).slice(0,1+rnd(5)).map(id=>({producto_id:id,cantidad:1+rnd(3)}))
 if(x<4||!ids.length){const r=await rpc(u,'crear_pedido',{p_cliente_id:c,p_items:items,p_notas:'E'+k});if(r.ok)ids.push(r.ok.pedido_id);return r}
 if(x<5)return rpc(0,'crear_pedido_publico',{p_nombre:'Cli Web',p_telefono:String(3420000000+c),p_direccion:'d',p_localidad_id:1,p_items:items,p_notas:'E'+k})
 const id=ids[Math.max(0,ids.length-1-rnd(8))]
 if(x<6)return rpc(u,'cancelar_pedido',{p_pedido_id:id})
 if(x<7)return rpc(u,'marcar_entregado',{p_pedido_id:id,p_medio_pago:'fiado'})
 if(x<8)return rpc(u,'cambiar_estado_pedido',{p_pedido_id:id,p_estado:'en_reparto'})
 const tot=items.reduce((s,i)=>s+i.cantidad*(1000+i.producto_id*10),0)
 return rpc(u,'registrar_venta_local',{p_items:items,p_pagos:[{medio_pago:'fiado',monto:tot}],p_cliente_id:c,p_clave:crypto.randomUUID()})})
const r=await pool(50,ac);const a=res(r)
console.log('E',a)
console.log('E pedidos sin productos o total mal:',sql(`select id from pedidos p where total<>coalesce((select sum(subtotal) from pedido_items i where i.pedido_id=p.id),0) or not exists(select 1 from pedido_items i where i.pedido_id=p.id)`).length,'saldo cuadra:',sql(`select (select sum(saldo) from clientes)=(select coalesce(sum(total),0) from pedidos where medio_pago='fiado')+(select coalesce(sum(monto),0) from venta_pagos where medio_pago='fiado') ok`)[0].ok,'stock',cuadra())
