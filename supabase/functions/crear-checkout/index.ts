// Orbe · crear-checkout
// Abre la página de pago de Stripe para suscribir la tienda del usuario que inició sesión.
// Si la tienda ya tiene una suscripción vigente, en lugar de eso le cambia el plan
// (Básico <-> Plus, mensual <-> anual) y cobra o abona la diferencia proporcional.
// Secretos que usa (Supabase > Edge Functions > Secrets):
//   STRIPE_SECRET_KEY, STRIPE_PRICE_MENSUAL, STRIPE_PRICE_ANUAL,
//   STRIPE_PRICE_PLUS_MENSUAL, STRIPE_PRICE_PLUS_ANUAL, APP_URLS (opcional)
import Stripe from 'npm:stripe@17.7.0'
import { createClient } from 'npm:@supabase/supabase-js@2.49.1'


// Llaves de Supabase: funciona con el formato clásico (anon / service_role)
// y con el nuevo (publishable / secret)
function primeraLlave(nombre: string): string | undefined {
  const valor = Deno.env.get(nombre)
  if (!valor) return undefined
  try {
    const datos = JSON.parse(valor)
    if (typeof datos === 'string') return datos
    if (Array.isArray(datos)) return datos[0]
    if (datos && typeof datos === 'object') return Object.values(datos)[0] as string
  } catch {
    return valor
  }
  return undefined
}
const llavePublica = () => Deno.env.get('SUPABASE_ANON_KEY') || primeraLlave('SUPABASE_PUBLISHABLE_KEYS') || ''
const llaveServicio = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || primeraLlave('SUPABASE_SECRET_KEYS') || ''

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  apiVersion: '2025-02-24.acacia',
  httpClient: Stripe.createFetchHttpClient(),
})

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const responder = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...cors, 'Content-Type': 'application/json' } })

// Solo regresa a direcciones conocidas: tu app publicada (APP_URLS) o tu computadora (localhost)
function origenPermitido(regreso: unknown, req: Request): string {
  const permitidos = (Deno.env.get('APP_URLS') ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
  let origen = ''
  try {
    origen = new URL(String(regreso || req.headers.get('origin') || '')).origin
  } catch {
    origen = ''
  }
  const esLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen)
  if (esLocal || permitidos.length === 0 || permitidos.includes(origen)) return origen || permitidos[0]
  return permitidos[0]
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const usuario = createClient(url, llavePublica(), {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    })
    const { data: { user }, error: errorUsuario } = await usuario.auth.getUser()
    if (errorUsuario || !user) return responder({ error: 'Tu sesión expiró. Vuelve a entrar.' }, 401)

    const { plan, nivel, regreso } = await req.json().catch(() => ({}))
    const nombrePrecio = `STRIPE_PRICE${nivel === 'plus' ? '_PLUS' : ''}_${plan === 'anual' ? 'ANUAL' : 'MENSUAL'}`
    const precio = Deno.env.get(nombrePrecio)
    if (!precio) return responder({ error: `Falta configurar ${nombrePrecio} en los secretos de Supabase.` }, 500)

    // La tienda del usuario (las reglas de seguridad solo le dejan ver la suya)
    const { data: tienda } = await usuario.from('tiendas').select('id, nombre').order('creado').limit(1).maybeSingle()
    if (!tienda) return responder({ error: 'Primero crea tu tienda.' }, 400)

    const admin = createClient(url, llaveServicio())
    const { data: sus } = await admin
      .from('suscripciones')
      .select('stripe_customer_id, stripe_subscription_id, estado, periodo_fin')
      .eq('tienda_id', tienda.id)
      .maybeSingle()

    // Ya paga: cambiar el precio de la suscripción que tiene
    if (sus?.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(sus.estado)) {
      const actual = await stripe.subscriptions.retrieve(sus.stripe_subscription_id)
      if (['active', 'trialing', 'past_due'].includes(actual.status)) {
        const item = actual.items.data[0]
        if (item.price.id === precio) return responder({ error: 'Ya tienes ese plan.' }, 400)
        const cambio = await stripe.subscriptions.update(actual.id, {
          items: [{ id: item.id, price: precio }],
          // Cobra (o abona) la diferencia ahora. Si el cobro no pasa, el plan no cambia.
          proration_behavior: 'always_invoice',
          payment_behavior: 'pending_if_incomplete',
        })
        if (cambio.pending_update) {
          return responder({ error: 'No se pudo cobrar la diferencia con tu tarjeta. Revísala en "Mi suscripción" y vuelve a intentar.' }, 402)
        }
        return responder({ cambiado: true })
      }
    }

    let cliente = sus?.stripe_customer_id as string | undefined
    if (!cliente) {
      const nuevo = await stripe.customers.create({
        email: user.email,
        name: tienda.nombre,
        metadata: { tienda_id: tienda.id, user_id: user.id },
      })
      cliente = nuevo.id
      await admin
        .from('suscripciones')
        .upsert(
          { tienda_id: tienda.id, stripe_customer_id: cliente, actualizado: new Date().toISOString() },
          { onConflict: 'tienda_id' },
        )
    }

    // Si todavía está en su prueba gratis, Stripe cobra hasta que la prueba termine.
    // (Stripe pide que falten al menos 2 días; si falta menos, se cobra desde hoy.)
    const finPrueba = sus?.estado === 'prueba' && sus.periodo_fin ? new Date(sus.periodo_fin).getTime() : 0
    const datosSuscripcion: Stripe.Checkout.SessionCreateParams.SubscriptionData = { metadata: { tienda_id: tienda.id } }
    if (finPrueba - Date.now() > 49 * 60 * 60 * 1000) datosSuscripcion.trial_end = Math.floor(finPrueba / 1000)

    const origen = origenPermitido(regreso, req)
    const sesion = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: cliente,
      line_items: [{ price: precio, quantity: 1 }],
      client_reference_id: tienda.id,
      subscription_data: datosSuscripcion,
      success_url: `${origen}/?pago=ok`,
      cancel_url: `${origen}/?pago=cancelado`,
      locale: 'es-419',
      allow_promotion_codes: true,
    })
    return responder({ url: sesion.url })
  } catch (e) {
    return responder({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
