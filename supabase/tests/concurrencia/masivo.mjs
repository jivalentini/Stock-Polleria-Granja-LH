import {rpc,sql,pool,rnd,cuadra} from './lib.mjs'
const N=+process.argv[2]
const esp=[];const tasks=[]
for(let k=0;k<N;k++){
  const web=k%3==0, c=1+rnd(60), u=1+rnd(5)
  const ids=[...Array(8)].map((_,i)=>i+1).sort(()=>Math.random()-.5).slice(0,1+rnd(6))
  const items=ids.map(id=>({producto_id:id,cantidad:(1+rnd(5000))/1000}))
  const e={k,web,items,nota:'T'+k}
  if(web){ if(k%2){e.tel='34255'+String(k).padStart(5,'0');e.nombre='Web'+k+' Test'} else {e.tel=String(3420000000+c);e.cli=c;e.nombre='Cli'+c+' Ape'+c} } else {e.cli=c;e.u=u}
  esp.push(e)
  tasks.push(()=>web?rpc(0,'crear_pedido_publico',{p_nombre:e.nombre,p_telefono:e.tel,p_direccion:'Dir '+k,p_localidad_id:1+k%4,p_items:items,p_notas:e.nota}):rpc(u,'crear_pedido',{p_cliente_id:c,p_items:items,p_notas:e.nota}))
}
const t0=Date.now();const res=await pool(60,tasks);const ms=Date.now()-t0
const db=new Map(sql(`select p.id,p.cliente_id,p.notas,p.total,p.creado_por,p.entrega_nombre,p.entrega_direccion,c.telefono ctel,p.entrega_telefono tel,(select json_object_agg(producto_id,cantidad) from pedido_items i where i.pedido_id=p.id) items from pedidos p join clientes c on c.id=p.cliente_id`).map(p=>[p.id,p]))
let ok=0,mal=[],rech={}
res.forEach((r,k)=>{const e=esp[k]
 if(r.err){rech[r.err.code+' '+r.err.message]=(rech[r.err.code+' '+r.err.message]??0)+1;if([...db.values()].some(p=>p.notas==e.nota))mal.push(['rechazado pero guardado',k]);return}
 const p=db.get(r.ok.pedido_id);if(!p)return mal.push(['perdido',k])
 const itemsOk=Object.keys(p.items).length==e.items.length&&e.items.every(i=>+p.items[i.producto_id]===i.cantidad)
 const cliOk=e.cli?p.cliente_id===e.cli:p.ctel===e.tel
 const quien=e.web?p.creado_por===null&&p.entrega_nombre===e.nombre&&p.entrega_direccion==='Dir '+k&&p.tel===e.tel:p.creado_por.endsWith(String(e.u))&&p.entrega_nombre===`Cli${e.cli} Ape${e.cli}`
 const tot=e.items.reduce((s,i)=>s+Math.round((i.cantidad*(1000+i.producto_id*10))*100+1e-6)/100,0)
 if(p.notas===e.nota&&itemsOk&&cliOk&&quien&&Math.abs(tot-p.total)<.02&&+p.total===+r.ok.total)ok++;else mal.push(['datos',k,itemsOk,cliOk,quien,tot,p.total])})
console.log({N,ms,confirmados:res.filter(r=>r.ok).length,correctos:ok,enBase:db.size,rechazos:rech,mal:mal.slice(0,5),stockCuadra:cuadra()})
