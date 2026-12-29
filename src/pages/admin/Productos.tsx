import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoCantidad, formatoPesos } from '../../lib/formato'
import type { Producto, Unidad } from '../../lib/tipos'

// Los números se editan como texto para que el campo pueda quedar vacío mientras se escribe.
type Borrador = Pick<Producto, 'nombre' | 'descripcion' | 'unidad' | 'activo' | 'visible_web'> & {
  precio: string
  stock_minimo: string
  stock_inicial: string
  reserva_local: string
}

const VACIO: Borrador = { nombre: '', descripcion: '', unidad: 'kg', precio: '', stock_minimo: '', stock_inicial: '', reserva_local: '', activo: true, visible_web: true }

const aBorrador = (p: Producto): Borrador => ({
  nombre: p.nombre, descripcion: p.descripcion, unidad: p.unidad, activo: p.activo, visible_web: p.visible_web,
  precio: String(Number(p.precio)), stock_minimo: String(Number(p.stock_minimo)), stock_inicial: '',
  reserva_local: String(Number(p.reserva_local)),
})
const num = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))

export default function Productos() {
  const [productos, setProductos] = useState<Producto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editando, setEditando] = useState<{ id: number | null; datos: Borrador } | null>(null)
  const [moviendo, setMoviendo] = useState<Producto | null>(null)
  const [filtro, setFiltro] = useState('')

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('productos').select('*').order('nombre')
    if (error) setError(mensajeError(error))
    else setProductos(data as Producto[])
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    if (!editando) return
    setError(null)
    const d = editando.datos
    if (d.precio.trim() === '') return setError('Poné el precio.')
    let error
    if (editando.id) {
      ;({ error } = await supabase.from('productos').update({
        nombre: d.nombre, descripcion: d.descripcion || null, unidad: d.unidad, activo: d.activo,
        visible_web: d.visible_web, precio: num(d.precio), stock_minimo: num(d.stock_minimo),
        reserva_local: num(d.reserva_local),
      }).eq('id', editando.id))
    } else {
      // alta + stock inicial en una sola transacción de la base
      const alta = await supabase.rpc('crear_producto', {
        p_nombre: d.nombre, p_unidad: d.unidad, p_precio: num(d.precio), p_stock_inicial: num(d.stock_inicial),
        p_stock_minimo: num(d.stock_minimo), p_descripcion: d.descripcion || null, p_visible_web: d.visible_web,
      })
      error = alta.error
      // crear_producto lo da de alta activo y sin reserva: lo demás se ajusta a continuación
      if (!error && (!d.activo || num(d.reserva_local) > 0)) {
        ;({ error } = await supabase.from('productos')
          .update({ activo: d.activo, reserva_local: num(d.reserva_local) }).eq('id', alta.data as number))
      }
    }
    if (error) return setError(error.code === '23505' ? 'Ya existe un producto con ese nombre.' : mensajeError(error))
    setEditando(null)
    cargar()
  }

  const visibles = productos.filter((p) => p.nombre.toLowerCase().includes(filtro.toLowerCase()))

  return (
    <section>
      <div className="encabezado">
        <h1>Productos y stock</h1>
        <button onClick={() => setEditando({ id: null, datos: VACIO })}>+ Nuevo producto</button>
      </div>
      <input placeholder="Buscar…" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Producto</th><th>Precio</th><th>Stock</th><th>Mínimo</th><th>Reserva local</th><th>Web</th><th></th>
          </tr>
        </thead>
        <tbody>
          {visibles.map((p) => (
            <tr key={p.id} className={!p.activo ? 'inactivo' : Number(p.stock) <= Number(p.stock_minimo) ? 'alerta' : ''}>
              <td>{p.nombre}{!p.activo && ' (inactivo)'}</td>
              <td>{formatoPesos(p.precio)} / {p.unidad === 'kg' ? 'kg' : 'u.'}</td>
              <td>{formatoCantidad(p.stock, p.unidad)}</td>
              <td>{formatoCantidad(p.stock_minimo, p.unidad)}</td>
              <td>{Number(p.reserva_local) > 0 ? formatoCantidad(p.reserva_local, p.unidad) : '—'}</td>
              <td>{p.visible_web ? 'Sí' : 'No'}</td>
              <td className="acciones">
                <button className="secundario" onClick={() => setMoviendo(p)}>Stock</button>
                <button className="secundario" onClick={() => setEditando({ id: p.id, datos: aBorrador(p) })}>Editar</button>
              </td>
            </tr>
          ))}
          {visibles.length === 0 && (
            <tr><td colSpan={7} className="vacio">No hay productos.</td></tr>
          )}
        </tbody>
      </table>

      {editando && (
        <div className="modal" onClick={() => setEditando(null)}>
          <form className="tarjeta" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
            <h2>{editando.id ? 'Editar producto' : 'Nuevo producto'}</h2>
            <label>Nombre
              <input required value={editando.datos.nombre}
                onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, nombre: e.target.value } })} />
            </label>
            <label>Descripción
              <input value={editando.datos.descripcion ?? ''}
                onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, descripcion: e.target.value } })} />
            </label>
            <div className="fila">
              <label>Se vende por
                <select value={editando.datos.unidad}
                  onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, unidad: e.target.value as Unidad } })}>
                  <option value="kg">Kilo</option>
                  <option value="unidad">Unidad</option>
                </select>
              </label>
              <label>Precio
                <input type="number" inputMode="decimal" min="0" step="0.01" required placeholder="0" value={editando.datos.precio}
                  onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, precio: e.target.value } })} />
              </label>
              <label>Stock mínimo
                <input type="number" inputMode="decimal" min="0" step={editando.datos.unidad === 'kg' ? '0.001' : '1'} placeholder="0" value={editando.datos.stock_minimo}
                  onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, stock_minimo: e.target.value } })} />
              </label>
              {!editando.id && (
                <label>Stock inicial
                  <input type="number" inputMode="decimal" min="0" step={editando.datos.unidad === 'kg' ? '0.001' : '1'} placeholder="0" value={editando.datos.stock_inicial}
                    onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, stock_inicial: e.target.value } })} />
                </label>
              )}
            </div>
            <label>Reserva para el local
              <input type="number" inputMode="decimal" min="0" step={editando.datos.unidad === 'kg' ? '0.001' : '1'} placeholder="0" value={editando.datos.reserva_local}
                onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, reserva_local: e.target.value } })} />
              <span className="ayuda">La página de encargos y los pedidos para reparto no pueden usar esta cantidad: queda solo para vender en el local. Con 0 no se reserva nada.</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={editando.datos.visible_web}
                onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, visible_web: e.target.checked } })} />
              Mostrar en la página pública
            </label>
            <label className="check">
              <input type="checkbox" checked={editando.datos.activo}
                onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, activo: e.target.checked } })} />
              Activo
            </label>
            {editando.id && <p className="ayuda">Para cambiar el stock usá el botón “Stock” (queda registrado el movimiento).</p>}
            <div className="acciones">
              <button type="button" className="secundario" onClick={() => setEditando(null)}>Cancelar</button>
              <button type="submit">Guardar</button>
            </div>
          </form>
        </div>
      )}

      {moviendo && (
        <MovimientoStock producto={moviendo} onCerrar={() => setMoviendo(null)} onListo={() => { setMoviendo(null); cargar() }} />
      )}
    </section>
  )
}

function MovimientoStock({ producto, onCerrar, onListo }: { producto: Producto; onCerrar: () => void; onListo: () => void }) {
  const [tipo, setTipo] = useState<'ingreso' | 'ajuste'>('ingreso')
  const [cantidad, setCantidad] = useState('')
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [movimientos, setMovimientos] = useState<{ id: number; tipo: string; cantidad: number; stock_resultante: number; motivo: string | null; created_at: string }[]>([])

  useEffect(() => {
    supabase.from('movimientos_stock')
      .select('id, tipo, cantidad, stock_resultante, motivo, created_at')
      .eq('producto_id', producto.id).order('created_at', { ascending: false }).limit(15)
      .then(({ data }) => setMovimientos(data ?? []))
  }, [producto.id])

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    // El cálculo lo hace la base (ajustar_stock): acá solo se manda el pedido de cambio.
    const { error } = await supabase.rpc('ajustar_stock', {
      p_producto_id: producto.id,
      p_tipo: tipo,
      p_cantidad: Number(cantidad),
      p_motivo: motivo || null,
    })
    if (error) return setError(mensajeError(error))
    onListo()
  }

  return (
    <div className="modal" onClick={onCerrar}>
      <form className="tarjeta" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <h2>Stock de {producto.nombre}</h2>
        <p>Stock actual: <strong>{formatoCantidad(producto.stock, producto.unidad)}</strong></p>
        <div className="fila">
          <label>Movimiento
            <select value={tipo} onChange={(e) => setTipo(e.target.value as 'ingreso' | 'ajuste')}>
              <option value="ingreso">Ingreso de mercadería</option>
              <option value="ajuste">Ajuste (merma, conteo…)</option>
            </select>
          </label>
          <label>Cantidad {tipo === 'ajuste' && '(negativa para restar)'}
            <input type="number" step={producto.unidad === 'kg' ? '0.001' : '1'} required value={cantidad}
              onChange={(e) => setCantidad(e.target.value)} />
          </label>
        </div>
        <label>Motivo {tipo === 'ajuste' && '(obligatorio)'}
          <input value={motivo} required={tipo === 'ajuste'} onChange={(e) => setMotivo(e.target.value)} />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="acciones">
          <button type="button" className="secundario" onClick={onCerrar}>Cerrar</button>
          <button type="submit">Registrar</button>
        </div>
        {movimientos.length > 0 && (
          <>
            <h3>Últimos movimientos</h3>
            <table className="compacta">
              <tbody>
                {movimientos.map((m) => (
                  <tr key={m.id}>
                    <td>{new Date(m.created_at).toLocaleString('es-AR')}</td>
                    <td>{m.tipo.replace('_', ' ')}</td>
                    <td className={Number(m.cantidad) < 0 ? 'negativo' : 'positivo'}>{formatoCantidad(m.cantidad)}</td>
                    <td>→ {formatoCantidad(m.stock_resultante)}</td>
                    <td>{m.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </form>
    </div>
  )
}
