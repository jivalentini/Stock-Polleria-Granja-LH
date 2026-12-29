import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoCantidad, formatoPesos } from '../../lib/formato'
import { MEDIO_ETIQUETA } from '../../lib/pedidos'
import { fechaHora, hora, num, useProductos, type ItemProducto } from '../../lib/caja'
import { useTicket } from '../../components/Ticket'
import type { MedioPago } from '../../lib/tipos'
import { GrillaProductos, itemsDe, ListaElegidos, sinStock, type Cantidades } from './SelectorProductos'

const detalle = (items: ItemProducto[]) =>
  items.map((i) => `${formatoCantidad(i.cantidad, i.productos?.unidad)} ${i.productos?.nombre ?? ''}`).join(', ')

// ---------- ventas ----------
interface Venta {
  id: number
  created_at: string
  total: number
  anulada: boolean
  anulada_motivo: string | null
  clientes: { nombre: string; apellido: string } | null
  venta_items: ItemProducto[]
  venta_pagos: { medio_pago: MedioPago; monto: number }[]
}

/** Ventas de una caja. Si la caja está abierta se pueden anular (con motivo). */
export function Ventas({ cajaId, editable, onCambio }: { cajaId: number; editable: boolean; onCambio?: () => void }) {
  const [ventas, setVentas] = useState<Venta[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [anulando, setAnulando] = useState<{ id: number; motivo: string } | null>(null)
  const [enviando, setEnviando] = useState(false)
  const { imprimir, ticket, error: errorTicket, preparando } = useTicket()

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('ventas_local')
      .select('id, created_at, total, anulada, anulada_motivo, clientes(nombre, apellido), ' +
        'venta_items(cantidad, productos(nombre, unidad)), venta_pagos(medio_pago, monto)')
      .eq('caja_id', cajaId).order('id', { ascending: false })
    if (error) setError(mensajeError(error))
    else setVentas(data as unknown as Venta[])
  }, [cajaId])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function anular(e: FormEvent) {
    e.preventDefault()
    if (!anulando) return
    setEnviando(true)
    const { error } = await supabase.rpc('anular_venta_local', { p_venta_id: anulando.id, p_motivo: anulando.motivo })
    setEnviando(false)
    if (error) return setError(mensajeError(error))
    setError(null); setAnulando(null)
    cargar()
    onCambio?.()
  }

  return (
    <>
      {(error ?? errorTicket) && <p className="error" role="alert">{error ?? errorTicket}</p>}
      <div className="tabla-ancha">
        <table className="completa">
          <thead><tr><th>Venta</th><th>Productos</th><th>Pago</th><th className="derecha">Total</th><th></th></tr></thead>
          <tbody>
            {ventas?.map((v) => (
              <tr key={v.id} className={v.anulada ? 'anulada' : ''}>
                <td>#{v.id}<br /><span className="ayuda">{hora(v.created_at)}</span></td>
                <td>{detalle(v.venta_items)}{v.anulada && <><br /><span className="motivo">Anulada: {v.anulada_motivo}</span></>}</td>
                <td>
                  {v.venta_pagos.map((p) => (
                    <div key={p.medio_pago}>{MEDIO_ETIQUETA[p.medio_pago]}{v.venta_pagos.length > 1 && ` ${formatoPesos(p.monto)}`}</div>
                  ))}
                  {v.clientes && <span className="ayuda">{v.clientes.nombre} {v.clientes.apellido}</span>}
                </td>
                <td className="derecha">{formatoPesos(v.total)}</td>
                <td className="derecha">
                  {!v.anulada && anulando?.id !== v.id && (
                    <button className="secundario" disabled={preparando} onClick={() => imprimir(v.id)}>Ticket</button>
                  )}{' '}
                  {editable && !v.anulada && (anulando?.id === v.id ? (
                      <form className="entregar" onSubmit={anular}>
                        <input autoFocus required placeholder="Motivo" aria-label="Motivo de la anulación" value={anulando.motivo}
                          onChange={(e) => setAnulando({ id: v.id, motivo: e.target.value })} />
                        <button type="submit" className="peligro" disabled={enviando}>Anular</button>
                        <button type="button" className="secundario" onClick={() => setAnulando(null)}>Volver</button>
                      </form>
                    ) : (
                      <button className="secundario" onClick={() => setAnulando({ id: v.id, motivo: '' })}>Anular</button>
                    ))}
                </td>
              </tr>
            ))}
            {ventas?.length === 0 && <tr><td colSpan={5} className="vacio">No hay ventas en esta caja.</td></tr>}
          </tbody>
        </table>
      </div>
      {editable && <p className="ayuda">Anular una venta devuelve los productos al stock y la saca del cierre.</p>}
      {ticket}
    </>
  )
}

// ---------- salidas de efectivo ----------
interface Salida { id: number; created_at: string; monto: number; motivo: string; anulada: boolean }

export function Salidas({ cajaId, editable, efectivo, onCambio }: {
  cajaId: number; editable: boolean; efectivo?: number; onCambio?: () => void
}) {
  const [salidas, setSalidas] = useState<Salida[] | null>(null)
  const [monto, setMonto] = useState('')
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('salidas_caja').select('id, created_at, monto, motivo, anulada')
      .eq('caja_id', cajaId).order('id', { ascending: false })
    if (error) setError(mensajeError(error))
    else setSalidas(data as Salida[])
  }, [cajaId])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function ejecutar(fn: string, args: Record<string, unknown>) {
    setEnviando(true)
    const { error } = await supabase.rpc(fn, args)
    setEnviando(false)
    setError(error ? mensajeError(error) : null)
    cargar()
    onCambio?.()
    return !error
  }

  async function guardar(e: FormEvent) {
    e.preventDefault()
    if (await ejecutar('registrar_salida_caja', { p_monto: num(monto), p_motivo: motivo })) {
      setMonto(''); setMotivo('')
    }
  }

  return (
    <>
      {editable && (
        <form className="tarjeta plana" onSubmit={guardar}>
          <div className="fila">
            <label>Cuánto sale
              <input type="number" inputMode="decimal" min="0.01" step="0.01" required value={monto} onChange={(e) => setMonto(e.target.value)} />
            </label>
            <label>Para qué
              <input required list="motivos-salida" placeholder="Ej.: bolsas, proveedor, retiro del dueño" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </label>
            <datalist id="motivos-salida"><option value="Pago a proveedor" /><option value="Gastos del local" /><option value="Retiro del dueño" /></datalist>
            <button type="submit" disabled={enviando}>Registrar salida</button>
          </div>
          {efectivo !== undefined && num(monto) > efectivo && (
            <p className="aviso">Según el sistema en la caja hay {formatoPesos(efectivo)}. Revisá el monto antes de guardarlo.</p>
          )}
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="tabla-ancha">
        <table className="completa">
          <thead><tr><th>Hora</th><th>Para qué</th><th className="derecha">Monto</th>{editable && <th></th>}</tr></thead>
          <tbody>
            {salidas?.map((s) => (
              <tr key={s.id} className={s.anulada ? 'anulada' : ''}>
                <td>{hora(s.created_at)}</td>
                <td>{s.motivo}{s.anulada && <span className="motivo"> · Anulada</span>}</td>
                <td className="derecha">{formatoPesos(s.monto)}</td>
                {editable && <td className="derecha">{!s.anulada && <button className="secundario" disabled={enviando} onClick={() => ejecutar('anular_salida_caja', { p_salida_id: s.id })}>Anular</button>}</td>}
              </tr>
            ))}
            {salidas?.length === 0 && <tr><td colSpan={4} className="vacio">No salió efectivo de esta caja.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ---------- consumo interno ----------
const MOTIVOS = ['Rotura', 'Vencido o en mal estado', 'Diferencia de cierre', 'Consumo del local', 'Otro']
interface Consumo { id: number; created_at: string; motivo: string; total: number; anulado: boolean; consumo_items: ItemProducto[] }

/** Productos que salen del stock sin venderse. No suman plata a la caja. */
export function ConsumoInterno() {
  const { productos, error: errorProductos, recargar } = useProductos()
  const [cantidades, setCantidades] = useState<Cantidades>({})
  const [motivo, setMotivo] = useState(MOTIVOS[0])
  const [nota, setNota] = useState('')
  const [consumos, setConsumos] = useState<Consumo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('consumos_internos')
      .select('id, created_at, motivo, total, anulado, consumo_items(cantidad, productos(nombre, unidad))')
      .order('id', { ascending: false }).limit(50)
    if (error) setError(mensajeError(error))
    else setConsumos(data as unknown as Consumo[])
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function ejecutar(fn: string, args: Record<string, unknown>) {
    setEnviando(true)
    const { error } = await supabase.rpc(fn, args)
    setEnviando(false)
    setError(error ? mensajeError(error) : null)
    cargar()
    recargar()
    return !error
  }

  async function guardar(e: FormEvent) {
    e.preventDefault()
    const texto = motivo === 'Otro' ? nota.trim() : [motivo, nota.trim()].filter(Boolean).join(' · ')
    if (await ejecutar('registrar_consumo_interno', { p_items: itemsDe(productos, cantidades), p_motivo: texto })) {
      setCantidades({}); setNota('')
    }
  }

  const faltantes = sinStock(productos, cantidades)
  return (
    <>
      <p className="ayuda">Para lo que se rompe, se vence o hay que ajustar en un cierre: descuenta el stock y no suma plata a la caja.</p>
      <div className="vender">
        <GrillaProductos productos={productos} cantidades={cantidades} onCambio={setCantidades} />
        <form className="tarjeta plana cobro" onSubmit={guardar}>
          <h2>Descontar del stock</h2>
          <ListaElegidos productos={productos} cantidades={cantidades} onCambio={setCantidades} />
          <label>Motivo
            <select value={motivo} onChange={(e) => setMotivo(e.target.value)}>{MOTIVOS.map((m) => <option key={m}>{m}</option>)}</select>
          </label>
          <label>{motivo === 'Otro' ? 'Contá qué pasó' : 'Detalle (opcional)'}
            <input required={motivo === 'Otro'} value={nota} onChange={(e) => setNota(e.target.value)} />
          </label>
          {faltantes.length > 0 && <p className="error">No alcanza el stock de {faltantes.map((p) => p.nombre).join(', ')}.</p>}
          {(error ?? errorProductos) && <p className="error" role="alert">{error ?? errorProductos}</p>}
          <button type="submit" disabled={enviando || itemsDe(productos, cantidades).length === 0 || faltantes.length > 0}>
            {enviando ? 'Guardando…' : 'Descontar'}
          </button>
        </form>
      </div>

      <h2>Últimos consumos</h2>
      <div className="tabla-ancha">
        <table className="completa">
          <thead><tr><th>Fecha</th><th>Productos</th><th>Motivo</th><th className="derecha">A precio de venta</th><th></th></tr></thead>
          <tbody>
            {consumos?.map((c) => (
              <tr key={c.id} className={c.anulado ? 'anulada' : ''}>
                <td>{fechaHora(c.created_at)}</td>
                <td>{detalle(c.consumo_items)}</td>
                <td>{c.motivo}{c.anulado && <span className="motivo"> · Anulado</span>}</td>
                <td className="derecha">{formatoPesos(c.total)}</td>
                <td className="derecha">{!c.anulado && <button className="secundario" disabled={enviando} onClick={() => ejecutar('anular_consumo_interno', { p_consumo_id: c.id })}>Anular</button>}</td>
              </tr>
            ))}
            {consumos?.length === 0 && <tr><td colSpan={5} className="vacio">Todavía no hay consumos internos.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}
