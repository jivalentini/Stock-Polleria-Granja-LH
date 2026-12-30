import { useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoPesos } from '../../lib/formato'
import { centavos, fechaHora, num, TURNO_ETIQUETA, type CajaDia, type ResumenCaja, type Turno } from '../../lib/caja'
import { useAuth } from '../../auth/AuthProvider'
import { esAdmin } from '../../lib/tipos'
import { Salidas, Ventas } from './Movimientos'

export function Diferencia({ monto }: { monto: number }) {
  if (monto === 0) return <span className="positivo">Justo</span>
  return monto < 0
    ? <span className="negativo">Faltan {formatoPesos(-monto)}</span>
    : <span className="sobra">Sobran {formatoPesos(monto)}</span>
}

export function AbrirCaja({ onAbierta }: { onAbierta: () => void }) {
  const [turno, setTurno] = useState<Turno>(new Date().getHours() < 15 ? 'mediodia' : 'tarde')
  const [monto, setMonto] = useState('')
  const [ultimo, setUltimo] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    supabase.from('cajas').select('efectivo_contado').eq('estado', 'cerrada').order('id', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => setUltimo(data?.efectivo_contado ?? null))
  }, [])

  async function abrir(e: FormEvent) {
    e.preventDefault()
    setEnviando(true)
    const { error } = await supabase.rpc('abrir_caja', { p_monto_inicial: num(monto), p_turno: turno })
    setEnviando(false)
    if (error) return setError(mensajeError(error))
    onAbierta()
  }

  return (
    <form className="tarjeta plana abrir" onSubmit={abrir}>
      <h2>Abrir caja</h2>
      <div className="fila">
        <label>Turno
          <select value={turno} onChange={(e) => setTurno(e.target.value as Turno)}>
            {Object.entries(TURNO_ETIQUETA).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
        <label>Efectivo con el que arranca
          <input type="number" inputMode="decimal" min="0" step="0.01" required value={monto} onChange={(e) => setMonto(e.target.value)} />
        </label>
        <button type="submit" disabled={enviando}>{enviando ? 'Abriendo…' : 'Abrir caja'}</button>
      </div>
      {ultimo !== null && (
        <p className="ayuda">En el último cierre se contaron {formatoPesos(ultimo)}.{' '}
          <button type="button" className="enlace" onClick={() => setMonto(String(ultimo))}>Usar ese monto</button>
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

/** Cuenta del efectivo renglón por renglón, igual que la hace la base. */
function CuentaEfectivo({ inicial, r }: { inicial: number; r: ResumenCaja }) {
  return (
    <table className="compacta completa">
      <tbody>
        <tr><td>Efectivo inicial</td><td className="derecha">{formatoPesos(inicial)}</td></tr>
        <tr><td>Ventas en efectivo</td><td className="derecha">+ {formatoPesos(r.efectivo)}</td></tr>
        <tr><td>Cobros de fiado en efectivo</td><td className="derecha">+ {formatoPesos(r.cobros_fiado_efectivo)}</td></tr>
        <tr><td>Salidas de efectivo</td><td className="derecha">− {formatoPesos(r.salidas)}</td></tr>
        <tr className="total"><td>Tiene que haber</td><td className="derecha">{formatoPesos(r.efectivo_esperado)}</td></tr>
      </tbody>
    </table>
  )
}

function OtrosMedios({ r }: { r: ResumenCaja }) {
  return (
    <table className="compacta completa">
      <tbody>
        <tr><td>Mercado Pago</td><td className="derecha">{formatoPesos(r.mercado_pago)}</td></tr>
        <tr><td>Transferencia</td><td className="derecha">{formatoPesos(r.transferencia)}</td></tr>
        <tr><td>Fiado</td><td className="derecha">{formatoPesos(r.fiado)}</td></tr>
        <tr><td>Otro</td><td className="derecha">{formatoPesos(r.otro)}</td></tr>
        <tr className="total">
          <td>Total vendido, con efectivo ({r.ventas} {Number(r.ventas) === 1 ? 'venta' : 'ventas'})</td>
          <td className="derecha">{formatoPesos([r.efectivo, r.mercado_pago, r.transferencia, r.fiado, r.otro].reduce((s, n) => s + centavos(n), 0) / 100)}</td>
        </tr>
      </tbody>
    </table>
  )
}

export function CerrarCaja({ caja, resumen, onCerrada }: { caja: CajaDia; resumen: ResumenCaja; onCerrada: (c: CajaDia) => void }) {
  const [contado, setContado] = useState('')
  const [notas, setNotas] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function cerrar(e: FormEvent) {
    e.preventDefault()
    setEnviando(true)
    const { data, error } = await supabase.rpc('cerrar_caja', { p_efectivo_contado: num(contado), p_notas: notas || null })
    setEnviando(false)
    if (error) return setError(mensajeError(error))
    onCerrada(data as CajaDia)
  }

  return (
    <>
      <div className="dos-columnas">
        <div><h2>Efectivo</h2><CuentaEfectivo inicial={caja.monto_inicial} r={resumen} /></div>
        <div><h2>Otros medios</h2><OtrosMedios r={resumen} /></div>
      </div>
      <form className="tarjeta plana" onSubmit={cerrar} style={{ marginTop: '1rem' }}>
        <div className="fila">
          <label>Efectivo que contaste
            <input type="number" inputMode="decimal" min="0" step="0.01" required value={contado} onChange={(e) => setContado(e.target.value)} />
          </label>
          <label>Nota (opcional)<input value={notas} onChange={(e) => setNotas(e.target.value)} /></label>
          <button type="submit" disabled={enviando}>{enviando ? 'Cerrando…' : 'Cerrar caja'}</button>
        </div>
        {contado !== '' && <p className="saldo"><Diferencia monto={(centavos(num(contado)) - centavos(resumen.efectivo_esperado)) / 100} /></p>}
        <p className="ayuda">Una vez cerrada no se le pueden agregar ni anular ventas.</p>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  )
}

/** Cierres anteriores. Al tocar uno se ve el detalle con sus ventas y salidas. */
export function Cierres() {
  const { perfil } = useAuth()
  const [cajas, setCajas] = useState<CajaDia[] | null>(null)
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [ver, setVer] = useState<CajaDia | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('cajas').select('*').eq('estado', 'cerrada').order('id', { ascending: false }).limit(60)
      .then(({ data, error }) => (error ? setError(mensajeError(error)) : setCajas(data as CajaDia[])))
  }, [])

  useEffect(() => {
    // Solo el admin puede leer los nombres de los demás usuarios
    if (!esAdmin(perfil?.rol)) return
    supabase.from('perfiles').select('id, nombre')
      .then(({ data }) => setNombres(Object.fromEntries((data ?? []).map((p) => [p.id, p.nombre]))))
  }, [perfil?.rol])

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="tabla-ancha">
        <table className="completa">
          <thead><tr><th>Cierre</th><th>Turno</th><th className="derecha">Efectivo</th><th className="derecha">Otros medios</th><th className="derecha">Salidas</th><th className="derecha">Contado</th><th>Diferencia</th><th></th></tr></thead>
          <tbody>
            {cajas?.map((c) => (
              <tr key={c.id}>
                <td>{c.cerrada_at && fechaHora(c.cerrada_at)}{c.cerrada_por && nombres[c.cerrada_por] && <><br /><span className="ayuda">{nombres[c.cerrada_por]}</span></>}</td>
                <td>{c.turno ? TURNO_ETIQUETA[c.turno] : '—'}</td>
                <td className="derecha">{formatoPesos(c.total_efectivo ?? 0)}</td>
                <td className="derecha">{formatoPesos([c.total_mercado_pago, c.total_transferencia, c.total_fiado, c.total_otro].reduce<number>((s, n) => s + centavos(n ?? 0), 0) / 100)}</td>
                <td className="derecha">{formatoPesos(c.total_salidas ?? 0)}</td>
                <td className="derecha">{formatoPesos(c.efectivo_contado ?? 0)}</td>
                <td><Diferencia monto={Number(c.diferencia)} /></td>
                <td><button className="secundario" onClick={() => setVer(c)}>Ver</button></td>
              </tr>
            ))}
            {cajas?.length === 0 && <tr><td colSpan={8} className="vacio">Todavía no se cerró ninguna caja.</td></tr>}
          </tbody>
        </table>
      </div>
      {ver && <DetalleCierre caja={ver} onCerrar={() => setVer(null)} />}
    </>
  )
}

export function DetalleCierre({ caja: c, onCerrar }: { caja: CajaDia; onCerrar: () => void }) {
  const [r, setR] = useState<ResumenCaja | null>(null)
  useEffect(() => {
    supabase.rpc('resumen_caja', { p_caja_id: c.id }).maybeSingle().then(({ data }) => setR(data as ResumenCaja | null))
  }, [c.id])

  return (
    <div className="modal" onClick={onCerrar}>
      <div className="tarjeta ancha" role="dialog" aria-label="Detalle del cierre" onClick={(e) => e.stopPropagation()}>
        <div className="encabezado">
          <h2>Cierre {c.turno && `· ${TURNO_ETIQUETA[c.turno]}`}</h2>
          <button className="secundario" onClick={onCerrar}>Cerrar</button>
        </div>
        <p className="ayuda">Abierta {fechaHora(c.abierta_at)}{c.cerrada_at && ` · Cerrada ${fechaHora(c.cerrada_at)}`}</p>
        <p className="saldo">Se contaron {formatoPesos(c.efectivo_contado ?? 0)}. <Diferencia monto={Number(c.diferencia)} /></p>
        {c.notas && <p className="aviso">{c.notas}</p>}
        {r && <div className="dos-columnas"><CuentaEfectivo inicial={c.monto_inicial} r={r} /><OtrosMedios r={r} /></div>}
        <h3>Ventas</h3>
        <Ventas cajaId={c.id} editable={false} />
        <h3>Salidas de efectivo</h3>
        <Salidas cajaId={c.id} editable={false} />
      </div>
    </div>
  )
}
