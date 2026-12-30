import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoCantidad, formatoPesos } from '../../lib/formato'
import { agrupar, borrarImagen, ordenarProductos, SELECT_PRODUCTO, subirImagen, urlImagen } from '../../lib/productos'
import type { Producto, Unidad } from '../../lib/tipos'

// Los números se editan como texto para que el campo pueda quedar vacío mientras se escribe.
type Borrador = Pick<Producto, 'nombre' | 'descripcion' | 'unidad' | 'activo' | 'visible_web' | 'imagen'> & {
  categoria_id: string
  orden: string
  foto: File | null
  precio: string
  stock_minimo: string
  stock_inicial: string
  reserva_local: string
}

const VACIO: Borrador = { nombre: '', descripcion: '', unidad: 'kg', precio: '', stock_minimo: '', stock_inicial: '', reserva_local: '', activo: true, visible_web: true, categoria_id: '', orden: '', imagen: null, foto: null }

const aBorrador = (p: Producto): Borrador => ({
  nombre: p.nombre, descripcion: p.descripcion, unidad: p.unidad, activo: p.activo, visible_web: p.visible_web,
  precio: String(Number(p.precio)), stock_minimo: String(Number(p.stock_minimo)), stock_inicial: '',
  reserva_local: String(Number(p.reserva_local)),
  categoria_id: String(p.categoria_id ?? ''), orden: String(p.orden ?? ''), imagen: p.imagen, foto: null,
})
const num = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))

export default function Productos() {
  const [productos, setProductos] = useState<Producto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editando, setEditando] = useState<{ id: number | null; datos: Borrador } | null>(null)
  const [moviendo, setMoviendo] = useState<Producto | null>(null)
  const [conImagen, setConImagen] = useState<Producto | null>(null)
  const [filtro, setFiltro] = useState('')
  const [categorias, setCategorias] = useState<{ id: number; nombre: string }[]>([])
  const [guardando, setGuardando] = useState(false)

  const cargar = useCallback(async () => {
    const [{ data, error }, cats] = await Promise.all([
      supabase.from('productos').select(SELECT_PRODUCTO),
      supabase.from('categorias').select('id, nombre').order('orden'),
    ])
    if (error) setError(mensajeError(error))
    else setProductos(ordenarProductos(data as unknown as Producto[]))
    if (cats.data) setCategorias(cats.data)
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
    const anterior = productos.find((p) => p.id === editando.id)?.imagen ?? null
    let imagen = d.imagen
    setGuardando(true)
    try {
      if (d.foto) imagen = await subirImagen(d.foto)
      await guardarDatos(editando.id, d, imagen)
    } catch (e) {
      // la foto nueva quedó sin usar
      if (d.foto && imagen && imagen !== d.imagen) borrarImagen(imagen)
      setError((e as { code?: string }).code === '23505' ? 'Ya existe un producto con ese nombre.' : mensajeError(e))
      return
    } finally {
      setGuardando(false)
    }
    if (anterior && anterior !== imagen) borrarImagen(anterior)
    setEditando(null)
    cargar()
  }

  async function guardarDatos(id: number | null, d: Borrador, imagen: string | null) {
    const extra = {
      activo: d.activo, reserva_local: num(d.reserva_local), imagen,
      categoria_id: d.categoria_id ? Number(d.categoria_id) : null, orden: d.orden.trim() === '' ? null : Math.round(num(d.orden)),
    }
    if (id) {
      const { error } = await supabase.from('productos').update({
        nombre: d.nombre, descripcion: d.descripcion || null, unidad: d.unidad,
        visible_web: d.visible_web, precio: num(d.precio), stock_minimo: num(d.stock_minimo), ...extra,
      }).eq('id', id)
      if (error) throw error
      return
    }
    // alta + stock inicial en una sola transacción de la base
    const alta = await supabase.rpc('crear_producto', {
      p_nombre: d.nombre, p_unidad: d.unidad, p_precio: num(d.precio), p_stock_inicial: num(d.stock_inicial),
      p_stock_minimo: num(d.stock_minimo), p_descripcion: d.descripcion || null, p_visible_web: d.visible_web,
    })
    if (alta.error) throw alta.error
    // crear_producto no recibe estos datos: se completan a continuación
    const { error } = await supabase.from('productos').update(extra).eq('id', alta.data as number)
    if (error) throw error
  }

  const visibles = productos.filter((p) => p.nombre.toLowerCase().includes(filtro.toLowerCase()))

  return (
    <section>
      <div className="encabezado">
        <h1>Productos y stock</h1>
        <button onClick={() => { setError(null); setEditando({ id: null, datos: VACIO }) }}>+ Nuevo producto</button>
      </div>
      <input placeholder="Buscar…" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
      {error && !editando && <p className="error">{error}</p>}

      <table className="tabla-productos">
        <thead>
          <tr>
            <th>Producto</th><th>Precio</th><th>Stock</th><th>Mínimo</th><th>Reserva local</th><th>Web</th><th></th>
          </tr>
        </thead>
        <tbody>
          {agrupar(visibles, (p) => p.categorias?.nombre).map((g) => (
          <Fragment key={g.nombre}>
          <tr className="grupo"><th colSpan={7} scope="rowgroup">{g.nombre}</th></tr>
          {g.productos.map((p) => (
            <tr key={p.id} className={!p.activo ? 'inactivo' : Number(p.stock) <= Number(p.stock_minimo) ? 'alerta' : ''}>
              <td>{p.imagen ? <img className="miniatura" src={urlImagen(p.imagen)} alt="" loading="lazy" /> : <span className="miniatura" />}{p.nombre}{!p.activo && ' (inactivo)'}</td>
              <td>{formatoPesos(p.precio)} / {p.unidad === 'kg' ? 'kg' : 'u.'}</td>
              <td data-titulo="Stock">{formatoCantidad(p.stock, p.unidad)}</td>
              <td data-titulo="Mínimo">{formatoCantidad(p.stock_minimo, p.unidad)}</td>
              <td data-titulo="Reserva">{Number(p.reserva_local) > 0 ? formatoCantidad(p.reserva_local, p.unidad) : '—'}</td>
              <td data-titulo="Web">{p.visible_web ? 'Sí' : 'No'}</td>
              <td className="acciones">
                <button className="secundario" onClick={() => setMoviendo(p)}>Stock</button>
                <button className="secundario" onClick={() => setConImagen(p)}>Imagen</button>
                <button className="secundario" onClick={() => { setError(null); setEditando({ id: p.id, datos: aBorrador(p) }) }}>Editar</button>
              </td>
            </tr>
          ))}
          </Fragment>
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
              <label>Apartado
                <select value={editando.datos.categoria_id}
                  onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, categoria_id: e.target.value } })}>
                  <option value="">Sin apartado</option>
                  {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </label>
              <label>Posición en la lista
                <input type="number" inputMode="numeric" min="0" step="1" placeholder="Al final" value={editando.datos.orden}
                  onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, orden: e.target.value } })} />
              </label>
            </div>
            <CampoImagen imagen={editando.datos.imagen} foto={editando.datos.foto}
              onCambio={(c) => setEditando({ ...editando, datos: { ...editando.datos, ...c } })} />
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
            {error && <p className="error" role="alert">{error}</p>}
            <div className="acciones">
              <button type="button" className="secundario" onClick={() => setEditando(null)}>Cancelar</button>
              <button type="submit" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
            </div>
          </form>
        </div>
      )}

      {conImagen && (
        <ImagenProducto producto={conImagen} onCerrar={() => setConImagen(null)} onListo={() => { setConImagen(null); cargar() }} />
      )}
      {moviendo && (
        <MovimientoStock producto={moviendo} onCerrar={() => setMoviendo(null)} onListo={() => { setMoviendo(null); cargar() }} />
      )}
    </section>
  )
}

/** Cambia solo la imagen, sin pasar por el resto de los datos del producto. */
function ImagenProducto({ producto, onCerrar, onListo }: { producto: Producto; onCerrar: () => void; onListo: () => void }) {
  const [cambio, setCambio] = useState<{ imagen: string | null; foto: File | null }>({ imagen: producto.imagen, foto: null })
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setGuardando(true)
    let nueva: string | null = null
    try {
      if (cambio.foto) nueva = await subirImagen(cambio.foto)
      const { error } = await supabase.from('productos').update({ imagen: nueva ?? cambio.imagen }).eq('id', producto.id)
      if (error) throw error
    } catch (e) {
      if (nueva) borrarImagen(nueva) // quedó sin usar
      setError(mensajeError(e))
      setGuardando(false)
      return
    }
    if (producto.imagen) borrarImagen(producto.imagen)
    onListo()
  }

  return (
    <div className="modal" onClick={onCerrar}>
      <form className="tarjeta" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <h2>Imagen de {producto.nombre}</h2>
        <CampoImagen grande imagen={cambio.imagen} foto={cambio.foto} onCambio={(c) => setCambio({ ...cambio, ...c })} />
        <p className="ayuda">Es la foto que ven los clientes en la página de encargos. Desde el celular podés sacarla en el momento o elegirla de la galería.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="acciones">
          <button type="button" className="secundario" onClick={onCerrar}>Cancelar</button>
          <button type="submit" disabled={guardando || (!cambio.foto && cambio.imagen === producto.imagen)}>{guardando ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </div>
  )
}

function CampoImagen({ imagen, foto, onCambio, grande }: {
  grande?: boolean
  imagen: string | null; foto: File | null; onCambio: (c: { imagen?: string | null; foto: File | null }) => void
}) {
  const [vista, setVista] = useState<string | null>(null)
  useEffect(() => {
    if (!foto) return setVista(null)
    const url = URL.createObjectURL(foto)
    setVista(url)
    return () => URL.revokeObjectURL(url)
  }, [foto])
  const src = vista ?? (imagen && urlImagen(imagen))
  return (
    <div className={`campo-imagen ${grande ? 'grande' : ''}`}>
      {src ? <img src={src} alt="Imagen del producto" /> : <span className="sin-imagen">Sin imagen</span>}
      <label>{grande ? 'Elegí una foto' : 'Imagen (opcional)'}
        <input type="file" accept="image/*" key={foto ? 'elegida' : 'vacia'}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onCambio({ foto: f }) }} />
      </label>
      {src && <button type="button" className="secundario" onClick={() => onCambio({ imagen: null, foto: null })}>Quitar</button>}
    </div>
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
