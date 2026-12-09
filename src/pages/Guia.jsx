import { useEffect, useRef, useState } from 'react'
import { usuarioId } from '../data/sesion.js'

// Videos de la guía: viven en public/videos/ (tutorial-N.mp4 y su portada tutorial-N.jpg)
export const VIDEOS = [
  { n: 1, titulo: 'Cómo cobrar una venta', texto: 'Con lector, a granel y con el cambio.', duracion: '0:49' },
  { n: 2, titulo: 'Dar de alta un producto', texto: 'Con su código, precio y costo.', duracion: '0:41', soloDueno: true },
  { n: 3, titulo: 'Vender fiado y registrar un abono', texto: 'El saldo de cada cliente, sin libreta.', duracion: '0:48' },
  { n: 4, titulo: 'Hacer el corte de caja', texto: 'Cuentas el dinero y la app te dice si cuadra.', duracion: '0:43', soloDueno: true },
  { n: 5, titulo: 'Cargar productos desde Excel', texto: 'Sube cientos de productos de una vez.', duracion: '0:28', soloDueno: true },
  { n: 6, titulo: 'Cancelar o devolver una venta', texto: 'Si cobraste mal o te regresan algo.', duracion: '0:28' },
  { n: 7, titulo: 'Ver cuánto ganas', texto: 'Ventas, ganancia y lo que más te deja.', duracion: '0:27', soloDueno: true },
  { n: 8, titulo: 'Invitar a un cajero', texto: 'Cada quien con su propia cuenta.', duracion: '0:28', soloDueno: true },
  { n: 9, titulo: 'Registrar una entrada de mercancía', texto: 'Cuando llega el proveedor.', duracion: '0:40' },
]

const clave = () => `orbe-guia-vistos-${usuarioId() || 'anonimo'}`

// Videos vistos en este navegador (si el navegador no deja guardar, simplemente no se recuerda)
export function leerVistos() {
  try {
    return JSON.parse(window.localStorage.getItem(clave()) || '[]')
  } catch {
    return []
  }
}

function guardarVistos(lista) {
  try {
    window.localStorage.setItem(clave(), JSON.stringify(lista))
  } catch {
    /* sin almacenamiento */
  }
}

export default function Guia({ esDueno }) {
  const lista = VIDEOS.filter((v) => esDueno || !v.soloDueno)
  const [vistos, setVistos] = useState(leerVistos)
  const [abierto, setAbierto] = useState(null)
  const hechos = lista.filter((v) => vistos.includes(v.n)).length

  function marcarVisto(n) {
    setVistos((actual) => {
      if (actual.includes(n)) return actual
      const nueva = [...actual, n]
      guardarVistos(nueva)
      return nueva
    })
  }

  const indice = abierto ? lista.findIndex((v) => v.n === abierto.n) : -1
  const siguiente = indice >= 0 ? lista[indice + 1] : null

  return (
    <section>
      <div className="encabezado">
        <div>
          <h1>Guía de inicio rápido</h1>
          <p className="sub">Videos de menos de un minuto para aprender lo básico de Orbe Tienda.</p>
        </div>
        <div className="progreso-guia" aria-label={`${hechos} de ${lista.length} videos vistos`}>
          <span>
            {hechos} de {lista.length} vistos
          </span>
          <div className="pista-h">
            <div className="barra-h" style={{ width: `${(hechos / lista.length) * 100}%` }} />
          </div>
        </div>
      </div>

      <ul className="videos-guia">
        {lista.map((v) => {
          const visto = vistos.includes(v.n)
          return (
            <li key={v.n}>
              <button type="button" className="tarjeta-video" onClick={() => setAbierto(v)}>
                <span className="miniatura">
                  <img src={`/videos/tutorial-${v.n}.jpg`} alt="" loading="lazy" />
                  <span className="boton-play" aria-hidden="true">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
                    </svg>
                  </span>
                  <span className="duracion">{v.duracion}</span>
                </span>
                <span className="info-video">
                  <strong>{v.titulo}</strong>
                  <span className="sub">{v.texto}</span>
                  {visto && <span className="visto">✓ Visto</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      <p className="sub ayuda-guia">
        ¿Te quedó alguna duda? Escríbenos por{' '}
        <a href="https://wa.me/523921230001?text=Hola%2C%20tengo%20una%20duda%20con%20Orbe%20Tienda" target="_blank" rel="noreferrer">
          WhatsApp al 392 123 0001
        </a>{' '}
        y te ayudamos.
      </p>

      {abierto && (
        <ReproductorVideo
          key={abierto.n}
          video={abierto}
          siguiente={siguiente}
          alVer={() => marcarVisto(abierto.n)}
          alSiguiente={() => setAbierto(siguiente)}
          alCerrar={() => setAbierto(null)}
        />
      )}
    </section>
  )
}

function ReproductorVideo({ video, siguiente, alVer, alSiguiente, alCerrar }) {
  const ref = useRef(null)
  const [termino, setTermino] = useState(false)

  useEffect(() => {
    const tecla = (e) => e.key === 'Escape' && alCerrar()
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [alCerrar])

  // Cuenta como visto al pasar del 80% del video
  function avance() {
    const v = ref.current
    if (v && v.duration && v.currentTime / v.duration > 0.8) alVer()
  }

  return (
    <div className="fondo" onClick={(e) => e.target === e.currentTarget && alCerrar()}>
      <div className="ventana ventana-video" role="dialog" aria-label={video.titulo}>
        <div className="titulo-video">
          <h2>{video.titulo}</h2>
          <button type="button" onClick={alCerrar}>
            Cerrar
          </button>
        </div>
        <video
          ref={ref}
          src={`/videos/tutorial-${video.n}.mp4`}
          poster={`/videos/tutorial-${video.n}.jpg`}
          controls
          autoPlay
          playsInline
          onTimeUpdate={avance}
          onEnded={() => {
            alVer()
            setTermino(true)
          }}
        />
        {termino && siguiente && (
          <div className="siguiente-video">
            <span className="sub">Siguiente: {siguiente.titulo}</span>
            <button type="button" className="primario" onClick={alSiguiente}>
              Ver siguiente
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
