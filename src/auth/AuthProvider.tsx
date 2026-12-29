import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { Perfil } from '../lib/tipos'

interface AuthCtx {
  session: Session | null
  perfil: Perfil | null
  cargando: boolean
  salir: () => Promise<void>
}

const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [cargando, setCargando] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_evento, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    let vigente = true
    async function cargarPerfil() {
      setCargando(true)
      if (!session) {
        setPerfil(null)
        setCargando(false)
        return
      }
      const { data } = await supabase
        .from('perfiles')
        .select('id, nombre, rol, reparto_id, activo')
        .eq('id', session.user.id)
        .maybeSingle()
      if (vigente) {
        setPerfil(data && data.activo ? (data as Perfil) : null)
        setCargando(false)
      }
    }
    cargarPerfil()
    return () => {
      vigente = false
    }
  }, [session])

  const salir = async () => {
    await supabase.auth.signOut()
  }

  return <Ctx.Provider value={{ session, perfil, cargando, salir }}>{children}</Ctx.Provider>
}

export function useAuth() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth fuera de AuthProvider')
  return ctx
}
