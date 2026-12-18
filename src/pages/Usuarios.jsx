import { useEffect, useState } from 'react'
import {
  obtenerUsuarios,
  invitarCajero,
  cancelarInvitacion,
  quitarUsuario,
  enlaceInvitacion,
  infoCajas,
} from '../data/usuarios.js'
import { nombreTienda } from '../data/sesion.js'
import { PLANES } from '../data/suscripcion.js'

const fecha = (f) => new Date(f).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })

// Ventana "Usuarios": el dueño invita cajeros y les quita el acceso
export default function Usuarios({ correoDueno, soloConsulta = false, nivel = 'basico', enPrueba = false, beta = false, alCambiarPlan, alCerrar }) {
  const [datos, setDatos] = useState(null)
  const [cajas, setCajas] = useState(null) // { usadas, limite }
  const [error, setError] = useState('')
  const [form, setForm] = useState({ nombre: '', correo: '' })
  const [errorForm, setErrorForm] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [recienInvitado, setRecienInvitado] = useState(null)

  async function recargar() {
    try {
      const [d, c] = await Promise.all([obtenerUsuarios(), infoCajas()])
      setDatos(d)
      setCajas(c)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => {
    recargar()
  }, [])

  async function invitar(e) {
    e.preventDefault()
    const nombre = form.nombre.trim()
    const correo = form.correo.trim().toLowerCase()
    if (!nombre) return setErrorForm('Escribe el nombre del cajero.')
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return setErrorForm('Escribe un correo válido.')
    setGuardando(true)
    setErrorForm('')
    try {
      await invitarCajero({ nombre, correo })
      setRecienInvitado({ nombre, correo })
      setForm({ nombre: '', correo: '' })
      await recargar()
    } catch (err) {
      setErrorForm(err.message)
    } finally {
      setGuardando(false)
    }
  }

  async function cancelar(inv) {
    if (!window.confirm(`¿Cancelar la invitación de ${inv.nombre}?`)) return
    try {
      await cancelarInvitacion(inv.id)
      if (recienInvitado?.correo === inv.correo) setRecienInvitado(null)
      await recargar()
    } catch (err) {
      setError(err.message)
    }
  }

  async function quitar(u) {
    if (!window.confirm(`¿Quitarle el acceso a ${u.nombre}? Ya no podrá entrar a la tienda. Sus ventas se quedan en los reportes.`)) return
    try {
      await quitarUsuario(u.id)
      await recargar()
    } catch (err) {
      setError(err.message)
    }
  }

  const pendientes = datos?.invitaciones.length || 0
  const excedida = !!cajas && cajas.usadas > cajas.limite
  const lleno = !!cajas && cajas.usadas + pendientes >= cajas.limite

  return (
    <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && alCerrar()}>
      <div className="ventana usuarios-ventana">
        <div>
          <h2>Usuarios de la tienda</h2>
          <p className="sub">
            Cada cajero entra con su propia cuenta. Puede vender, fiar, recibir abonos, registrar mercancía y salidas de
            efectivo. No puede cambiar productos ni precios, ver reportes ni hacer cortes.
          </p>
        </div>

        {error && <p className="error">{error}</p>}

        {cajas && (
          <div className={`cajas-plan${excedida ? ' excedida' : ''}`}>
            <div>
              <strong>
                {cajas.usadas} de {cajas.limite} cajas
              </strong>
              <span>
                {beta ? 'Beta gratis' : enPrueba ? 'Prueba gratis (como Plus)' : `Plan ${PLANES[nivel]?.nombre || 'Básico'}`}
                {pendientes > 0 ? ` · ${pendientes} ${pendientes === 1 ? 'invitación aparta' : 'invitaciones apartan'} caja` : ''}
              </span>
            </div>
            {!beta && nivel !== 'plus' && alCambiarPlan && (
              <button className="dorado" onClick={alCambiarPlan}>
                Cambiar a Plus ({PLANES.plus.cajas} cajas)
              </button>
            )}
          </div>
        )}
        {excedida && (
          <p className="error">
            {beta ? `Durante la beta cada tienda tiene ${cajas.limite} cajas contándote a ti` : 'Tienes más cajeros de los que incluye tu plan'}, así que ningún cajero puede entrar. Quita{' '}
            {cajas.usadas - cajas.limite === 1 ? 'a 1 cajero' : `a ${cajas.usadas - cajas.limite} cajeros`}
            {!beta && nivel !== 'plus' ? ' o cambia al plan Plus' : ''}.
          </p>
        )}

        <ul className="lista-usuarios">
          <li>
            <div>
              <strong>Tú</strong>
              <div className="unidad">{correoDueno}</div>
            </div>
            <span className="estado ok">Dueño</span>
          </li>
          {datos?.usuarios.map((u) => (
            <li key={u.id}>
              <div>
                <strong>{u.nombre}</strong>
                <div className="unidad">
                  {u.correo} · desde el {fecha(u.desde)}
                </div>
              </div>
              <div className="mov-derecha">
                <span className="estado">Cajero</span>
                <button className="enlace texto-peligro" onClick={() => quitar(u)}>
                  Quitar
                </button>
              </div>
            </li>
          ))}
          {datos?.invitaciones.map((i) => (
            <li key={i.id}>
              <div>
                <strong>{i.nombre}</strong>
                <div className="unidad">{i.correo} · todavía no acepta</div>
              </div>
              <div className="mov-derecha">
                <span className="estado bajo">Invitado</span>
                <a className="enlace" href={enlaceInvitacion(i, nombreTienda())} target="_blank" rel="noreferrer">
                  Enviar por WhatsApp
                </a>
                <button className="enlace texto-peligro" onClick={() => cancelar(i)}>
                  Cancelar
                </button>
              </div>
            </li>
          ))}
          {!datos && !error && <li className="sub">Cargando…</li>}
        </ul>

        {recienInvitado && (
          <div className="aviso-invitacion">
            <p>
              <strong>Listo, {recienInvitado.nombre} quedó invitado.</strong> Pídele que entre a{' '}
              <strong>app.orbetienda.com</strong>, cree su cuenta con <strong>{recienInvitado.correo}</strong>, confirme
              su correo y acepte la invitación.
            </p>
            <a className="boton-whatsapp" href={enlaceInvitacion(recienInvitado, nombreTienda())} target="_blank" rel="noreferrer">
              Mandarle las instrucciones por WhatsApp
            </a>
          </div>
        )}

        {!soloConsulta && lleno && (
          <div className="form-invitar">
            <p className="sub">
              {beta ? 'Ya usas las cajas de la beta.' : 'Ya usas todas las cajas de tu plan.'}{' '}
              {beta
                ? 'Para invitar a alguien más, quita a un cajero o cancela una invitación.'
                : nivel !== 'plus'
                ? alCambiarPlan
                  ? `Para invitar a alguien más, cambia al plan Plus (${PLANES.plus.cajas} cajas).`
                  : 'Para invitar a alguien más necesitas el plan Plus.'
                : 'Para invitar a alguien más, quita a un cajero o cancela una invitación.'}
            </p>
            <div className="botones">
              <button type="button" className="primario" onClick={alCerrar}>
                Cerrar
              </button>
            </div>
          </div>
        )}
        {!soloConsulta && !lleno && (
          <form className="form-invitar" onSubmit={invitar}>
            <h3>Invitar a un cajero</h3>
            <div className="dos-columnas">
              <label>
                Nombre
                <input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej. Pepe" />
              </label>
              <label>
                Correo
                <input
                  type="email"
                  value={form.correo}
                  onChange={(e) => setForm({ ...form, correo: e.target.value })}
                  placeholder="correo@ejemplo.com"
                />
              </label>
            </div>
            {errorForm && <p className="error">{errorForm}</p>}
            <div className="botones">
              <button type="button" onClick={alCerrar}>
                Cerrar
              </button>
              <button type="submit" className="primario" disabled={guardando}>
                {guardando ? 'Invitando…' : 'Invitar'}
              </button>
            </div>
          </form>
        )}
        {soloConsulta && (
          <div className="botones">
            <button className="primario" onClick={alCerrar}>
              Cerrar
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// Pantalla para quien entra sin tienda propia: aceptar una invitación o crear su tienda
export function Invitaciones({ invitaciones, quitado, correo, alAceptar, alRechazar, alCrearPropia, alSalir }) {
  const [trabajando, setTrabajando] = useState(null)
  const [error, setError] = useState('')

  async function hacer(id, accion) {
    setTrabajando(id)
    setError('')
    try {
      await accion(id)
    } catch (e) {
      setError(e.message)
      setTrabajando(null)
    }
  }

  return (
    <div className="acceso">
      <div className="ventana">
        <img src="/orbe-logo.svg" alt="Orbe" className="logo-centro" />
        {invitaciones.length > 0 ? (
          <>
            <h2>Te invitaron a una tienda</h2>
            <p className="sub">Al aceptar, entrarás como cajero con la cuenta {correo}.</p>
            <ul className="lista-usuarios">
              {invitaciones.map((i) => (
                <li key={i.id}>
                  <div>
                    <strong>{i.tienda}</strong>
                    <div className="unidad">Como cajero: {i.nombre}</div>
                  </div>
                  <div className="mov-derecha">
                    <button className="enlace" disabled={!!trabajando} onClick={() => hacer(i.id, alRechazar)}>
                      Rechazar
                    </button>
                    <button className="primario" disabled={!!trabajando} onClick={() => hacer(i.id, alAceptar)}>
                      {trabajando === i.id ? 'Entrando…' : 'Aceptar'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h2>Ya no tienes acceso</h2>
            <p className="sub">
              {quitado
                ? 'El dueño de la tienda quitó tu acceso. Si fue un error, pídele que te invite de nuevo.'
                : 'Esta cuenta no tiene tienda.'}
            </p>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <button className="enlace centro" onClick={alCrearPropia}>
          Mejor quiero crear mi propia tienda
        </button>
        <button className="enlace centro" onClick={alSalir}>
          Salir
        </button>
      </div>
    </div>
  )
}
