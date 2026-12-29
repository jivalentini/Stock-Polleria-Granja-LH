import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase, mensajeError, nuevaClave } from '../../lib/supabase'
import { formatoCantidad, formatoPesos } from '../../lib/formato'
import type { Unidad } from '../../lib/tipos'

interface ItemCatalogo { id: number; nombre: string; descripcion: string | null; unidad: Unidad; precio: number; stock_disponible: number }
interface Localidad { id: number; nombre: string }

const paso = (u: Unidad) => (u === 'kg' ? 0.5 : 1)
const redondear = (n: number) => Math.round(n * 1000) / 1000

// Página pública de encargos: sin login. El precio y el stock reales los valida
// la base en crear_pedido_publico; el total de acá es solo informativo.
export default function Catalogo() {
  const [items, setItems] = useState<ItemCatalogo[]>([])
  const [localidades, setLocalidades] = useState<Localidad[]>([])
  const [local, setLocal] = useState<{ nombre_local: string; telefono: string | null; pedidos_web_activos: boolean } | null>(null)
  const [cantidades, setCantidades] = useState<Record<number, string>>({})
  const [datos, setDatos] = useState({ nombre: '', telefono: '', direccion: '', localidad_id: '', notas: '' })
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [confirmado, setConfirmado] = useState<{ pedido_id: number; total: number; aprox: boolean } | null>(null)

  // Si se corta internet y se reintenta el mismo encargo, la clave evita que se cargue dos veces.
  const clave = useRef<string | null>(null)
  const cortado = useRef(false)
  useEffect(() => {
    clave.current = nuevaClave()
    cortado.current = false
  }, [cantidades, datos])

  const cargar = useCallback(async () => {
    const [c, l, cfg] = await Promise.all([
      supabase.rpc('catalogo_publico'),
      supabase.rpc('localidades_publicas'),
      supabase.rpc('configuracion_publica'),
    ])
    if (c.error) setError(mensajeError(c.error))
    else setItems(c.data ?? [])
    setLocalidades(l.data ?? [])
    if (cfg.data?.[0]) setLocal(cfg.data[0])
  }, [])

  useEffect(() => {
    cargar()
    // el stock se refresca solo cada minuto (salvo que haya un envío cortado para reintentar tal cual)
    const t = setInterval(() => { if (!cortado.current) cargar() }, 60_000)
    return () => clearInterval(t)
  }, [cargar])

  const cant = (id: number) => {
    const n = Number((cantidades[id] ?? '').replace(',', '.'))
    return Number.isFinite(n) && n > 0 ? n : 0
  }

  function cambiar(p: ItemCatalogo, valor: number) {
    const v = Math.min(Math.max(0, redondear(valor)), Number(p.stock_disponible))
    setCantidades((c) => ({ ...c, [p.id]: v ? String(v) : '' }))
  }

  const elegidos = items.filter((p) => cant(p.id) > 0)
  const total = elegidos.reduce((s, p) => s + Math.round(cant(p.id) * Number(p.precio) * 100) / 100, 0)
  const hayKg = elegidos.some((p) => p.unidad === 'kg')
  const excedidos = elegidos.filter((p) => cant(p.id) > Number(p.stock_disponible))
  const malEnteros = elegidos.filter((p) => p.unidad === 'unidad' && !Number.isInteger(cant(p.id)))

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (elegidos.length === 0) return setError('Elegí al menos un producto.')
    if (excedidos.length) return setError(`No hay tanto stock de ${excedidos.map((p) => p.nombre).join(', ')}.`)
    if (malEnteros.length) return setError(`${malEnteros.map((p) => p.nombre).join(', ')} va por unidad entera.`)
    setEnviando(true)
    const { data, error } = await supabase.rpc('crear_pedido_publico', {
      p_nombre: datos.nombre,
      p_telefono: datos.telefono,
      p_direccion: datos.direccion,
      p_localidad_id: datos.localidad_id ? Number(datos.localidad_id) : null,
      p_items: elegidos.map((p) => ({ producto_id: p.id, cantidad: cant(p.id) })),
      p_notas: datos.notas || null,
      p_clave: clave.current,
    })
    setEnviando(false)
    if (error && !error.code) {
      // sin código = no hubo respuesta de la base (internet)
      cortado.current = true
      setError('Se cortó la conexión. Volvé a tocar Enviar encargo sin cambiar nada: no se carga dos veces.')
      return
    }
    if (error) {
      setError(mensajeError(error))
      cargar() // por si el stock cambió mientras elegía
      return
    }
    setConfirmado({ ...data, aprox: hayKg })
    setCantidades({})
    cargar()
  }

  const titulo = local?.nombre_local || 'Encargos'

  if (confirmado)
    return (
      <div className="publico">
        <div className="tarjeta confirmado">
          <h1>¡Encargo recibido!</h1>
          <p>Tu número de encargo es <strong>#{confirmado.pedido_id}</strong>.</p>
          <p>Total{confirmado.aprox ? ' aproximado' : ''}: <strong>{formatoPesos(confirmado.total)}</strong></p>
          {confirmado.aprox && <p className="ayuda">El importe final puede variar un poco según el peso real de los productos por kilo.</p>}
          <p className="ayuda">Te vamos a contactar al teléfono que dejaste para coordinar la entrega.{local?.telefono && ` Consultas: ${local.telefono}.`}</p>
          <button onClick={() => setConfirmado(null)}>Hacer otro encargo</button>
        </div>
      </div>
    )

  return (
    <div className="publico">
      <header className="encabezado">
        <h1>{titulo}</h1>
        <Link to="/login" className="discreto">Personal</Link>
      </header>

      {local && !local.pedidos_web_activos ? (
        <p className="tarjeta">Por el momento no estamos tomando encargos por la web.</p>
      ) : (
        <form onSubmit={enviar}>
          <ul className="catalogo">
            {items.map((p) => {
              const disp = Number(p.stock_disponible)
              const elegido = cant(p.id)
              return (
                <li key={p.id} className={disp <= 0 ? 'sin-stock' : elegido > 0 ? 'elegido' : ''}>
                  <strong>{p.nombre}</strong>
                  {p.descripcion && <span className="ayuda">{p.descripcion}</span>}
                  <span className="precio">{formatoPesos(p.precio)} <small>/ {p.unidad === 'kg' ? 'kg' : 'unidad'}</small></span>
                  {p.unidad === 'kg' && <span className="ayuda">Se cobra por peso real</span>}
                  <span className="estado">{disp > 0 ? `Disponible: ${formatoCantidad(disp, p.unidad)}` : 'Sin stock'}</span>
                  {disp > 0 && (
                    <div className="cantidad">
                      <button type="button" className="secundario" aria-label="menos" onClick={() => cambiar(p, elegido - paso(p.unidad))}>−</button>
                      <input
                        type="number" inputMode="decimal" min="0" max={disp} step={p.unidad === 'kg' ? '0.001' : '1'} placeholder="0"
                        value={cantidades[p.id] ?? ''}
                        onChange={(e) => setCantidades((c) => ({ ...c, [p.id]: e.target.value }))}
                        aria-label={`Cantidad de ${p.nombre}`}
                      />
                      <button type="button" className="secundario" aria-label="más" onClick={() => cambiar(p, elegido + paso(p.unidad))}>+</button>
                      <span className="ayuda">{p.unidad === 'kg' ? 'kg' : 'u.'}</span>
                    </div>
                  )}
                  {elegido > 0 && (
                    <span className="subtotal">
                      {p.unidad === 'kg' && '≈ '}{formatoPesos(Math.round(elegido * Number(p.precio) * 100) / 100)}
                    </span>
                  )}
                </li>
              )
            })}
            {items.length === 0 && !error && <li className="vacio">Cargando productos…</li>}
          </ul>

          {elegidos.length > 0 && (
            <a href="#resumen" className="barra-total">
              <span>{elegidos.length} {elegidos.length === 1 ? 'producto' : 'productos'}</span>
              <strong>{formatoPesos(total)}</strong>
              <span>Completar encargo ↓</span>
            </a>
          )}

          <div className="tarjeta resumen" id="resumen">
            <h2>Tu encargo</h2>
            {elegidos.length === 0 ? (
              <p className="ayuda">Todavía no elegiste productos.</p>
            ) : (
              <table className="compacta">
                <tbody>
                  {elegidos.map((p) => (
                    <tr key={p.id}>
                      <td>{p.nombre}</td>
                      <td>{formatoCantidad(cant(p.id), p.unidad)}</td>
                      <td className="derecha">{formatoPesos(Math.round(cant(p.id) * Number(p.precio) * 100) / 100)}</td>
                    </tr>
                  ))}
                  <tr className="total"><td colSpan={2}>{hayKg ? 'Total aproximado' : 'Total'}</td><td className="derecha">{formatoPesos(total)}</td></tr>
                </tbody>
              </table>
            )}
            {hayKg && (
              <p className="ayuda">
                Los productos por kilo se pesan al preparar tu encargo: el peso y el total son aproximados y
                el importe final puede variar un poco según el peso real.
              </p>
            )}

            <label>Nombre y apellido
              <input required autoComplete="name" value={datos.nombre} onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} />
            </label>
            <label>Teléfono
              <input required type="tel" autoComplete="tel" inputMode="tel" placeholder="342 155 1234" value={datos.telefono}
                onChange={(e) => setDatos({ ...datos, telefono: e.target.value })} />
            </label>
            <div className="fila">
              <label>Dirección
                <input required autoComplete="street-address" placeholder="Calle y número" value={datos.direccion}
                  onChange={(e) => setDatos({ ...datos, direccion: e.target.value })} />
              </label>
              <label>Localidad
                <select required value={datos.localidad_id} onChange={(e) => setDatos({ ...datos, localidad_id: e.target.value })}>
                  <option value="">Elegí…</option>
                  {localidades.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}
                </select>
              </label>
            </div>
            <label>Aclaraciones (opcional)
              <input placeholder="Horario, piso, entre calles…" value={datos.notas} onChange={(e) => setDatos({ ...datos, notas: e.target.value })} />
            </label>
            {error && <p className="error">{error}</p>}
            <button type="submit" disabled={enviando || elegidos.length === 0}>
              {enviando ? 'Enviando…' : `Enviar encargo${elegidos.length ? ` · ${hayKg ? '≈ ' : ''}${formatoPesos(total)}` : ''}`}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
