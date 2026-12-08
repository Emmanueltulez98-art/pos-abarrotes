import { useState } from 'react'
import { haceCuanto } from '../data/equipo.js'

// Aviso cuando la cuenta ya está abierta en otro equipo (o cuando este equipo quedó fuera)
export default function OtroEquipo({ fuera, limite = 1, otras, alUsarAqui, alSalir }) {
  const [trabajando, setTrabajando] = useState(false)
  const [error, setError] = useState('')
  // Si se continúa, se cierra el equipo que lleva más tiempo sin usarse
  const seCierra = otras[0]

  async function usarAqui() {
    setTrabajando(true)
    setError('')
    try {
      await alUsarAqui()
    } catch (e) {
      setError(e.message)
      setTrabajando(false)
    }
  }

  return (
    <div className="acceso">
      <div className="ventana">
        <img src="/orbe-logo.svg" alt="Orbe" className="logo-centro" />
        {fuera ? (
          <>
            <h2>Tu cuenta se abrió en otro equipo</h2>
            <p className="sub">
              Por seguridad, cada cuenta solo puede estar abierta en {limite === 2 ? 'dos equipos' : 'un equipo'} a la vez,
              así que aquí se cerró. Si vas a seguir trabajando en este equipo, se cerrará en el que lleva más tiempo sin usarse.
            </p>
          </>
        ) : (
          <>
            <h2>Tu cuenta ya está abierta en {otras.length === 1 ? 'otro equipo' : `${otras.length} equipos`}</h2>
            <p className="sub">
              Cada cuenta puede estar abierta en {limite === 2 ? 'dos equipos' : 'un equipo'} a la vez.
              {limite === 1 && ' Si cada persona necesita su propia caja, el dueño puede invitarla en "Usuarios".'}
            </p>
            <ul className="lista-usuarios">
              {otras.map((o, i) => (
                <li key={i}>
                  <div>
                    <strong>{o.descripcion}</strong>
                    <div className="unidad">Usada {haceCuanto(o.ultimoUso)}</div>
                  </div>
                  {o === seCierra && <span className="estado bajo">Se cerrará</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <button className="primario grande" disabled={trabajando} onClick={usarAqui}>
          {trabajando ? 'Entrando…' : 'Usar aquí'}
        </button>
        <button className="enlace centro" disabled={trabajando} onClick={alSalir}>
          Salir
        </button>
      </div>
    </div>
  )
}
