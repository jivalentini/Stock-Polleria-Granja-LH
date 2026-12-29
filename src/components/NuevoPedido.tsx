import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { supabase, mensajeError, nuevaClave } from '../lib/supabase'
import { formatoCantidad, formatoPesos } from '../lib/formato'
import { ordenarProductos, SELECT_PRODUCTO } from '../lib/productos'
import type { Cliente, Producto, Reparto } from '../lib/tipos'

interface Aviso { producto_id: number; nombre: string; solicitado: number; disponible: number; reserva_local: number; alcanza: boolean }

const num = (s: string | undefined) => {
  const n = Number((s ?? '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Carga de un pedido desde el local, con aviso de stock en vivo. El descuento lo hace crear_pedido en la base. */
export default function NuevoPedido({ onCerrar, onCreado }: { onCerrar: () => void; onCreado: () => void }) {
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [productos, setProductos] = useState<Producto[]>([])
  const [repartos, setRepartos] = useState<Reparto[]>([])
  const [buscar, setBuscar] = useState('')
  const [clienteId, setClienteId] = useState<number | null>(null)
  const [repartoId, setRepartoId] = useState<string>('')
  const [cantidades, setCantidades] = useState<Record<number, string>>({})
  const [filtroProd, setFiltroProd] = useState('')
  const [notas, setNotas] = useState('')
  const [avisos, setAvisos] = useState<Aviso[]>([])
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    Promise.all([
      supabase.from('clientes').select('*').eq('activo', true).order('apellido').order('nombre'),
      supabase.from('productos').select(SELECT_PRODUCTO).eq('activo', true),
      supabase.from('repartos').select('*').eq('activo', true).order('nombre'),
    ]).then(([c, p, r]) => {
      setClientes((c.data ?? []) as Cliente[])
      setProductos(ordenarProductos((p.data ?? []) as unknown as Producto[]))
      setRepartos((r.data ?? []) as Reparto[])
    })
  }, [])

  const items = useMemo(
    () => productos.filter((p) => num(cantidades[p.id]) > 0).map((p) => ({ producto_id: p.id, cantidad: num(cantidades[p.id]) })),
    [productos, cantidades],
  )

  // Aviso de stock: la base dice si alcanza (sin descontar nada todavía)
  useEffect(() => {
    if (items.length === 0) {
      setAvisos([])
      return
    }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('verificar_stock_pedido', { p_items: items })
      setAvisos((data ?? []) as Aviso[])
    }, 300)
    return () => clearTimeout(t)
  }, [items])

  // Si se corta internet y se reintenta el mismo pedido, la clave evita que se cargue dos veces.
  const clave = useRef<string | null>(null)
  useEffect(() => {
    clave.current = nuevaClave()
  }, [cantidades, clienteId, repartoId, notas])

  const cliente = clientes.find((c) => c.id === clienteId) ?? null
  const q = buscar.toLowerCase()
  const candidatos = q
    ? clientes.filter((c) => `${c.nombre} ${c.apellido} ${c.telefono ?? ''} ${c.direccion ?? ''}`.toLowerCase().includes(q)).slice(0, 8)
    : []
  const faltantes = avisos.filter((a) => !a.alcanza)
  const total = productos.reduce((s, p) => s + Math.round(num(cantidades[p.id]) * Number(p.precio) * 100) / 100, 0)
  const prodVisibles = productos.filter((p) => p.nombre.toLowerCase().includes(filtroProd.toLowerCase()))

  function elegir(c: Cliente) {
    setClienteId(c.id)
    setRepartoId(c.reparto_id ? String(c.reparto_id) : '')
    setBuscar('')
  }

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!clienteId) return setError('Elegí el cliente.')
    if (items.length === 0) return setError('Agregá al menos un producto.')
    setEnviando(true)
    const { error } = await supabase.rpc('crear_pedido', {
      p_cliente_id: clienteId,
      p_items: items,
      p_reparto_id: repartoId ? Number(repartoId) : null,
      p_notas: notas || null,
      p_clave: clave.current,
    })
    setEnviando(false)
    // sin código = no hubo respuesta de la base (internet)
    if (error) return setError(error.code ? mensajeError(error) : 'Se cortó la conexión. Volvé a tocar Confirmar pedido sin cambiar nada: no se carga dos veces.')
    onCreado()
  }

  return (
    <div className="modal" onClick={onCerrar}>
      <form className="tarjeta ancha" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="encabezado">
          <h2>Nuevo pedido</h2>
          <button type="button" className="secundario" onClick={onCerrar}>Cerrar</button>
        </div>

        {cliente ? (
          <div className="elegido-cliente">
            <div>
              <strong>{cliente.nombre} {cliente.apellido}</strong>
              <span className="ayuda"> · {cliente.telefono} · {cliente.direccion}</span>
            </div>
            <button type="button" className="secundario" onClick={() => setClienteId(null)}>Cambiar</button>
          </div>
        ) : (
          <label>Cliente
            <input autoFocus placeholder="Buscá por nombre, teléfono o dirección…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
            {candidatos.length > 0 && (
              <ul className="sugerencias">
                {candidatos.map((c) => (
                  <li key={c.id}><button type="button" className="secundario" onClick={() => elegir(c)}>
                    {c.apellido}, {c.nombre} <span className="ayuda">{c.telefono} · {c.direccion}</span>
                  </button></li>
                ))}
              </ul>
            )}
            {q && candidatos.length === 0 && <span className="ayuda">No hay clientes con ese dato. Cargalo primero en Clientes.</span>}
          </label>
        )}

        <label>Reparto
          <select value={repartoId} onChange={(e) => setRepartoId(e.target.value)}>
            <option value="">Sin reparto (se asigna después)</option>
            {repartos.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          </select>
        </label>

        <h3>Productos</h3>
        <input placeholder="Filtrar productos…" value={filtroProd} onChange={(e) => setFiltroProd(e.target.value)} />
        <table className="compacta">
          <tbody>
            {prodVisibles.map((p) => {
              const aviso = avisos.find((a) => a.producto_id === p.id)
              return (
                <tr key={p.id} className={aviso && !aviso.alcanza ? 'alerta' : ''}>
                  <td>{p.nombre}<br /><span className="ayuda">{formatoPesos(p.precio)} / {p.unidad === 'kg' ? 'kg' : 'u.'} · disponible {formatoCantidad(Math.max(Number(p.stock) - Number(p.reserva_local), 0), p.unidad)}{Number(p.reserva_local) > 0 && ` (reserva local ${formatoCantidad(p.reserva_local)})`}</span></td>
                  <td style={{ width: '7rem' }}>
                    <input type="number" inputMode="decimal" min="0" step={p.unidad === 'kg' ? '0.001' : '1'} placeholder="0"
                      value={cantidades[p.id] ?? ''} onChange={(e) => setCantidades({ ...cantidades, [p.id]: e.target.value })} />
                  </td>
                  <td className="derecha">{num(cantidades[p.id]) > 0 && formatoPesos(Math.round(num(cantidades[p.id]) * Number(p.precio) * 100) / 100)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>

        {faltantes.length > 0 ? (
          <p className="error">
            Stock insuficiente: {faltantes.map((a) => `${a.nombre} (disponible ${formatoCantidad(a.disponible)}${Number(a.reserva_local) > 0 ? `, sin contar ${formatoCantidad(a.reserva_local)} reservados para el local` : ''}, pediste ${formatoCantidad(a.solicitado)})`).join(' · ')}
          </p>
        ) : (
          items.length > 0 && <p className="positivo">Hay stock para todo el pedido.</p>
        )}

        <label>Notas<input value={notas} onChange={(e) => setNotas(e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        <div className="acciones">
          <strong className="total-pedido">Total {formatoPesos(total)}</strong>
          <button type="submit" disabled={enviando || faltantes.length > 0}>{enviando ? 'Guardando…' : 'Confirmar pedido'}</button>
        </div>
      </form>
    </div>
  )
}
