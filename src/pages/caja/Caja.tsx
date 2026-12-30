import { useCallback, useEffect, useState } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoPesos } from '../../lib/formato'
import { fechaHora, TURNO_ETIQUETA, type CajaDia, type ResumenCaja } from '../../lib/caja'
import { useAuth } from '../../auth/AuthProvider'
import { esAdmin } from '../../lib/tipos'
import Vender from './Vender'
import { ConsumoInterno, Salidas, Ventas } from './Movimientos'
import DatosTicket from './DatosTicket'
import { AbrirCaja, CerrarCaja, Cierres, DetalleCierre } from './Cierres'

type Vista = 'vender' | 'ventas' | 'salidas' | 'consumo' | 'cerrar' | 'cierres' | 'ticket'
const VISTAS: { valor: Vista; texto: string; conCaja: boolean; soloAdmin?: boolean }[] = [
  { valor: 'vender', texto: 'Vender', conCaja: true },
  { valor: 'ventas', texto: 'Ventas del turno', conCaja: true },
  { valor: 'salidas', texto: 'Salidas de efectivo', conCaja: true },
  { valor: 'consumo', texto: 'Consumo interno', conCaja: false },
  { valor: 'cerrar', texto: 'Cerrar caja', conCaja: true },
  { valor: 'cierres', texto: 'Cierres anteriores', conCaja: false },
  { valor: 'ticket', texto: 'Datos del ticket', conCaja: false, soloAdmin: true },
]

export default function Caja() {
  const { perfil } = useAuth()
  const [caja, setCaja] = useState<CajaDia | null | undefined>(undefined)   // undefined = cargando
  const [resumen, setResumen] = useState<ResumenCaja | null>(null)
  const [vista, setVista] = useState<Vista>('vender')
  const [recienCerrada, setRecienCerrada] = useState<CajaDia | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('cajas').select('*').eq('estado', 'abierta').maybeSingle()
    if (error) return setError(mensajeError(error))
    const abierta = data as CajaDia | null
    const r = abierta ? await supabase.rpc('resumen_caja', { p_caja_id: abierta.id }).maybeSingle() : null
    setError(r?.error ? mensajeError(r.error) : null)
    setResumen((r?.data ?? null) as ResumenCaja | null)
    setCaja(abierta)
  }, [])

  // Otra computadora puede vender, abrir o cerrar: se actualiza al volver a la ventana y cada 30 segundos
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 30_000)
    window.addEventListener('focus', cargar)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', cargar)
    }
  }, [cargar])

  const vistas = VISTAS.filter((v) => (caja || !v.conCaja) && (!v.soloAdmin || esAdmin(perfil?.rol)))
  const actual = vistas.some((v) => v.valor === vista) ? vista : 'cierres'
  const deOtroDia = caja && new Date(caja.abierta_at).toDateString() !== new Date().toDateString()

  return (
    <section>
      <div className="encabezado">
        <h1>Caja del local</h1>
        {caja && resumen && (
          <p className="ayuda">
            {caja.turno && `${TURNO_ETIQUETA[caja.turno]} · `}abierta {fechaHora(caja.abierta_at)} · efectivo en caja <strong>{formatoPesos(resumen.efectivo_esperado)}</strong>
          </p>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {deOtroDia && <p className="aviso">Esta caja quedó abierta de otro día. Cerrala antes de seguir vendiendo.</p>}
      {caja === undefined && !error && <p className="ayuda">Cargando…</p>}

      {caja !== undefined && (
        <>
          {caja === null && <AbrirCaja onAbierta={() => { setVista('vender'); cargar() }} />}
          <div className="pestanas caja-pestanas">
            {vistas.map((v) => (
              <button key={v.valor} aria-pressed={actual === v.valor} className={actual === v.valor ? '' : 'secundario'}
                onClick={() => { setVista(v.valor); cargar() }}>{v.texto}</button>
            ))}
          </div>

          {caja && actual === 'vender' && <Vender onVenta={cargar} />}
          {caja && actual === 'ventas' && <Ventas cajaId={caja.id} editable onCambio={cargar} />}
          {caja && actual === 'salidas' && <Salidas cajaId={caja.id} editable efectivo={Number(resumen?.efectivo_esperado ?? 0)} onCambio={cargar} />}
          {actual === 'consumo' && <ConsumoInterno />}
          {caja && resumen && actual === 'cerrar' && (
            <CerrarCaja caja={caja} resumen={resumen} onCerrada={(c) => { setRecienCerrada(c); setVista('cierres'); cargar() }} />
          )}
          {actual === 'cierres' && <Cierres />}
          {actual === 'ticket' && <DatosTicket />}
        </>
      )}
      {recienCerrada && <DetalleCierre caja={recienCerrada} onCerrar={() => setRecienCerrada(null)} />}
    </section>
  )
}
