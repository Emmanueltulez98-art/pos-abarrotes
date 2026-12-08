// Una cuenta, pocos equipos: el cajero en 1 equipo, el dueño en 2.
// La base de datos guarda qué inicios de sesión están autorizados (09_sesiones.sql).
import { supabase } from '../lib/supabase.js'

const CLAVE = 'orbe-equipo'

// Identificador de este navegador (se guarda para reconocerlo si sale y vuelve a entrar)
function idEquipo() {
  try {
    let id = localStorage.getItem(CLAVE)
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      localStorage.setItem(CLAVE, id)
    }
    return id
  } catch {
    return null
  }
}

// "Chrome en Windows", "Safari en iPhone"…
export function describirEquipo(ua = navigator.userAgent) {
  const sistema = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'otro equipo'
  const navegador = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /SamsungBrowser/.test(ua)
        ? 'Samsung Internet'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS/.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Navegador'
  return `${navegador} en ${sistema}`
}

const falta = (error) => /usar_sesion|tocar_sesion|cerrar_mi_sesion|schema cache|does not exist/i.test(error.message)

// Registra este equipo. Regresa { ok: true } o { ok: false, limite, otras: [{ descripcion, ultimoUso }] }
export async function usarEquipo({ forzar = false } = {}) {
  const { data, error } = await supabase.rpc('usar_sesion', {
    p_dispositivo: idEquipo(),
    p_descripcion: describirEquipo(),
    p_forzar: forzar,
  })
  if (error) {
    if (falta(error)) return { ok: true } // todavía no se corre 09_sesiones.sql
    throw new Error(error.message)
  }
  return {
    ok: !!data?.ok,
    limite: data?.limite || 1,
    otras: (data?.otras || []).map((o) => ({ descripcion: o.descripcion || 'Otro equipo', ultimoUso: o.ultimo_uso })),
  }
}

// ¿Este equipo sigue autorizado? (Si no hay internet, se asume que sí.)
export async function equipoVigente() {
  const { data, error } = await supabase.rpc('tocar_sesion')
  if (error) return true
  return data !== false
}

// Al salir, libera el lugar de este equipo
export async function soltarEquipo() {
  await supabase.rpc('cerrar_mi_sesion').then(
    () => {},
    () => {},
  )
}

// "hace 5 minutos", "hace 2 horas", "hace 3 días"
export function haceCuanto(fecha) {
  const min = Math.max(0, Math.round((Date.now() - new Date(fecha).getTime()) / 60000))
  if (min < 1) return 'hace un momento'
  if (min < 60) return `hace ${min} ${min === 1 ? 'minuto' : 'minutos'}`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} ${h === 1 ? 'hora' : 'horas'}`
  const d = Math.round(h / 24)
  return `hace ${d} ${d === 1 ? 'día' : 'días'}`
}
