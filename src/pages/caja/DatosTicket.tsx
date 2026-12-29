import { useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import type { DatosTicket as Datos } from '../../lib/tipos'

const CAMPOS: { campo: keyof Datos; texto: string; ejemplo?: string }[] = [
  { campo: 'nombre_local', texto: 'Nombre del local (también aparece en la página de encargos)' },
  { campo: 'direccion', texto: 'Dirección (opcional)' },
  { campo: 'telefono', texto: 'Teléfono (opcional)' },
  { campo: 'cuit', texto: 'CUIT (opcional)' },
  { campo: 'ticket_encabezado', texto: 'Texto de arriba (opcional)', ejemplo: 'Ej.: Lunes a sábado de 8 a 13 y de 17 a 21' },
  { campo: 'ticket_pie', texto: 'Texto de abajo (opcional)', ejemplo: 'Ej.: ¡Gracias por su compra!' },
]

/** Lo que sale impreso en el ticket. Solo lo edita el admin (RLS). */
export default function DatosTicket() {
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardado, setGuardado] = useState(false)
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    supabase.from('configuracion').select('nombre_local, direccion, telefono, cuit, ticket_encabezado, ticket_pie').eq('id', 1).single()
      .then(({ data, error }) => (error ? setError(mensajeError(error)) : setDatos(data as Datos)))
  }, [])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    if (!datos) return
    const limpio = Object.fromEntries(CAMPOS.map(({ campo }) => [campo, datos[campo]?.trim() || null]))
    if (!limpio.nombre_local) return setError('Escribí el nombre del local.')
    setEnviando(true)
    const { data, error } = await supabase.from('configuracion').update(limpio).eq('id', 1).select('id')
    setEnviando(false)
    if (error) return setError(mensajeError(error))
    if (!data?.length) return setError('No se guardó: solo el administrador puede cambiar estos datos.')
    setError(null); setGuardado(true)
  }

  return (
    <>
      {datos && (
        <form className="tarjeta plana" onSubmit={guardar}>
          <h2>Datos del ticket</h2>
          {CAMPOS.map(({ campo, texto, ejemplo }) => (
            <label key={campo}>{texto}
              <input required={campo === 'nombre_local'} placeholder={ejemplo} value={datos[campo] ?? ''}
                onChange={(e) => { setGuardado(false); setDatos({ ...datos, [campo]: e.target.value }) }} />
            </label>
          ))}
          {guardado && <p className="positivo" role="status">Guardado. Sale así en el próximo ticket.</p>}
          <div className="acciones"><button type="submit" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar'}</button></div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}
