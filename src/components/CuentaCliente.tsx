import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../lib/supabase'
import { formatoPesos } from '../lib/formato'
import type { Cliente, MedioPago } from '../lib/tipos'

interface Movimiento { fecha: string; concepto: string; detalle: string | null; debe: number; haber: number; saldo: number }

const MEDIOS: { valor: Exclude<MedioPago, 'fiado'>; texto: string }[] = [
  { valor: 'efectivo', texto: 'Efectivo' },
  { valor: 'transferencia', texto: 'Transferencia' },
  { valor: 'mercado_pago', texto: 'Mercado Pago' },
  { valor: 'otro', texto: 'Otro' },
]

const num = (s: string) => Number(s.replace(',', '.'))

/** Cuenta corriente de un cliente: saldo, historial, registrar pagos y sumar deuda. */
export default function CuentaCliente({ cliente, onCerrar, onCambio }: { cliente: Cliente; onCerrar: () => void; onCambio: () => void }) {
  const [saldo, setSaldo] = useState(Number(cliente.saldo))
  const [movs, setMovs] = useState<Movimiento[]>([])
  const [accion, setAccion] = useState<'pago' | 'deuda'>('pago')
  const [monto, setMonto] = useState('')
  const [medio, setMedio] = useState<Exclude<MedioPago, 'fiado'>>('efectivo')
  const [texto, setTexto] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.rpc('historial_cuenta', { p_cliente_id: cliente.id })
    if (error) setError(mensajeError(error))
    else setMovs(data ?? [])
  }, [cliente.id])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setError(null); setAviso(null)
    const m = num(monto)
    if (!(m > 0)) return setError('Poné un monto mayor a cero.')
    setEnviando(true)
    // El saldo lo calcula y guarda la base; acá solo se manda el movimiento.
    const { data, error } = accion === 'pago'
      ? await supabase.rpc('registrar_pago_fiado', { p_cliente_id: cliente.id, p_monto: m, p_medio_pago: medio, p_nota: texto || null })
      : await supabase.rpc('registrar_deuda', { p_cliente_id: cliente.id, p_monto: m, p_motivo: texto })
    setEnviando(false)
    if (error) return setError(mensajeError(error))
    setSaldo(Number(data))
    setAviso(accion === 'pago' ? `Pago de ${formatoPesos(m)} registrado.` : `Se sumaron ${formatoPesos(m)} a la deuda.`)
    setMonto(''); setTexto('')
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
          {accion === 'pago' && saldo > 0 && (
            <p className="ayuda">
              <button type="button" className="enlace" onClick={() => setMonto(String(saldo))}>Paga todo ({formatoPesos(saldo)})</button>
            </p>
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
