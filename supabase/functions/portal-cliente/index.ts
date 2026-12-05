// Orbe · portal-cliente
// Abre el portal de Stripe donde el cliente cambia su tarjeta, su plan o cancela.
// Secretos que usa: STRIPE_SECRET_KEY, APP_URLS (opcional)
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

    const { regreso } = await req.json().catch(() => ({}))
    const { data: tienda } = await usuario.from('tiendas').select('id').order('creado').limit(1).maybeSingle()
    if (!tienda) return responder({ error: 'Primero crea tu tienda.' }, 400)

    const { data: sus } = await usuario
      .from('suscripciones')
      .select('stripe_customer_id')
      .eq('tienda_id', tienda.id)
      .maybeSingle()
    if (!sus?.stripe_customer_id) return responder({ error: 'Aún no tienes una suscripción pagada.' }, 400)

    const sesion = await stripe.billingPortal.sessions.create({
      customer: sus.stripe_customer_id,
      return_url: origenPermitido(regreso, req),
      locale: 'es-419',
    })
    return responder({ url: sesion.url })
  } catch (e) {
    return responder({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
