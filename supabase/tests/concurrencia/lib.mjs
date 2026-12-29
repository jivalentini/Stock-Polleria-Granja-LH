import {createHmac} from 'crypto'; import {execFileSync} from 'child_process'
const b=o=>Buffer.from(typeof o=='string'?o:JSON.stringify(o)).toString('base64url')
export const jwt=i=>{const h=b({alg:'HS256',typ:'JWT'})+'.'+b({role:'authenticated',sub:'00000000-0000-0000-0000-00000000000'+i,exp:4e9});return h+'.'+createHmac('sha256','0123456789012345678901234567890123456789').update(h).digest('base64url')}
const T=Array.from({length:9},(_,i)=>i?jwt(i):null)
export async function rpc(u,fn,args){const r=await fetch('http://127.0.0.1:3111/rpc/'+fn,{method:'POST',headers:{'content-type':'application/json',...(u?{authorization:'Bearer '+T[u]}:{})},body:JSON.stringify(args)});const t=await r.text();const j=t?JSON.parse(t):null;return r.ok?{ok:j??true}:{err:j}}
export const sql=q=>JSON.parse(execFileSync('psql',['-h','/tmp','-p','5544','-U','postgres','-Atq','prueba','-c',`select coalesce(json_agg(x),'[]') from (${q}) x`],{maxBuffer:1e9}).toString())
export const pool=async(n,tasks)=>{const out=[];let i=0;await Promise.all(Array.from({length:n},async()=>{while(i<tasks.length){const k=i++;out[k]=await tasks[k]()}}));return out}
export const rnd=n=>Math.floor(Math.random()*n)
export const cuadra=()=>sql(`select p.id from productos p left join movimientos_stock m on m.producto_id=p.id group by p.id having p.stock<>coalesce(sum(m.cantidad),0) or p.stock<0`).length===0
