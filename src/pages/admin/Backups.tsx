import { useRef, useState } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { bajarImagenes, reponerImagenes, type ImagenesBackup } from '../../lib/productos'

const ULTIMO = 'ultimo-backup-at'

function descargar(contenido: unknown, prefijo: string) {
  const fecha = new Date().toLocaleString('sv-SE').replace(' ', '_').replaceAll(':', '-')
  const blob = new Blob([JSON.stringify(contenido)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${prefijo}_${fecha}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}

const avisoFotos = (n: number) => (n === 1 ? '1 foto de producto' : `${n} fotos de productos`)

async function pedirBackup() {
  const { data, error } = await supabase.rpc('exportar_backup')
  if (error) throw error
  const b = data as { creado_at: string; datos: Record<string, unknown[]> }
  const nombres = ((b.datos.productos ?? []) as { imagen: string | null }[]).flatMap((p) => p.imagen ?? [])
  const { imagenes, fallidas } = await bajarImagenes(nombres)
  return { archivo: { ...b, imagenes }, fallidas }
}

export default function Backups() {
  const [estado, setEstado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [trabajando, setTrabajando] = useState(false)
  const [archivo, setArchivo] = useState<{ nombre: string; contenido: { creado_at?: string; datos?: Record<string, unknown[]>; imagenes?: ImagenesBackup } } | null>(null)
  const [confirmacion, setConfirmacion] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const ultimo = localStorage.getItem(ULTIMO)

  async function hacerBackup() {
    setTrabajando(true); setError(null); setEstado(null)
    try {
      const { archivo: b, fallidas } = await pedirBackup()
      descargar(b, 'backup-polleria')
      localStorage.setItem(ULTIMO, new Date().toISOString())
      const filas = Object.values(b.datos).reduce((n, t) => n + t.length, 0)
      setEstado(`Backup descargado (${filas} registros). Guardalo en una carpeta tuya o en un pendrive / Drive.`)
      if (fallidas) setError(`Sin incluir en el backup: ${avisoFotos(fallidas)}. Los demás datos están completos.`)
    } catch (e) {
      setError(mensajeError(e))
    }
    setTrabajando(false)
  }

  async function elegirArchivo(f: File | undefined) {
    setError(null); setEstado(null); setArchivo(null); setConfirmacion('')
    if (!f) return
    try {
      const contenido = JSON.parse(await f.text())
      if (contenido?.formato !== 'stock-polleria-backup') throw new Error('Ese archivo no es un backup de este sistema.')
      setArchivo({ nombre: f.name, contenido })
    } catch (e) {
      setError(e instanceof SyntaxError ? 'No se pudo leer el archivo.' : mensajeError(e))
    }
  }

  async function restaurar() {
    if (!archivo) return
    setTrabajando(true); setError(null); setEstado(null)
    try {
      // Red de seguridad: primero se descarga una copia de cómo está todo ahora
      const antes = await pedirBackup()
      descargar(antes.archivo, 'antes-de-restaurar')
      const { imagenes, ...contenido } = archivo.contenido
      const { data, error } = await supabase.rpc('restaurar_backup', { p_backup: contenido, p_confirmacion: confirmacion })
      if (error) throw error
      const fallidas = await reponerImagenes(imagenes ?? {})
      const filas = Object.values(data as Record<string, number>).reduce((n, x) => n + x, 0)
      setEstado(`Listo: se restauraron ${filas} registros. También se descargó una copia de cómo estaba todo antes.`)
      if (fallidas) setError(`Sin volver a subir: ${avisoFotos(fallidas)}. Cargalas de nuevo en Productos.`)
      setArchivo(null); setConfirmacion('')
      if (input.current) input.current.value = ''
    } catch (e) {
      setError(mensajeError(e))
    }
    setTrabajando(false)
  }

  const resumen = archivo?.contenido.datos
    ? Object.entries(archivo.contenido.datos).filter(([, v]) => v.length > 0).map(([k, v]) => `${k.replace('_', ' ')}: ${v.length}`).join(' · ')
    : ''

  return (
    <section>
      <h1>Backups</h1>
      {estado && <p className="positivo">{estado}</p>}
      {error && <p className="error">{error}</p>}

      <div className="tarjeta plana">
        <h2>Hacer un backup</h2>
        <p className="ayuda">
          Descarga a esta computadora un archivo con todos los datos: productos con sus fotos, stock y movimientos, clientes y fiado,
          pedidos, ventas y cajas, repartos, localidades, usuarios con sus roles y la configuración.
          Conviene hacerlo al cierre de cada día o al menos una vez por semana.
        </p>
        <p className="ayuda">
          {ultimo ? `Último backup desde esta computadora: ${new Date(ultimo).toLocaleString('es-AR')}.` : 'Todavía no se hizo ningún backup desde esta computadora.'}
        </p>
        <div><button onClick={hacerBackup} disabled={trabajando}>{trabajando ? 'Generando…' : 'Descargar backup'}</button></div>
      </div>

      <div className="tarjeta plana">
        <h2>Restaurar un backup</h2>
        <p className="ayuda">
          Reemplaza <strong>todos</strong> los datos actuales por los del archivo. Antes de hacerlo se descarga
          automáticamente una copia de cómo está todo ahora, por si te equivocás de archivo.
          Las cuentas (emails y contraseñas) no van en el backup: si un usuario no existe en este proyecto, se saltea su rol.
        </p>
        <input ref={input} type="file" accept="application/json,.json" onChange={(e) => elegirArchivo(e.target.files?.[0])} />
        {archivo && (
          <>
            <p>
              <strong>{archivo.nombre}</strong>
              {archivo.contenido.creado_at && <> · hecho el {new Date(archivo.contenido.creado_at).toLocaleString('es-AR')}</>}
            </p>
            <p className="ayuda">{resumen}</p>
            <label>Escribí RESTAURAR para confirmar
              <input value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} />
            </label>
            <div>
              <button onClick={restaurar} disabled={trabajando || confirmacion !== 'RESTAURAR'}>
                {trabajando ? 'Restaurando…' : 'Restaurar este backup'}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
