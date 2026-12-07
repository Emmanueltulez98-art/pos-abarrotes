import { useEffect, useState } from 'react'
import { supabase, configurado, diagnostico } from './lib/supabase.js'
import { setTienda } from './data/sesion.js'
import { obtenerMiTienda, crearTienda } from './data/tienda.js'
import Acceso, { CrearTienda, NuevaContrasena } from './pages/Acceso.jsx'
import Productos from './pages/Productos.jsx'
import Caja from './pages/Caja.jsx'
import Reportes from './pages/Reportes.jsx'
import Entradas from './pages/Entradas.jsx'
import Fiado from './pages/Fiado.jsx'
import Corte from './pages/Corte.jsx'
import MiTienda from './pages/MiTienda.jsx'
import Icono from './components/Icono.jsx'
import Planes, { ConfirmandoPago, Bloqueado } from './pages/Planes.jsx'
import { obtenerSuscripcion, estaActiva, abrirPortal } from './data/suscripcion.js'

const SECCIONES = [
  { id: 'caja', nombre: 'Caja' },
  { id: 'productos', nombre: 'Productos' },
  { id: 'entradas', nombre: 'Entradas' },
  { id: 'fiado', nombre: 'Fiado' },
  { id: 'corte', nombre: 'Corte' },
  { id: 'reportes', nombre: 'Reportes' },
] // el id también es el nombre del ícono

export default function App() {
  const [sesion, setSesion] = useState(undefined) // undefined = aún no sabemos
  const [estado, setEstado] = useState(configurado ? 'cargando' : 'sin-config')
  const [tienda, setTiendaActual] = useState(null)
  const [error, setError] = useState('')
  const [seccion, setSeccion] = useState('caja')
  const [recuperando, setRecuperando] = useState(false) // true al abrir el enlace de recuperación
  const [suscripcion, setSuscripcion] = useState(null)
  const [verPlanes, setVerPlanes] = useState(false)
  const [confirmandoPago, setConfirmandoPago] = useState(false)
  const [verMiTienda, setVerMiTienda] = useState(false)

  // Escuchar si el usuario entra o sale
  useEffect(() => {
    if (!configurado) return
    const { data } = supabase.auth.onAuthStateChange((evento, s) => {
      setSesion(s)
      if (evento === 'PASSWORD_RECOVERY') setRecuperando(true)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const usuarioId = sesion?.user?.id
  const sesionConocida = sesion !== undefined

  // Cuando cambia el usuario, cargar su tienda
  useEffect(() => {
    if (!configurado || !sesionConocida) return
    if (!usuarioId) {
      setTienda(null)
      setTiendaActual(null)
      setEstado('acceso')
      return
    }
    setEstado('cargando')
    obtenerMiTienda()
      .then((t) => {
        if (t) {
          setTienda(t)
          setTiendaActual(t)
          setSeccion('caja')
          return cargarSuscripcion().then(() => setEstado('listo'))
        } else {
          setEstado('crear-tienda')
        }
      })
      .catch((e) => {
        setError(e.message)
        setEstado('error')
      })
  }, [usuarioId, sesionConocida])

  async function alCrearTienda(nombre) {
    const t = await crearTienda(nombre)
    setTienda(t)
    setTiendaActual(t)
    await cargarSuscripcion()
    setEstado('listo')
  }

  // Lee la suscripción. Si regresamos de Stripe (?pago=ok), espera a que el aviso del pago llegue.
  async function cargarSuscripcion() {
    let s = await obtenerSuscripcion().catch(() => null)
    const params = new URLSearchParams(window.location.search)
    if (params.get('pago') === 'ok' && !estaActiva(s)) {
      setConfirmandoPago(true)
      for (let i = 0; i < 15 && !estaActiva(s); i++) {
        await new Promise((r) => setTimeout(r, 2000))
        s = await obtenerSuscripcion().catch(() => s)
      }
      setConfirmandoPago(false)
    }
    if (params.has('pago')) window.history.replaceState(null, '', window.location.pathname)
    setSuscripcion(s)
    setVerPlanes(false)
    return s
  }

  async function administrarSuscripcion() {
    try {
      await abrirPortal()
    } catch (e) {
      window.alert(`No se pudo abrir tu suscripción: ${e.message}`)
    }
  }

  const salir = () => supabase.auth.signOut()

  if (estado === 'sin-config') {
    const enLinea = window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1'
    return (
      <div className="acceso">
        <div className="ventana">
          <h2>Falta conectar Supabase</h2>
          <table className="tabla compacta">
            <tbody>
              <tr>
                <td><code>VITE_SUPABASE_URL</code></td>
                <td className={diagnostico.url === 'ok' ? 'ok-texto' : 'error'}>
                  {diagnostico.url === 'ok' ? `OK (${diagnostico.inicioUrl})` : diagnostico.url}
                </td>
              </tr>
              <tr>
                <td><code>VITE_SUPABASE_ANON_KEY</code></td>
                <td className={diagnostico.llave === 'ok' ? 'ok-texto' : 'error'}>
                  {diagnostico.llave === 'ok' ? 'OK' : diagnostico.llave}
                </td>
              </tr>
            </tbody>
          </table>
          {enLinea ? (
            <p className="sub">
              Estás en la versión publicada. Revisa estos nombres en Netlify → Site configuration → Environment
              variables, y luego en Deploys usa "Trigger deploy → Clear cache and deploy site".
            </p>
          ) : (
            <p className="sub">
              Estás en tu computadora. Revisa el archivo <code>.env.local</code> en la carpeta <code>pos-abarrotes</code>,
              y después detén la app (Ctrl + C) y vuelve a correr <code>npm run dev</code>.
            </p>
          )}
        </div>
      </div>
    )
  }
  if (recuperando) return <NuevaContrasena alTerminar={() => setRecuperando(false)} />
  if (estado === 'cargando') return <div className="acceso"><p className="sub">Cargando…</p></div>
  if (estado === 'error') {
    return (
      <div className="acceso">
        <div className="ventana">
          <h2>No se pudo conectar</h2>
          <p className="error">{error}</p>
          <button onClick={salir}>Salir</button>
        </div>
      </div>
    )
  }
  if (estado === 'acceso') return <Acceso />
  if (estado === 'crear-tienda') return <CrearTienda alCrear={alCrearTienda} alSalir={salir} />
  if (confirmandoPago) return <ConfirmandoPago />

  const activa = estaActiva(suscripcion)
  const soloConsulta = !activa
  // Portal de pago: una cuenta que nunca ha pagado no entra a la app hasta suscribirse
  if (!activa && !suscripcion?.yaPago) {
    return <Planes nombreTienda={tienda?.nombre} alSalir={salir} />
  }
  if (verPlanes) {
    return (
      <Planes nombreTienda={tienda?.nombre} vencida={soloConsulta} alSalir={salir} alCerrar={() => setVerPlanes(false)} />
    )
  }
  const renovar = () => (suscripcion?.tieneCliente && suscripcion.estado !== 'canceled' ? administrarSuscripcion() : setVerPlanes(true))
  const finPeriodo = suscripcion?.periodoFin
    ? new Date(suscripcion.periodoFin).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
    : ''

  const botonesNav = SECCIONES.map((s) => (
    <button
      key={s.id}
      className={seccion === s.id ? 'activo' : ''}
      onClick={() => {
        setSeccion(s.id)
        window.scrollTo(0, 0)
      }}
    >
      <Icono nombre={s.id} />
      <span>{s.nombre}</span>
    </button>
  ))

  return (
    <div className="app">
      <header className="barra">
        <div className="marca">
          <img className="marca-logo" src="/orbe-mark-dark.svg" alt="Orbe" />
          <div className="marca-texto">
            <strong>{tienda?.nombre}</strong>
            <small>
              <span className="marca-producto">Orbe</span> Tienda
            </small>
          </div>
        </div>
        <nav className="nav-superior">{botonesNav}</nav>
        <div className="usuario">
          <button onClick={() => setVerMiTienda(true)} title="Mi tienda">
            <Icono nombre="tienda" tam={18} />
            <span className="solo-escritorio">Mi tienda</span>
          </button>
          {suscripcion?.tieneCliente && (
            <button onClick={administrarSuscripcion} title="Mi suscripción">
              <Icono nombre="tarjeta" tam={18} />
              <span className="solo-escritorio">Mi suscripción</span>
            </button>
          )}
          <span className="solo-escritorio correo-usuario">{sesion?.user?.email}</span>
          <button onClick={salir} title="Salir">
            <Icono nombre="salir" tam={18} />
            <span className="solo-escritorio">Salir</span>
          </button>
        </div>
      </header>

      <main className="contenido">
        {soloConsulta && (
          <div className="aviso-suscripcion">
            <p>
              <strong>Modo consulta.</strong> Tu suscripción no está activa: puedes ver tu información, pero no vender ni
              registrar mercancía.
            </p>
            <button className="dorado" onClick={() => setVerPlanes(true)}>
              Renovar
            </button>
          </div>
        )}
        {!soloConsulta && suscripcion?.estado === 'past_due' && (
          <div className="aviso-suscripcion">
            <p>
              <strong>No pudimos cobrar tu suscripción.</strong> Actualiza tu tarjeta para no perder el acceso a la caja.
            </p>
            <button className="dorado" onClick={administrarSuscripcion}>
              Actualizar tarjeta
            </button>
          </div>
        )}
        {!soloConsulta && suscripcion?.cancelarAlFinal && (
          <div className="aviso-suscripcion suave">
            <p>Cancelaste tu suscripción: la caja funcionará hasta el {finPeriodo}.</p>
            <button onClick={administrarSuscripcion}>Reactivar</button>
          </div>
        )}
        {seccion === 'caja' && (soloConsulta ? <Bloqueado seccion="caja" alRenovar={renovar} /> : <Caja />)}
        {seccion === 'productos' && <Productos soloConsulta={soloConsulta} />}
        {seccion === 'entradas' && (soloConsulta ? <Bloqueado seccion="entradas" alRenovar={renovar} /> : <Entradas />)}
        {seccion === 'fiado' && <Fiado />}
        {seccion === 'corte' && <Corte soloConsulta={soloConsulta} />}
        {seccion === 'reportes' && <Reportes soloConsulta={soloConsulta} />}
      </main>

      <nav className="nav-inferior">{botonesNav}</nav>

      {verMiTienda && (
        <MiTienda
          tienda={tienda}
          alCerrar={() => setVerMiTienda(false)}
          alGuardar={(t) => {
            setTienda(t)
            setTiendaActual(t)
            setVerMiTienda(false)
          }}
        />
      )}
    </div>
  )
}
