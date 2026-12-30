import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../lib/supabase'
import { formatoPesos } from '../lib/formato'
import { centavos } from '../lib/caja'
import type { Cliente, MedioPago } from '../lib/tipos'

interface Movimiento { fecha: string; concepto: string; detalle: string | null; debe: number; haber: number; saldo: number }
interface Deuda { tipo: 'pedido' | 'venta' | 'cargo'; id: number; fecha: string; detalle: string | null; monto: number; pendiente: number }

const MEDIOS: { valor: Exclude<MedioPago, 'fiado'>; texto: string }[] = [
  { valor: 'efectivo', texto: 'Efectivo' },
  { valor: 'transferencia', texto: 'Transferencia' },
  { valor: 'mercado_pago', texto: 'Mercado Pago' },
  { valor: 'otro', texto: 'Otro' },
]

const NOMBRE_DEUDA = { pedido: 'Pedido', venta: 'Venta en el local', cargo: 'Deuda cargada a mano' }
const clave = (d: Deuda) => `${d.tipo}-${d.id}`

const num = (s: string) => Number(s.replace(',', '.'))

/** Cuenta corriente de un cliente: saldo, historial, registrar pagos y sumar deuda. */
export default function CuentaCliente({ cliente, onCerrar, onCambio }: { cliente: Cliente; onCerrar: () => void; onCambio: () => void }) {
  const [saldo, setSaldo] = useState(Number(cliente.saldo))
  const [movs, setMovs] = useState<Movimiento[]>([])
  const [deudas, setDeudas] = useState<Deuda[]>([])
  const [elegidas, setElegidas] = useState<string[]>([])
  const [accion, setAccion] = useState<'pago' | 'deuda'>('pago')
  const [monto, setMonto] = useState('')
  const [medio, setMedio] = useState<Exclude<MedioPago, 'fiado'>>('efectivo')
  const [texto, setTexto] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const cargar = useCallback(async () => {
    const [historial, pendientes] = await Promise.all([
      supabase.rpc('historial_cuenta', { p_cliente_id: cliente.id }),
      supabase.rpc('deudas_cliente', { p_cliente_id: cliente.id }),
    ])
    const error = historial.error ?? pendientes.error
    if (error) return setError(mensajeError(error))
    setMovs(historial.data ?? [])
    setDeudas((pendientes.data ?? []) as Deuda[])
  }, [cliente.id])

  useEffect(() => {
    cargar()
  }, [cargar])

  const sumaDe = (claves: string[]) => deudas.filter((d) => claves.includes(clave(d))).reduce((s, d) => s + centavos(d.pendiente), 0) / 100
  // Al elegir, el monto se completa con lo que falta; se puede bajar si paga una parte.
  function elegir(claves: string[]) {
    setElegidas(claves)
    setMonto(claves.length ? String(sumaDe(claves)) : '')
  }

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null); setAviso(null)
    const m = num(monto)
    if (!(m > 0)) return setError('Poné un monto mayor a cero.')
    const pagadas = deudas.filter((d) => elegidas.includes(clave(d)))
    if (accion === 'pago' && pagadas.length === 0) return setError('Elegí qué está pagando.')
    setEnviando(true)
    // El saldo lo calcula y guarda la base; acá solo se manda el movimiento.
    const { data, error } = accion === 'pago'
      ? await supabase.rpc('registrar_pago_fiado', { p_cliente_id: cliente.id, p_monto: m, p_medio_pago: medio, p_nota: texto || null, p_deudas: pagadas.map(({ tipo, id }) => ({ tipo, id })) })
      : await supabase.rpc('registrar_deuda', { p_cliente_id: cliente.id, p_monto: m, p_motivo: texto })
    setEnviando(false)
    if (error) return setError(mensajeError(error))
    setSaldo(Number(data))
    setAviso(accion === 'pago' ? `Pago de ${formatoPesos(m)} registrado.` : `Se sumaron ${formatoPesos(m)} a la deuda.`)
    setMonto(''); setTexto(''); setElegidas([])
    cargar()
    onCambio()
  }

  return (
    <div className="modal" onClick={onCerrar}>
      <div className="tarjeta ancha" onClick={(e) => e.stopPropagation()}>
        <div className="encabezado">
          <h2>Cuenta de {cliente.nombre} {cliente.apellido}</h2>
          <button className="secundario" onClick={onCerrar}>Cerrar</button>
        </div>
        <p className="saldo">
          {saldo > 0 ? <>Debe <strong className="negativo">{formatoPesos(saldo)}</strong></> : <>No debe nada</>}
        </p>

        <form onSubmit={enviar} className="plana-form">
          <div className="pestanas">
            <button type="button" className={accion === 'pago' ? '' : 'secundario'} onClick={() => setAccion('pago')}>Registrar pago</button>
            <button type="button" className={accion === 'deuda' ? '' : 'secundario'} onClick={() => setAccion('deuda')}>Sumar deuda</button>
          </div>
          {accion === 'pago' && deudas.length > 0 && (
            <fieldset className="deudas">
              <legend>Qué está pagando</legend>
              {deudas.map((d) => (
                <label key={clave(d)} className="check">
                  <input type="checkbox" checked={elegidas.includes(clave(d))}
                    onChange={(e) => elegir(e.target.checked ? [...elegidas, clave(d)] : elegidas.filter((k) => k !== clave(d)))} />
                  <span className="que">{NOMBRE_DEUDA[d.tipo]}{d.tipo !== 'cargo' && ` #${d.id}`}
                    <span className="ayuda"> · {new Date(d.fecha).toLocaleDateString('es-AR')}{d.detalle && ` · ${d.detalle}`}</span>
                  </span>
                  <span className="derecha">{formatoPesos(d.pendiente)}
                    {Number(d.pendiente) < Number(d.monto) && <span className="ayuda"> de {formatoPesos(d.monto)}</span>}
                  </span>
                </label>
              ))}
              {deudas.length > 1 && <button type="button" className="enlace" onClick={() => elegir(deudas.map(clave))}>Paga todo ({formatoPesos(saldo)})</button>}
            </fieldset>
          )}
          <div className="fila">
            <label>Monto
              <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" required value={monto} onChange={(e) => setMonto(e.target.value)} />
            </label>
            {accion === 'pago' && (
              <label>Cómo pagó
                <select value={medio} onChange={(e) => setMedio(e.target.value as Exclude<MedioPago, 'fiado'>)}>
                  {MEDIOS.map((x) => <option key={x.valor} value={x.valor}>{x.texto}</option>)}
                </select>
              </label>
            )}
          </div>
          <label>{accion === 'pago' ? 'Nota (opcional)' : 'Motivo (obligatorio)'}
            <input required={accion === 'deuda'} placeholder={accion === 'deuda' ? 'Ej.: deuda anterior, mercadería sin pedido…' : ''}
              value={texto} onChange={(e) => setTexto(e.target.value)} />
          </label>
          {accion === 'pago' && elegidas.length > 1 && num(monto) < sumaDe(elegidas) && (
            <p className="ayuda">No alcanza para todo lo elegido: se cancela primero lo más viejo.</p>
          )}
          {error && <p className="error">{error}</p>}
          {aviso && <p className="positivo">{aviso}</p>}
          <div className="acciones">
            <button type="submit" disabled={enviando}>{enviando ? 'Guardando…' : accion === 'pago' ? 'Registrar pago' : 'Sumar a la deuda'}</button>
          </div>
        </form>

        <h3>Movimientos</h3>
        {movs.length === 0 ? (
          <p className="ayuda">Todavía no tiene movimientos en su cuenta.</p>
        ) : (
          <table className="compacta">
            <thead><tr><th>Fecha</th><th>Concepto</th><th className="derecha">Debe</th><th className="derecha">Pagó</th><th className="derecha">Saldo</th></tr></thead>
            <tbody>
              {movs.map((m, i) => (
                <tr key={i}>
                  <td>{new Date(m.fecha).toLocaleDateString('es-AR')}</td>
                  <td>{m.concepto}{m.detalle && <span className="ayuda"> · {m.detalle}</span>}</td>
                  <td className="derecha">{Number(m.debe) ? formatoPesos(m.debe) : ''}</td>
                  <td className="derecha positivo">{Number(m.haber) ? formatoPesos(m.haber) : ''}</td>
                  <td className="derecha">{formatoPesos(m.saldo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
