// Suscripción de la tienda (Stripe). Los pagos los registra la función stripe-webhook.
import { supabase } from '../lib/supabase.js'
import { tiendaId } from './sesion.js'

// Beta gratis (17 dic 2026): todas las tiendas operan sin pagar, con 2 cajas.
// La regla real vive en la base de datos (supabase/12_beta_gratis.sql); esto solo oculta
// las pantallas de planes. Para volver a cobrar: poner false y correr de nuevo la regla de cobro.
export const BETA_GRATIS = true
export const CAJAS_BETA = 2

// Liga de pago de Stripe donde la persona elige cuánto aporta ("Apoya el proyecto").
// Es pública (no es una llave secreta). Mientras esté vacía, el botón no aparece.
export const LIGA_APOYO = 'https://buy.stripe.com/28EbJ1eYD9ou0ogc75aMU00'

// Precios por plan. Cada usuario que entra a la tienda ocupa una caja (el dueño cuenta como 1).
export const PLANES = {
  basico: { nombre: 'Básico', cajas: 2, mensual: 149, anual: 1490 },
  plus: { nombre: 'Plus', cajas: 5, mensual: 249, anual: 2499 },
}

export async function obtenerSuscripcion() {
  const { data, error } = await supabase.from('suscripciones').select('*').eq('tienda_id', tiendaId()).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  return {
    estado: data.estado,
    plan: data.plan,
    nivel: data.nivel === 'plus' ? 'plus' : 'basico',
    periodoFin: data.periodo_fin,
    cancelarAlFinal: data.cancelar_al_final,
    tieneCliente: !!data.stripe_customer_id,
    // ¿Alguna vez tuvo una suscripción pagada o de cortesía?
    yaPago: !!data.stripe_subscription_id || data.plan === 'cortesia',
    // Prueba gratis de 7 días (sin tarjeta)
    enPrueba: data.estado === 'prueba',
  }
}

// Días que le quedan a la prueba (0 si ya terminó). "Hoy" cuenta como 1.
export function diasDePrueba(s) {
  if (!s?.enPrueba || !s.periodoFin) return 0
  const resta = new Date(s.periodoFin).getTime() - Date.now()
  return resta > 0 ? Math.ceil(resta / (24 * 60 * 60 * 1000)) : 0
}

// Misma regla que la base de datos: activa o cobro en reintento, con 2 días de margen
export function estaActiva(s) {
  if (BETA_GRATIS) return true
  if (s?.enPrueba) return !!s.periodoFin && new Date(s.periodoFin).getTime() > Date.now()
  if (!s || !['active', 'trialing', 'past_due'].includes(s.estado)) return false
  if (!s.periodoFin) return true
  return new Date(s.periodoFin).getTime() > Date.now() - 2 * 24 * 60 * 60 * 1000
}

async function invocar(nombre, cuerpo) {
  const { data, error } = await supabase.functions.invoke(nombre, { body: cuerpo })
  if (error) {
    let mensaje = error.message
    try {
      const detalle = await error.context.json()
      if (detalle?.error) mensaje = detalle.error
    } catch {
      /* sin detalle */
    }
    throw new Error(mensaje)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

// Abre la página de pago de Stripe. Si ya tiene suscripción, Stripe solo cambia el plan
// y regresa { cambiado: true } (sin salir de la app).
export async function irAPagar(plan, nivel = 'basico') {
  const r = await invocar('crear-checkout', { plan, nivel, regreso: window.location.origin })
  if (r.cambiado) return { cambiado: true }
  window.location.assign(r.url)
  return { cambiado: false }
}

// Abre el portal de Stripe para cambiar tarjeta, plan o cancelar
export async function abrirPortal() {
  const { url } = await invocar('portal-cliente', { regreso: window.location.origin })
  window.location.assign(url)
}
