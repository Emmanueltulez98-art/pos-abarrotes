import { useEffect, useState } from 'react'
import { supabase, configurado, diagnostico } from './lib/supabase.js'
import { setTienda, setUsuario } from './data/sesion.js'
import { obtenerAcceso, crearTienda } from './data/tienda.js'
import { aceptarInvitacion, rechazarInvitacion } from './data/usuarios.js'
import Acceso, { CrearTienda, NuevaContrasena } from './pages/Acceso.jsx'
import Productos from './pages/Productos.jsx'
import Caja from './pages/Caja.jsx'
import Reportes from './pages/Reportes.jsx'
import Entradas from './pages/Entradas.jsx'
import Fiado from './pages/Fiado.jsx'
import Corte from './pages/Corte.jsx'
import MiTienda from './pages/MiTienda.jsx'
import Usuarios, { Invitaciones } from './pages/Usuarios.jsx'
import Icono from './components/Icono.jsx'
import Guia, { leerVistos } from './pages/Guia.jsx'
import { usarEquipo, equipoVigente, soltarEquipo } from './data/equipo.js'
import OtroEquipo from './pages/OtroEquipo.jsx'
import Planes, { ConfirmandoPago, Bloqueado } from './pages/Planes.jsx'
import { obtenerSuscripcion, estaActiva, abrirPortal, diasDePrueba, BETA_GRATIS, CAJAS_BETA, LIGA_APOYO } from './data/suscripcion.js'

const SECCIONES = [
  { id: 'caja', nombre: 'Caja' },
  { id: 'productos', nombre: 'Productos' },
  { id: 'entradas', nombre: 'Entradas' },
  { id: 'fiado', nombre: 'Fiado' },
  { id: 'corte', nombre: 'Corte' },
  { id: 'reportes', nombre: 'Reportes', soloDueno: true },
  { id: 'guia', nombre: 'Guía' },
] // el id también es el nombre del ícono

export default function App() {
  const [sesion, setSesion] = useState(undefined) // undefined = aún no sabemos
  const [estado, setEstado] = useState(configurado ? 'cargando' : 'sin-config')
  const [tienda, setTiendaActual] = useState(null)
  const [error, setError] = useState('')
  const [seccion, setSeccion] = useState('caja')
  const [avisoGuiaCerrado, setAvisoGuiaCerrado] = useState(false)
  const [recuperando, setRecuperando] = useState(false) // true al abrir el enlace de recuperación
  const [suscripcion, setSuscripcion] = useState(null)
  const [avisoBetaCerrado, setAvisoBetaCerrado] = useState(false)
  // Stripe regresa con ?apoyo=gracias después de una aportación
  const [graciasApoyo, setGraciasApoyo] = useState(() => {
    try {
      const p = new URLSearchParams(window.location.search)
      if (p.get('apoyo') !== 'gracias') return false
      window.history.replaceState(null, '', window.location.pathname)
      return true
    } catch {
      return false
    }
  })
  const [verPlanes, setVerPlanes] = useState(false) // false, true (renovar) o 'cambio' (cambiar de plan)
  const [equipos, setEquipos] = useState(null) // { limite, otras } cuando la cuenta ya está abierta en otro equipo
  const [excedida, setExcedida] = useState(false) // cajero de una tienda con más cajas de las de su plan
  const [confirmandoPago, setConfirmandoPago] = useState(false)
  const [verMiTienda, setVerMiTienda] = useState(false)
  const [verUsuarios, setVerUsuarios] = useState(false)
  const [rol, setRol] = useState('dueno') // 'dueno' o 'cajero'
  const [nombreUsuario, setNombreUsuario] = useState('')
  const [acceso, setAcceso] = useState(null) // invitaciones pendientes cuando no hay tienda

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
    entrarEnEsteEquipo().catch((e) => {
      setError(e.message)
      setEstado('error')
    })
  }, [usuarioId, sesionConocida])

  // Primero se revisa que la cuenta pueda usarse en este equipo; luego se carga la tienda
  async function entrarEnEsteEquipo({ forzar = false } = {}) {
    const r = await usarEquipo({ forzar })
    if (!r.ok) {
      setEquipos(r)
      setEstado('otro-equipo')
      return
    }
    setEquipos(null)
    await cargarAcceso()
  }

  // Mientras se usa la app, cada minuto (y al volver a la ventana) se revisa que este equipo
  // siga autorizado. Si la cuenta se abrió en otro equipo, aquí se cierra.
  useEffect(() => {
    if (estado !== 'listo') return
    let activo = true
    const revisar = async () => {
      if (document.visibilityState === 'hidden') return
      const vigente = await equipoVigente()
      if (activo && !vigente) setEstado('fuera')
    }
    const intervalo = setInterval(revisar, 60000)
    document.addEventListener('visibilitychange', revisar)
    window.addEventListener('focus', revisar)
    return () => {
      activo = false
      clearInterval(intervalo)
      document.removeEventListener('visibilitychange', revisar)
      window.removeEventListener('focus', revisar)
    }
  }, [estado])

  // Tienda propia (dueño), tienda donde es cajero, o invitaciones pendientes
  async function cargarAcceso() {
    setUsuario(usuarioId)
    const a = await obtenerAcceso()
    if (a.tienda && a.rol) {
      setTienda(a.tienda, a.rol)
      setTiendaActual(a.tienda)
      setRol(a.rol)
      setNombreUsuario(a.nombre)
      setExcedida(a.rol === 'cajero' && a.excedida)
      setSeccion('caja')
      await cargarSuscripcion()
      setEstado('listo')
    } else if (a.invitaciones.length > 0 || a.quitado) {
      setAcceso(a)
      setEstado('invitaciones')
    } else {
      setEstado('crear-tienda')
    }
  }

  async function alAceptarInvitacion(id) {
    await aceptarInvitacion(id)
    await cargarAcceso()
  }

  async function alRechazarInvitacion(id) {
    await rechazarInvitacion(id)
    await cargarAcceso()
  }

  async function alCrearTienda(nombre) {
    const t = await crearTienda(nombre)
    setTienda(t, 'dueno')
    setTiendaActual(t)
    setRol('dueno')
    await cargarSuscripcion()
    setEstado('listo')
  }

  // Lee la suscripción. Si regresamos de Stripe (?pago=ok), espera a que el aviso del pago llegue.
  async function cargarSuscripcion() {
    let s = await obtenerSuscripcion().catch(() => null)
    const params = new URLSearchParams(window.location.search)
    // Pagado = activa y con suscripción de Stripe (en la prueba ya está activa, pero aún no paga)
    const pagado = (x) => estaActiva(x) && !!x?.yaPago
    if (params.get('pago') === 'ok' && !pagado(s)) {
      setConfirmandoPago(true)
      for (let i = 0; i < 15 && !pagado(s); i++) {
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

  // Después de cambiar de plan, espera a que Stripe avise el cambio (unos segundos)
  async function alCambiarPlan(nivel) {
    setConfirmandoPago(true)
    let s = suscripcion
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000))
      s = await obtenerSuscripcion().catch(() => s)
      if (s?.nivel === nivel) break
    }
    setSuscripcion(s)
    setConfirmandoPago(false)
    setVerPlanes(false)
  }

  async function administrarSuscripcion() {
    try {
      await abrirPortal()
    } catch (e) {
      window.alert(`No se pudo abrir tu suscripción: ${e.message}`)
    }
  }

  const salir = async () => {
    await soltarEquipo()
    await supabase.auth.signOut({ scope: 'local' })
  }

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
              Estás en la versión publicada. Revisa estos nombres en Cloudflare → Workers & Pages → orbe-tienda →
              Settings → Build → Variables (deben ir como variables de compilación) y vuelve a publicar.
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
  if (estado === 'otro-equipo' || estado === 'fuera') {
    return (
      <OtroEquipo
        fuera={estado === 'fuera'}
        limite={equipos?.limite || (rol === 'dueno' ? 2 : 1)}
        otras={equipos?.otras || []}
        alUsarAqui={async () => {
          if (estado === 'fuera') {
            await usarEquipo({ forzar: true })
            window.location.reload() // vuelve a cargar todo desde cero en este equipo
            return
          }
          setEstado('cargando')
          await entrarEnEsteEquipo({ forzar: true })
        }}
        alSalir={async () => {
          // Si quedó fuera, su sesión ya no cuenta: solo se cierra aquí
          await supabase.auth.signOut({ scope: 'local' })
        }}
      />
    )
  }
  if (estado === 'crear-tienda') return <CrearTienda alCrear={alCrearTienda} alSalir={salir} />
  if (estado === 'invitaciones') {
    return (
      <Invitaciones
        invitaciones={acceso?.invitaciones || []}
        quitado={acceso?.quitado}
        correo={sesion?.user?.email}
        alAceptar={alAceptarInvitacion}
        alRechazar={alRechazarInvitacion}
        alCrearPropia={() => setEstado('crear-tienda')}
        alSalir={salir}
      />
    )
  }
  if (confirmandoPago) return <ConfirmandoPago />

  const activa = estaActiva(suscripcion)
  const soloConsulta = !activa
  const esDueno = rol === 'dueno'
  if (excedida) {
    return (
      <div className="acceso">
        <div className="ventana">
          <h2>{tienda?.nombre}</h2>
          <p className="sub">
            {BETA_GRATIS
              ? `Durante la beta cada tienda tiene ${CAJAS_BETA} cajas y esta tiene más cajeros, así que por ahora los cajeros no pueden entrar. Avísale al dueño para que quite usuarios.`
              : 'La tienda tiene más cajeros de los que incluye su plan, así que por ahora los cajeros no pueden entrar. Avísale al dueño: puede quitar usuarios o cambiar al plan Plus.'}
          </p>
          <button
            className="primario"
            onClick={() => {
              setEstado('cargando')
              cargarAcceso().catch((e) => {
                setError(e.message)
                setEstado('error')
              })
            }}
          >
            Volver a intentar
          </button>
          <button className="enlace centro" onClick={salir}>
            Salir
          </button>
        </div>
      </div>
    )
  }
  // El cajero no paga: si la tienda nunca ha tenido suscripción, solo ve un aviso
  if (!activa && !suscripcion?.yaPago && !esDueno) {
    return (
      <div className="acceso">
        <div className="ventana">
          <h2>{tienda?.nombre}</h2>
          <p className="sub">La tienda todavía no tiene una suscripción activa. Pídele al dueño que la active para empezar a vender.</p>
          <button onClick={salir}>Salir</button>
        </div>
      </div>
    )
  }
  // Portal de pago: una cuenta que nunca ha pagado no entra a la app hasta suscribirse
  if (!activa && !suscripcion?.yaPago) {
    return <Planes nombreTienda={tienda?.nombre} pruebaTerminada={!!suscripcion?.enPrueba} alSalir={salir} />
  }
  if (verPlanes) {
    return (
      <Planes
        nombreTienda={tienda?.nombre}
        vencida={soloConsulta}
        finPrueba={suscripcion?.enPrueba ? suscripcion.periodoFin : null}
        actual={verPlanes === 'cambio' ? { nivel: suscripcion?.nivel, plan: suscripcion?.plan } : null}
        alSalir={salir}
        alCerrar={() => setVerPlanes(false)}
        alCambiado={alCambiarPlan}
      />
    )
  }
  // Solo una suscripción pagada y vigente se puede cambiar de plan (la cortesía ya es Plus)
  const puedeCambiarPlan = activa && suscripcion?.tieneCliente && suscripcion?.plan !== 'cortesia' && !!suscripcion?.yaPago
  const renovar = () => (suscripcion?.tieneCliente && suscripcion.estado !== 'canceled' ? administrarSuscripcion() : setVerPlanes(true))
  const finPeriodo = suscripcion?.periodoFin
    ? new Date(suscripcion.periodoFin).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
    : ''

  // Aviso de la guía: solo mientras no haya visto ningún video ni lo haya cerrado
  const claveAvisoGuia = `orbe-guia-aviso-${sesion?.user?.id || ''}`
  let avisoGuiaGuardado = false
  try {
    avisoGuiaGuardado = window.localStorage.getItem(claveAvisoGuia) === 'cerrado'
  } catch {
    /* sin almacenamiento */
  }
  const mostrarAvisoGuia = !avisoGuiaCerrado && !avisoGuiaGuardado && leerVistos().length === 0
  function cerrarAvisoGuia() {
    try {
      window.localStorage.setItem(claveAvisoGuia, 'cerrado')
    } catch {
      /* sin almacenamiento */
    }
    setAvisoGuiaCerrado(true)
  }
  // Aviso de la beta: se muestra hasta que el dueño lo cierra
  const claveAvisoBeta = `orbe-beta-aviso-${sesion?.user?.id || ''}`
  let avisoBetaGuardado = false
  try {
    avisoBetaGuardado = window.localStorage.getItem(claveAvisoBeta) === 'cerrado'
  } catch {
    /* sin almacenamiento */
  }
  const mostrarAvisoBeta = !avisoBetaCerrado && !avisoBetaGuardado
  function cerrarAvisoBeta() {
    try {
      window.localStorage.setItem(claveAvisoBeta, 'cerrado')
    } catch {
      /* sin almacenamiento */
    }
    setAvisoBetaCerrado(true)
  }

  function irAGuia() {
    cerrarAvisoGuia()
    setSeccion('guia')
    window.scrollTo(0, 0)
  }

  const botonesNav = SECCIONES.filter((s) => esDueno || !s.soloDueno).map((s) => (
    <button
      key={s.id}
      className={`${seccion === s.id ? 'activo' : ''}${s.id === 'guia' ? ' nav-guia' : ''}`}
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
          {esDueno && (
            <button onClick={() => setVerMiTienda(true)} title="Mi tienda">
              <Icono nombre="tienda" tam={18} />
              <span className="solo-escritorio">Mi tienda</span>
            </button>
          )}
          {esDueno && (
            <button onClick={() => setVerUsuarios(true)} title="Usuarios">
              <Icono nombre="usuarios" tam={18} />
              <span className="solo-escritorio">Usuarios</span>
            </button>
          )}
          {esDueno && LIGA_APOYO && (
            <a className="boton boton-apoyo" href={LIGA_APOYO} target="_blank" rel="noopener noreferrer" title="Apoya el proyecto">
              <Icono nombre="corazon" tam={18} />
              <span className="solo-escritorio">Apoya el proyecto</span>
            </a>
          )}
          {!BETA_GRATIS && esDueno && suscripcion?.tieneCliente && (
            <button onClick={administrarSuscripcion} title="Mi suscripción">
              <Icono nombre="tarjeta" tam={18} />
              <span className="solo-escritorio">Mi suscripción</span>
            </button>
          )}
          <span className="solo-escritorio correo-usuario">
            {esDueno ? sesion?.user?.email : `${nombreUsuario || sesion?.user?.email} · Cajero`}
          </span>
          <button className="solo-movil" onClick={() => irAGuia()} title="Guía">
            <Icono nombre="guia" tam={18} />
          </button>
          <button onClick={salir} title="Salir">
            <Icono nombre="salir" tam={18} />
            <span className="solo-escritorio">Salir</span>
          </button>
        </div>
      </header>

      <main className="contenido">
        {soloConsulta && !esDueno && (
          <div className="aviso-suscripcion">
            <p>
              <strong>Modo consulta.</strong> La suscripción de la tienda no está activa. Avísale al dueño para volver a
              vender.
            </p>
          </div>
        )}
        {soloConsulta && esDueno && (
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
        {!BETA_GRATIS && esDueno && !soloConsulta && suscripcion?.enPrueba && (
          <AvisoPrueba dias={diasDePrueba(suscripcion)} fin={suscripcion.periodoFin} alElegir={() => setVerPlanes(true)} />
        )}
        {!BETA_GRATIS && esDueno && !soloConsulta && suscripcion?.estado === 'past_due' && (
          <div className="aviso-suscripcion">
            <p>
              <strong>No pudimos cobrar tu suscripción.</strong> Actualiza tu tarjeta para no perder el acceso a la caja.
            </p>
            <button className="dorado" onClick={administrarSuscripcion}>
              Actualizar tarjeta
            </button>
          </div>
        )}
        {!BETA_GRATIS && esDueno && !soloConsulta && suscripcion?.cancelarAlFinal && (
          <div className="aviso-suscripcion suave">
            <p>Cancelaste tu suscripción: la caja funcionará hasta el {finPeriodo}.</p>
            <button onClick={administrarSuscripcion}>Reactivar</button>
          </div>
        )}
        {BETA_GRATIS && esDueno && graciasApoyo && (
          <div className="aviso-suscripcion suave aviso-apoyo">
            <p>
              <strong>Gracias por apoyar a Orbe Tienda.</strong> Tu aportación nos ayuda a mantener la app gratis y a
              seguir mejorándola.
            </p>
            <button onClick={() => setGraciasApoyo(false)}>Cerrar</button>
          </div>
        )}
        {BETA_GRATIS && esDueno && !graciasApoyo && mostrarAvisoBeta && (
          <div className="aviso-suscripcion suave aviso-apoyo">
            <p>
              <strong>Orbe Tienda es gratis durante la beta.</strong>{' '}
              {LIGA_APOYO
                ? 'Si te ayuda en tu negocio, puedes apoyar el proyecto con lo que quieras. Es voluntario.'
                : 'Si algo falla o se te ocurre una mejora, escríbenos por WhatsApp al 392 123 0001.'}
            </p>
            <div className="aviso-apoyo-botones">
              {LIGA_APOYO && (
                <a className="boton dorado" href={LIGA_APOYO} target="_blank" rel="noopener noreferrer">
                  <Icono nombre="corazon" tam={18} />
                  Apoya el proyecto
                </a>
              )}
              <button onClick={cerrarAvisoBeta}>Cerrar</button>
            </div>
          </div>
        )}
        {mostrarAvisoGuia && seccion !== 'guia' && (
          <div className="aviso-suscripcion suave aviso-guia">
            <p>
              <strong>¿Primera vez en Orbe Tienda?</strong> Mira la guía de inicio rápido: videos de menos de un minuto
              para aprender lo básico.
            </p>
            <div className="botones-aviso">
              <button className="primario" onClick={() => irAGuia()}>
                Ver la guía
              </button>
              <button onClick={cerrarAvisoGuia}>Ahora no</button>
            </div>
          </div>
        )}
        {seccion === 'caja' &&
          (soloConsulta ? <Bloqueado seccion="caja" alRenovar={esDueno ? renovar : null} /> : <Caja />)}
        {seccion === 'productos' && <Productos soloConsulta={soloConsulta || !esDueno} />}
        {seccion === 'entradas' &&
          (soloConsulta ? <Bloqueado seccion="entradas" alRenovar={esDueno ? renovar : null} /> : <Entradas />)}
        {seccion === 'fiado' && <Fiado />}
        {seccion === 'corte' && <Corte soloConsulta={soloConsulta} />}
        {seccion === 'reportes' && esDueno && <Reportes soloConsulta={soloConsulta} />}
        {seccion === 'guia' && <Guia esDueno={esDueno} />}
      </main>

      <nav className="nav-inferior">{botonesNav}</nav>

      {verMiTienda && (
        <MiTienda
          tienda={tienda}
          alCerrar={() => setVerMiTienda(false)}
          alGuardar={(t) => {
            setTienda(t, 'dueno')
            setTiendaActual(t)
            setVerMiTienda(false)
          }}
        />
      )}

      {verUsuarios && (
        <Usuarios
          correoDueno={sesion?.user?.email}
          soloConsulta={soloConsulta}
          nivel={suscripcion?.nivel || 'basico'}
          enPrueba={!!suscripcion?.enPrueba}
          beta={BETA_GRATIS}
          alCambiarPlan={
            puedeCambiarPlan && !BETA_GRATIS
              ? () => {
                  setVerUsuarios(false)
                  setVerPlanes('cambio')
                }
              : null
          }
          alCerrar={() => setVerUsuarios(false)}
        />
      )}
    </div>
  )
}

// Aviso al dueño mientras dura su prueba gratis
function AvisoPrueba({ dias, fin, alElegir }) {
  const fecha = new Date(fin).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })
  const cuando = dias <= 1 ? 'Tu prueba gratis termina hoy' : dias === 2 ? 'Tu prueba gratis termina mañana' : `Te quedan ${dias} días de prueba gratis`
  return (
    <div className={`aviso-suscripcion${dias <= 2 ? '' : ' suave'}`}>
      <p>
        {dias <= 2 ? (
          <>
            <strong>{cuando}.</strong> Elige tu plan para seguir vendiendo sin interrupciones; todo lo que registraste se
            queda guardado.
          </>
        ) : (
          <>
            <strong>{cuando}</strong> (hasta el {fecha}). Elige tu plan cuando quieras: no se cobra nada antes de que
            termine tu prueba.
          </>
        )}
      </p>
      <button className="dorado" onClick={alElegir}>
        Elegir plan
      </button>
    </div>
  )
}
