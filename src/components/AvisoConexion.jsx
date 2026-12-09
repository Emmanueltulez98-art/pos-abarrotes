import { useEffect, useRef, useState } from 'react'
import { useConexion, comprobar } from '../lib/conexion.js'

// Franja que aparece arriba cuando se va el internet, y un aviso corto cuando regresa
export default function AvisoConexion() {
  const enLinea = useConexion()
  const [regreso, setRegreso] = useState(false)
  const [revisando, setRevisando] = useState(false)
  const antes = useRef(enLinea)

  useEffect(() => {
    if (enLinea && !antes.current) {
      setRegreso(true)
      const t = setTimeout(() => setRegreso(false), 4000)
      antes.current = enLinea
      return () => clearTimeout(t)
    }
    if (!enLinea) setRegreso(false)
    antes.current = enLinea
  }, [enLinea])

  async function reintentar() {
    setRevisando(true)
    await comprobar()
    setRevisando(false)
  }

  if (!enLinea) {
    return (
      <div className="aviso-conexion sin-red" role="alert">
        <span className="punto" aria-hidden="true" />
        <p>
          <strong>Sin internet.</strong> Lo que hagas ahora no se guarda. Anota las ventas en papel y cóbralas en la
          app cuando regrese la conexión.
        </p>
        <button type="button" onClick={reintentar} disabled={revisando}>
          {revisando ? 'Revisando…' : 'Reintentar'}
        </button>
      </div>
    )
  }
  if (regreso) {
    return (
      <div className="aviso-conexion con-red" role="status">
        <span className="punto" aria-hidden="true" />
        <p>
          <strong>Volvió la conexión.</strong> Ya puedes seguir cobrando.
        </p>
      </div>
    )
  }
  return null
}
