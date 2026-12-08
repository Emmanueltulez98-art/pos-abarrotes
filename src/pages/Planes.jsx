import { useState } from 'react'
import { PRECIOS, irAPagar } from '../data/suscripcion.js'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })

const INCLUYE = [
  'Caja con lector de código de barras y venta a granel',
  'Inventario, entradas de mercancía y alertas por surtir',
  'Fiado con abonos y recordatorios por WhatsApp',
  'Reportes de ventas, productos y categorías',
  'Funciona en computadora y celular, con tus datos en la nube',
]

// Pantalla de planes: aparece antes de entrar a la app (o al renovar)
export default function Planes({ nombreTienda, vencida = false, alSalir, alCerrar }) {
  const [abriendo, setAbriendo] = useState(null)
  const [error, setError] = useState('')
  const ahorro = PRECIOS.mensual * 12 - PRECIOS.anual

  async function elegir(plan) {
    setError('')
    setAbriendo(plan)
    try {
      await irAPagar(plan)
    } catch (e) {
      setError(`No se pudo abrir el pago: ${e.message}`)
      setAbriendo(null)
    }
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
        <h1>{vencida ? 'Renueva tu suscripción' : 'Elige tu plan'}</h1>
        <p className="planes-intro">
          {vencida
            ? `${nombreTienda} está en modo consulta. Renueva para volver a vender; tu información sigue intacta.`
            : `Activa Orbe Tienda para ${nombreTienda}. Todo incluido, sin costos escondidos.`}
        </p>

        <div className="planes-opciones">
          <article className="plan">
            <h2>Mensual</h2>
            <p className="plan-precio">
              <strong>{dinero.format(PRECIOS.mensual)}</strong> <span>al mes</span>
            </p>
            <p className="plan-nota">Pagas mes a mes y cancelas cuando quieras.</p>
            <button className="primario grande" disabled={!!abriendo} onClick={() => elegir('mensual')}>
              {abriendo === 'mensual' ? 'Abriendo pago…' : 'Suscribirme mensual'}
            </button>
          </article>

          <article className="plan plan-destacado">
            <span className="orbitas" aria-hidden="true" />
            <p className="plan-ahorro">Ahorras {dinero.format(ahorro)} al año</p>
            <h2>Anual</h2>
            <p className="plan-precio">
              <strong>{dinero.format(PRECIOS.anual)}</strong> <span>al año</span>
            </p>
            <p className="plan-nota">Equivale a {dinero.format(PRECIOS.anual / 12)} al mes: dos meses gratis.</p>
            <button className="dorado grande" disabled={!!abriendo} onClick={() => elegir('anual')}>
              {abriendo === 'anual' ? 'Abriendo pago…' : 'Suscribirme anual'}
            </button>
          </article>
        </div>

        {error && <p className="error centro">{error}</p>}

        <ul className="planes-incluye">
          {INCLUYE.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>

        <p className="planes-legal">
          Precios en pesos mexicanos. El pago se hace en la página segura de Stripe: tu app nunca ve los datos de tu
          tarjeta. Puedes cambiar de plan o cancelar desde "Mi suscripción".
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
