import { formatoPrecio } from '../lib/formato'
import { agrupar } from '../lib/productos'

export interface ProductoLista { id: number; nombre: string; precio: number; unidad: string; categoria: string | null; categoria_nota: string | null }

/** "Huevo N°1 - Cajón (12 maples)" → columna "Huevo N°1", fila "Cajón (12 maples)" */
const partir = (nombre: string) => {
  const partes = nombre.split(' - ')
  return partes.length === 2 ? { columna: partes[0].trim(), fila: partes[1].trim() } : null
}
const sinRepetir = (xs: string[]) => [...new Set(xs)]

/** Lista de precios por apartado. Si todos los productos de un apartado se llaman "Columna - Fila", se arma una tabla. */
export default function ListaPrecios({ productos }: { productos: ProductoLista[] }) {
  return (
    <section className="lista-precios">
      <h2 className="titulo-lista">Lista de precios</h2>
      {agrupar(productos, (p) => p.categoria).map((g) => {
        const nota = g.productos[0].categoria_nota
        const partes = g.productos.map((p) => ({ p, ...partir(p.nombre) }))
        const columnas = sinRepetir(partes.map((x) => x.columna ?? ''))
        const esTabla = columnas.length > 1 && !columnas.includes('')
        return (
          <section key={g.nombre} className="apartado">
            <h3>{g.nombre}{nota && <span>{nota}</span>}</h3>
            {esTabla ? (
              <table>
                <thead><tr><td />{columnas.map((c) => <th key={c} scope="col"><span>{c}</span></th>)}</tr></thead>
                <tbody>
                  {sinRepetir(partes.map((x) => x.fila!)).map((f) => (
                    <tr key={f}>
                      <th scope="row"><Nombre texto={f} /></th>
                      {columnas.map((c) => {
                        const x = partes.find((y) => y.columna === c && y.fila === f)
                        return <td key={c}>{x ? <Precio p={x.p} /> : '—'}</td>
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <ul>
                {g.productos.map((p) => (
                  <li key={p.id}>
                    {/* la aclaración ya está en el título del apartado */}
                    <span>{nota && p.nombre.endsWith(` ${nota}`) ? p.nombre.slice(0, -nota.length - 1) : p.nombre}</span>
                    <Precio p={p} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </section>
  )
}

const Precio = ({ p }: { p: ProductoLista }) => (
  <span className="pildora">{formatoPrecio(p.precio)}{p.unidad === 'kg' && <small> /kg</small>}</span>
)

/** Lo que está entre paréntesis al final va más chico. */
function Nombre({ texto }: { texto: string }) {
  const m = texto.match(/^(.*?)\s*\(([^)]*)\)$/)
  return m ? <>{m[1]} <small>{m[2]}</small></> : <>{texto}</>
}
