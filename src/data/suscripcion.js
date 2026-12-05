// Suscripción de la tienda (Stripe). Los pagos los registra la función stripe-webhook.
import { supabase } from '../lib/supabase.js'
import { tiendaId } from './sesion.js'

export const PRECIOS = { mensual: 149, anual: 1490 }

export async function obtenerSuscripcion() {
  const { data, error } = await supabase.from('suscripciones').select('*').eq('tienda_id', tiendaId()).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  return {
    estado: data.estado,
    plan: data.plan,
    periodoFin: data.periodo_fin,
    cancelarAlFinal: data.cancelar_al_final,
    tieneCliente: !!data.stripe_customer_id,
    // ¿Alguna vez tuvo una suscripción pagada o de cortesía?
    yaPago: !!data.stripe_subscription_id || data.plan === 'cortesia',
  }
}

// Misma regla que la base de datos: activa o cobro en reintento, con 2 días de margen
export function estaActiva(s) {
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

// Abre la página de pago de Stripe
export async function irAPagar(plan) {
  const { url } = await invocar('crear-checkout', { plan, regreso: window.location.origin })
  window.location.assign(url)
}

// Abre el portal de Stripe para cambiar tarjeta, plan o cancelar
export async function abrirPortal() {
  const { url } = await invocar('portal-cliente', { regreso: window.location.origin })
  window.location.assign(url)
}
