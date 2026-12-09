// Vigila si hay conexión con el servidor (Supabase).
// Todas las llamadas de la app pasan por fetchVigilado: si una falla por red, se marca "sin internet"
// y se vuelve a revisar cada pocos segundos hasta que regrese. Más adelante, aquí mismo se podrá
// conectar la cola de ventas guardadas sin internet.
import { useSyncExternalStore } from 'react'

let enLinea = typeof navigator === 'undefined' || navigator.onLine !== false
const oyentes = new Set()
let pingUrl = ''
let pingLlave = ''
let reintento = null
let revisando = null
const fetchOriginal = (...args) => fetch(...args)

function avisar() {
  oyentes.forEach((f) => f())
}

function cambiar(valor) {
  if (valor === enLinea) return
  enLinea = valor
  avisar()
}

function programar(ms) {
  clearTimeout(reintento)
  reintento = setTimeout(comprobar, ms)
}

// Pregunta al servidor si responde. Cualquier respuesta (aunque sea un error) cuenta como "hay conexión".
export function comprobar() {
  if (revisando) return revisando
  revisando = (async () => {
    if (!pingUrl) return enLinea
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      cambiar(false)
    } else {
      try {
        await fetchOriginal(`${pingUrl}/auth/v1/health`, { headers: { apikey: pingLlave }, cache: 'no-store' })
        cambiar(true)
      } catch {
        cambiar(false)
      }
    }
    if (!enLinea) programar(8000)
    return enLinea
  })().finally(() => {
    revisando = null
  })
  return revisando
}

// fetch que usa Supabase: avisa si la red falla y da un mensaje claro en español
export function fetchVigilado(entrada, opciones) {
  return fetchOriginal(entrada, opciones).then(
    (r) => {
      cambiar(true)
      return r
    },
    (err) => {
      if (err?.name === 'AbortError') throw err
      if (typeof navigator !== 'undefined' && navigator.onLine === false) cambiar(false)
      else comprobar()
      const e = new Error('no se guardó nada. Revisa tu conexión e inténtalo de nuevo.')
      e.name = 'Sin internet'
      throw e
    },
  )
}

// ¿El error vino de que no hay internet?
export function esFallaDeRed(err) {
  const m = `${err?.name || ''} ${err?.message || ''}`
  return /Sin internet|Failed to fetch|NetworkError|Load failed|network/i.test(m)
}

export function estaEnLinea() {
  return enLinea
}

// Para usar en pantallas: true si hay conexión
export function useConexion() {
  return useSyncExternalStore(
    (f) => {
      oyentes.add(f)
      return () => oyentes.delete(f)
    },
    () => enLinea,
  )
}

export function iniciarVigilancia(url, llave) {
  if (pingUrl || typeof window === 'undefined') return
  pingUrl = url
  pingLlave = llave
  window.addEventListener('online', () => comprobar())
  window.addEventListener('offline', () => {
    cambiar(false)
    programar(8000)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') comprobar()
  })
  // Revisión tranquila mientras hay conexión, para avisar antes de que alguien intente cobrar
  setInterval(() => {
    if (enLinea && document.visibilityState === 'visible') comprobar()
  }, 30000)
  comprobar()
}
