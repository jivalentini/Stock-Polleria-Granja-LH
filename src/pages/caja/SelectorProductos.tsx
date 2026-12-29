import { useState } from 'react'
import { formatoCantidad, formatoPesos } from '../../lib/formato'
import { num, subtotalCentavos } from '../../lib/caja'
import { agrupar } from '../../lib/productos'
import type { Producto } from '../../lib/tipos'

export type Cantidades = Record<number, string>

export const itemsDe = (productos: Producto[], cantidades: Cantidades) =>
  productos.filter((p) => num(cantidades[p.id]) > 0).map((p) => ({ producto_id: p.id, cantidad: num(cantidades[p.id]) }))

export const totalCentavos = (productos: Producto[], cantidades: Cantidades) =>
  productos.reduce((s, p) => s + subtotalCentavos(num(cantidades[p.id]), p.precio), 0)

export const sinStock = (productos: Producto[], cantidades: Cantidades) =>
  productos.filter((p) => num(cantidades[p.id]) > Number(p.stock))

/** Botones de productos: cada toque suma uno. */
export function GrillaProductos({ productos, cantidades, onCambio }: {
  productos: Producto[]; cantidades: Cantidades; onCambio: (c: Cantidades) => void
}) {
  const [filtro, setFiltro] = useState('')
  const visibles = productos.filter((p) => p.nombre.toLowerCase().includes(filtro.trim().toLowerCase()))
  const sumar = (p: Producto) => onCambio({ ...cantidades, [p.id]: String(Math.round((num(cantidades[p.id]) + 1) * 1000) / 1000) })

  return (
    <div>
      <input type="search" aria-label="Buscar producto" placeholder="Buscar producto…" value={filtro}
        onChange={(e) => setFiltro(e.target.value)}
        onKeyDown={(e) => {
          // Enter agrega el producto si la búsqueda dejó uno solo
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (visibles.length === 1 && num(cantidades[visibles[0].id]) + 1 <= Number(visibles[0].stock)) {
            sumar(visibles[0])
            setFiltro('')
          }
        }} />
      {agrupar(visibles, (p) => p.categorias?.nombre).map((g, _, grupos) => (
      <div key={g.nombre}>
        {grupos.length > 1 && <h3>{g.nombre}</h3>}
        <div className="grilla-productos">
        {g.productos.map((p) => {
          const agotado = Number(p.stock) <= 0
          return (
            <button key={p.id} type="button" className={`producto ${num(cantidades[p.id]) > 0 ? 'elegido' : ''}`}
              disabled={num(cantidades[p.id]) + 1 > Number(p.stock) && (agotado || p.unidad === 'unidad')} onClick={() => sumar(p)}>
              <strong>{p.nombre}</strong>
              <span>{formatoPesos(p.precio)}{p.unidad === 'kg' && ' / kg'}</span>
              <small className={agotado ? 'negativo' : ''}>{agotado ? 'Sin stock' : `Hay ${formatoCantidad(p.stock, p.unidad)}`}</small>
            </button>
          )
        })}
        </div>
      </div>
      ))}
      {visibles.length === 0 && <p className="vacio">No hay productos con ese nombre.</p>}
    </div>
  )
}

/** Renglones elegidos, con la cantidad editable. */
export function ListaElegidos({ productos, cantidades, onCambio }: {
  productos: Producto[]; cantidades: Cantidades; onCambio: (c: Cantidades) => void
}) {
  const elegidos = productos.filter((p) => cantidades[p.id] !== undefined)
  function quitar(id: number) {
    const resto = { ...cantidades }
    delete resto[id]
    onCambio(resto)
  }
  if (elegidos.length === 0) return <p className="vacio">Tocá los productos para agregarlos.</p>
  return (
    <ul className="elegidos">
      {elegidos.map((p) => {
        const falta = num(cantidades[p.id]) > Number(p.stock)
        return (
          <li key={p.id}>
            <div className="nombre">
              <strong>{p.nombre}</strong>
              {falta && <small className="negativo">Hay {formatoCantidad(p.stock, p.unidad)}</small>}
            </div>
            <input type="number" inputMode="decimal" min="0" step={p.unidad === 'kg' ? '0.001' : '1'} aria-label={`Cantidad de ${p.nombre}`}
              value={cantidades[p.id]} onChange={(e) => onCambio({ ...cantidades, [p.id]: e.target.value })} />
            <span className="unidad">{p.unidad === 'kg' ? 'kg' : 'u.'}</span>
            <span className="importe">{formatoPesos(subtotalCentavos(num(cantidades[p.id]), p.precio) / 100)}</span>
            <button type="button" className="secundario quitar" aria-label={`Quitar ${p.nombre}`} onClick={() => quitar(p.id)}>×</button>
          </li>
        )
      })}
    </ul>
  )
}
