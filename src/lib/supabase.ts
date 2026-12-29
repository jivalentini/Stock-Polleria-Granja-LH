import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configFaltante = !url || !anonKey

// Solo la clave anon/publishable va en el frontend. RLS y las funciones rpc
// protegen los datos; el stock nunca se modifica desde acá.
export const supabase = createClient(url ?? 'http://localhost', anonKey ?? 'falta-clave', {
  auth: { persistSession: true, autoRefreshToken: true },
})

/** Identifica un intento de guardado: si se reintenta con la misma clave, la base no lo carga dos veces. */
export const nuevaClave = (): string | null => crypto.randomUUID?.() ?? null

/** Mensaje legible para mostrar al usuario a partir de un error de Supabase. */
export function mensajeError(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return 'Ocurrió un error inesperado.'
}
