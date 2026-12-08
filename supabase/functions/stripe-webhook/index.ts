// Orbe · stripe-webhook
// Stripe llama a esta función cuando alguien paga, renueva, cambia de plan o cancela,
// y aquí se actualiza la tabla "suscripciones".
// IMPORTANTE: en Supabase, desactiva "Enforce JWT verification" para esta función
// (Stripe no inicia sesión; la seguridad la da la firma STRIPE_WEBHOOK_SECRET).
// Secretos que usa: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET,
//   STRIPE_PRICE_PLUS_MENSUAL y STRIPE_PRICE_PLUS_ANUAL (para saber si el plan es Plus)
import Stripe from 'npm:stripe@17.7.0'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1'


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
const cripto = Stripe.createSubtleCryptoProvider()
const VIGENTES = ['active', 'trialing', 'past_due']

async function sincronizar(admin: SupabaseClient, suscripcionId: string) {
  // Se consulta a Stripe en lugar de confiar en el orden de los avisos
  const sub = await stripe.subscriptions.retrieve(suscripcionId)
  const clienteId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id

  let tiendaId = sub.metadata?.tienda_id as string | undefined
  if (!tiendaId) {
    const { data } = await admin.from('suscripciones').select('tienda_id').eq('stripe_customer_id', clienteId).maybeSingle()
    tiendaId = data?.tienda_id
  }
  if (!tiendaId) throw new Error(`No encontré la tienda de la suscripción ${sub.id}`)

  // Si la tienda ya tiene OTRA suscripción vigente, no la pisa un aviso de una vieja cancelada
  const { data: actual } = await admin
    .from('suscripciones')
    .select('stripe_subscription_id, estado')
    .eq('tienda_id', tiendaId)
    .maybeSingle()
  if (
    actual?.stripe_subscription_id &&
    actual.stripe_subscription_id !== sub.id &&
    VIGENTES.includes(actual.estado) &&
    !VIGENTES.includes(sub.status)
  ) {
    return
  }

  const item = sub.items.data[0] as Stripe.SubscriptionItem & { current_period_end?: number }
  const fin = (sub as Stripe.Subscription & { current_period_end?: number }).current_period_end ?? item?.current_period_end
  const plan = item?.price?.recurring?.interval === 'year' ? 'anual' : 'mensual'
  const preciosPlus = [Deno.env.get('STRIPE_PRICE_PLUS_MENSUAL'), Deno.env.get('STRIPE_PRICE_PLUS_ANUAL')].filter(Boolean)
  const nivel = item?.price?.id && preciosPlus.includes(item.price.id) ? 'plus' : 'basico'

  const { error } = await admin.from('suscripciones').upsert(
    {
      tienda_id: tiendaId,
      stripe_customer_id: clienteId,
      stripe_subscription_id: sub.id,
      estado: sub.status,
      plan,
      nivel,
      periodo_fin: fin ? new Date(fin * 1000).toISOString() : null,
      cancelar_al_final: sub.cancel_at_period_end,
      actualizado: new Date().toISOString(),
    },
    { onConflict: 'tienda_id' },
  )
  if (error) throw new Error(error.message)
}

Deno.serve(async (req) => {
  const firma = req.headers.get('stripe-signature')
  const cuerpo = await req.text()
  let evento: Stripe.Event
  try {
    evento = await stripe.webhooks.constructEventAsync(
      cuerpo,
      firma ?? '',
      Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '',
      undefined,
      cripto,
    )
  } catch (e) {
    return new Response(`Firma no válida: ${e instanceof Error ? e.message : e}`, { status: 400 })
  }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, llaveServicio())
  try {
    let suscripcionId: string | null = null
    if (evento.type === 'checkout.session.completed') {
      const s = evento.data.object as Stripe.Checkout.Session
      suscripcionId = typeof s.subscription === 'string' ? s.subscription : s.subscription?.id ?? null
    } else if (evento.type.startsWith('customer.subscription.')) {
      suscripcionId = (evento.data.object as Stripe.Subscription).id
    } else if (evento.type === 'invoice.paid' || evento.type === 'invoice.payment_failed') {
      const f = evento.data.object as Stripe.Invoice
      suscripcionId = typeof f.subscription === 'string' ? f.subscription : f.subscription?.id ?? null
    }
    if (suscripcionId) await sincronizar(admin, suscripcionId)
    return new Response(JSON.stringify({ recibido: true }), { headers: { 'Content-Type': 'application/json' } })
  } catch (e) {
    // Un error 500 hace que Stripe reintente el aviso más tarde
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 })
  }
})
