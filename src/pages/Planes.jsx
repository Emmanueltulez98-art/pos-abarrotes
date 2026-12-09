import { useState } from 'react'
import { PLANES, irAPagar } from '../data/suscripcion.js'
import { infoCajas } from '../data/usuarios.js'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })

const INCLUYE = [
  'Caja con lector de código de barras y venta a granel',
  'Inventario, entradas de mercancía y alertas por surtir',
  'Fiado con abonos y recordatorios por WhatsApp',
  'Corte de caja, tickets impresos y reportes de ventas',
  'Funciona en computadora y celular, con tus datos en la nube',
]

// Pantalla de planes: aparece antes de entrar a la app, al renovar o al cambiar de plan.
// "actual" = { nivel, plan } de la suscripción vigente (solo al cambiar de plan).
// "finPrueba" = fecha en que termina la prueba gratis (si la tienda sigue en prueba).
export default function Planes({
  nombreTienda,
  vencida = false,
  actual = null,
  finPrueba = null,
  pruebaTerminada = false,
  alSalir,
  alCerrar,
  alCambiado,
}) {
  const [periodo, setPeriodo] = useState(actual?.plan === 'anual' ? 'anual' : 'mensual')
  const [abriendo, setAbriendo] = useState(null)
  const [error, setError] = useState('')
  const cambiando = Boolean(actual)
  // Stripe solo puede esperar al final de la prueba si faltan más de 2 días (igual que crear-checkout)
  const cobroAlFinal = !!finPrueba && new Date(finPrueba).getTime() - Date.now() > 49 * 60 * 60 * 1000
  const fechaPrueba = finPrueba ? new Date(finPrueba).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' }) : ''

  async function elegir(nivel) {
    setError('')
    if (cambiando) {
      const sube = nivel === 'plus' && actual.nivel !== 'plus'
      if (nivel === 'basico' && actual.nivel === 'plus') {
        const info = await infoCajas().catch(() => null)
        if (info && info.usadas > PLANES.basico.cajas) {
          const ok = window.confirm(
            `Hoy usas ${info.usadas} cajas y el plan Básico incluye ${PLANES.basico.cajas}. ` +
              'Tus cajeros no podrán entrar hasta que quites a los que sobran en "Usuarios". ¿Cambiar de todos modos?',
          )
          if (!ok) return
        }
      }
      const aviso = sube
        ? 'Se cobra hoy en tu tarjeta la diferencia proporcional por los días que faltan de tu periodo. ¿Continuar?'
        : 'La diferencia que ya pagaste queda a tu favor para tus siguientes cobros. ¿Continuar?'
      if (!window.confirm(aviso)) return
    }
    setAbriendo(nivel)
    try {
      const r = await irAPagar(periodo, nivel)
      if (r.cambiado) alCambiado?.(nivel)
    } catch (e) {
      setError(`No se pudo ${cambiando ? 'cambiar el plan' : 'abrir el pago'}: ${e.message}`)
      setAbriendo(null)
    }
  }

  const tarjeta = (nivel, destacado) => {
    const p = PLANES[nivel]
    const precio = p[periodo]
    const esActual = cambiando && actual.nivel === nivel && actual.plan === periodo
    const ahorro = p.mensual * 12 - p.anual
    return (
      <article className={`plan${destacado ? ' plan-destacado' : ''}`} key={nivel}>
        {destacado && <span className="orbitas" aria-hidden="true" />}
        <h2>{p.nombre}</h2>
        <p className="plan-cajas">
          <strong>{p.cajas} cajas</strong> · tú y {p.cajas - 1} {p.cajas - 1 === 1 ? 'cajero' : 'cajeros'}
        </p>
        <p className="plan-precio">
          <strong>{dinero.format(precio)}</strong> <span>{periodo === 'anual' ? 'al año' : 'al mes'}</span>
        </p>
        <p className="plan-nota">
          {periodo === 'anual'
            ? `Equivale a ${dinero.format(Math.round(precio / 12))} al mes. Ahorras ${dinero.format(ahorro)} al año.`
            : 'Pagas mes a mes y cancelas cuando quieras.'}
        </p>
        <button
          className={destacado ? 'dorado grande' : 'primario grande'}
          disabled={!!abriendo || esActual}
          onClick={() => elegir(nivel)}
        >
          {esActual
            ? 'Tu plan actual'
            : abriendo === nivel
              ? cambiando
                ? 'Cambiando…'
                : 'Abriendo pago…'
              : cambiando
                ? `Cambiar a ${p.nombre}`
                : `Elegir ${p.nombre}`}
        </button>
      </article>
    )
  }

  return (
    <div className="planes">
      <header className="planes-barra">
        <img src="/orbe-logo.svg" alt="Orbe" />
        <div className="planes-acciones">
          {alCerrar && (
            <button className="enlace" onClick={alCerrar}>
              Volver a mi tienda
            </button>
          )}
          <button onClick={alSalir}>Salir</button>
        </div>
      </header>

      <main className="planes-contenido">
        <h1>
          {cambiando
            ? 'Cambia tu plan'
            : pruebaTerminada
              ? 'Tu prueba gratis terminó'
              : vencida
                ? 'Renueva tu suscripción'
                : 'Elige tu plan'}
        </h1>
        <p className="planes-intro">
          {cambiando
            ? 'Los dos planes traen todo. La diferencia es cuántas personas pueden usar la caja al mismo tiempo, cada una con su cuenta.'
            : pruebaTerminada
              ? `Para seguir vendiendo en ${nombreTienda}, elige tu plan. Todo lo que registraste durante la prueba sigue guardado.`
              : vencida
                ? `${nombreTienda} está en modo consulta. Renueva para volver a vender; tu información sigue intacta.`
                : `Activa Orbe Tienda para ${nombreTienda}. Todo incluido; eliges cuántas cajas necesitas.`}
        </p>
        {finPrueba && !cambiando && (
          <p className="planes-prueba">
            {cobroAlFinal
              ? `Sigues en tu prueba gratis hasta el ${fechaPrueba}. Registras tu tarjeta hoy y el primer cobro es ese día. Si cancelas antes, no se te cobra nada.`
              : `Tu prueba gratis termina el ${fechaPrueba}. Si eliges tu plan ahora, el primer cobro se hace hoy.`}
          </p>
        )}

        <div className="pestanas periodo-planes" role="tablist">
          <button type="button" className={periodo === 'mensual' ? 'activo' : ''} onClick={() => setPeriodo('mensual')}>
            Mensual
          </button>
          <button type="button" className={periodo === 'anual' ? 'activo' : ''} onClick={() => setPeriodo('anual')}>
            Anual <span className="plan-ahorro">2 meses gratis</span>
          </button>
        </div>

        <div className="planes-opciones">
          {tarjeta('basico', false)}
          {tarjeta('plus', true)}
        </div>

        {error && <p className="error centro">{error}</p>}

        <ul className="planes-incluye">
          {INCLUYE.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>

        <p className="planes-legal">
          Precios en pesos mexicanos. Cada persona que usa la caja ocupa una caja, contándote a ti. El pago se hace en la
          página segura de Stripe: tu app nunca ve los datos de tu tarjeta. Puedes cambiar de plan o cancelar cuando
          quieras.
        </p>
      </main>
    </div>
  )
}

// Pantalla de espera mientras Stripe confirma el pago
export function ConfirmandoPago() {
  return (
    <div className="acceso">
      <div className="ventana centro">
        <img src="/orbe-logo.svg" alt="Orbe" className="logo-centro" />
        <h2>Confirmando tu pago…</h2>
        <p className="sub">Esto tarda unos segundos. No cierres esta ventana.</p>
      </div>
    </div>
  )
}

// Aviso que reemplaza a la Caja y a Entradas en modo consulta
export function Bloqueado({ seccion, alRenovar }) {
  return (
    <div className="bloqueado">
      <h2>{seccion === 'caja' ? 'La caja está en pausa' : 'Las entradas están en pausa'}</h2>
      {alRenovar ? (
        <>
          <p>
            Tu suscripción no está activa. Puedes seguir consultando tus productos, clientes y reportes; para volver a
            {seccion === 'caja' ? ' vender' : ' registrar mercancía'}, renueva tu suscripción.
          </p>
          <button className="dorado grande" onClick={alRenovar}>
            Renovar suscripción
          </button>
        </>
      ) : (
        <p>La suscripción de la tienda no está activa. Avísale al dueño para volver a usar esta sección.</p>
      )}
    </div>
  )
}
