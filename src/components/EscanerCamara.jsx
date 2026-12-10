import { useEffect, useRef, useState } from 'react'
import Icono from './Icono.jsx'
import { camaraDisponible, crearDetector, avisoLectura, prepararSonido } from '../lib/escaner.js'

// Ventana con la cámara para leer códigos de barras.
// onDetectar(codigo) se llama con cada código leído. Puede regresar
// { texto, tipo: 'ok' | 'error' } para mostrarlo sobre la cámara. Si la pantalla que
// la abrió ya no necesita la cámara (por ejemplo, va a dar de alta un producto),
// simplemente la cierra.
// children: un resumen que se muestra abajo (por ejemplo, el total de la venta).

const ESPERA_MISMO_CODIGO = 1000 // ms sin ver el código antes de volver a contarlo (evita sumar dos veces el mismo)

function mensajeDeError(e) {
  const nombre = e?.name || e?.message
  if (nombre === 'sin-camara' || nombre === 'NotFoundError' || nombre === 'OverconstrainedError')
    return 'Este equipo no tiene una cámara disponible.'
  if (nombre === 'NotAllowedError' || nombre === 'SecurityError')
    return 'No se dio permiso para usar la cámara. Permítelo en el navegador (toca el candado junto a la dirección) y vuelve a intentar.'
  if (nombre === 'NotReadableError' || nombre === 'AbortError')
    return 'La cámara la está usando otra aplicación. Ciérrala y vuelve a intentar.'
  if (nombre === 'lector')
    return 'No se pudo cargar el lector de códigos. Revisa tu internet y vuelve a intentar.'
  return 'No se pudo abrir la cámara. Vuelve a intentar.'
}

export default function EscanerCamara({ titulo = 'Escanear con la cámara', ayuda, onDetectar, onCerrar, children }) {
  const videoRef = useRef(null)
  const pistaRef = useRef(null)
  const onDetectarRef = useRef(onDetectar)
  onDetectarRef.current = onDetectar
  const [estado, setEstado] = useState('iniciando') // iniciando | listo | error
  const [error, setError] = useState('')
  const [linterna, setLinterna] = useState(null) // null: el equipo no tiene; true/false: prendida/apagada
  const [mensaje, setMensaje] = useState(null) // { texto, tipo, id }
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    let vivo = true
    let stream = null
    let reloj = null
    let ultimo = ''
    let ultimoMomento = 0

    async function iniciar() {
      setEstado('iniciando')
      setError('')
      setLinterna(null)
      if (!camaraDisponible()) throw new Error('sin-camara')
      const detectorListo = crearDetector().catch(() => {
        throw new Error('lector')
      })
      detectorListo.catch(() => {}) // se revisa abajo
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      })
      if (!vivo) return
      const video = videoRef.current
      video.srcObject = stream
      await video.play().catch(() => {})
      const pista = stream.getVideoTracks()[0]
      pistaRef.current = pista
      try {
        if (pista?.getCapabilities?.().torch) setLinterna(false)
      } catch {
        // Sin linterna
      }
      const detector = await detectorListo
      if (!vivo) return
      setEstado('listo')

      async function revisar() {
        if (!vivo) return
        if (video.readyState >= 2 && !document.hidden) {
          try {
            const lecturas = await detector.detect(video)
            const codigo = lecturas.find((l) => l.rawValue)?.rawValue?.trim()
            if (codigo && vivo) {
              const ahora = Date.now()
              const repetido = codigo === ultimo && ahora - ultimoMomento < ESPERA_MISMO_CODIGO
              ultimoMomento = ahora
              if (!repetido) {
                ultimo = codigo
                const r = onDetectarRef.current?.(codigo)
                const bien = r?.tipo !== 'error'
                avisoLectura(bien)
                if (r?.texto && vivo) setMensaje({ texto: r.texto, tipo: r.tipo || 'ok', id: ahora })
              }
            }
          } catch {
            // Un cuadro que no se pudo leer: seguimos con el siguiente
          }
        }
        reloj = setTimeout(revisar, 120)
      }
      revisar()
    }

    iniciar().catch((e) => {
      if (!vivo) return
      setError(mensajeDeError(e))
      setEstado('error')
      stream?.getTracks().forEach((t) => t.stop())
    })

    return () => {
      vivo = false
      clearTimeout(reloj)
      stream?.getTracks().forEach((t) => t.stop())
      pistaRef.current = null
    }
  }, [intento])

  // El aviso sobre la cámara se quita solo
  useEffect(() => {
    if (!mensaje) return
    const t = setTimeout(() => setMensaje(null), 2200)
    return () => clearTimeout(t)
  }, [mensaje])

  async function cambiarLinterna() {
    const pista = pistaRef.current
    if (!pista || linterna === null) return
    try {
      await pista.applyConstraints({ advanced: [{ torch: !linterna }] })
      setLinterna(!linterna)
    } catch {
      setLinterna(null)
    }
  }

  return (
    <div className="fondo escaner-fondo" onKeyDown={(e) => e.key === 'Escape' && onCerrar()}>
      <div className="escaner" role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="escaner-cab">
          <h2>{titulo}</h2>
          <button type="button" className="escaner-x" onClick={onCerrar} aria-label="Cerrar la cámara" autoFocus>
            <Icono nombre="cerrar" tam={22} />
          </button>
        </div>

        <div className="escaner-visor">
          <video ref={videoRef} playsInline muted autoPlay />
          {estado === 'listo' && (
            <div className="escaner-marco" aria-hidden="true">
              <span className="escaner-linea" />
            </div>
          )}
          {estado === 'iniciando' && <div className="escaner-estado">Abriendo la cámara…</div>}
          {estado === 'error' && (
            <div className="escaner-estado error" role="alert">
              <p>{error}</p>
              <button
                type="button"
                className="primario"
                onClick={() => {
                  prepararSonido()
                  setIntento((n) => n + 1)
                }}
              >
                Reintentar
              </button>
            </div>
          )}
          {mensaje && (
            <div key={mensaje.id} className={`escaner-mensaje ${mensaje.tipo}`} role="status">
              {mensaje.texto}
            </div>
          )}
        </div>

        <div className="escaner-pie">
          <p className="escaner-ayuda">{ayuda || 'Apunta al código de barras y mantén el celular quieto un momento.'}</p>
          {children && <div className="escaner-resumen">{children}</div>}
          <div className="escaner-botones">
            {linterna !== null && (
              <button type="button" className={linterna ? 'activo' : ''} onClick={cambiarLinterna} aria-pressed={linterna}>
                <Icono nombre="linterna" tam={18} /> {linterna ? 'Apagar luz' : 'Prender luz'}
              </button>
            )}
            <button type="button" className="primario" onClick={onCerrar}>
              Listo
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// Botón con ícono para abrir la cámara junto a un buscador o campo de código
export function BotonCamara({ onClick, className = 'boton-camara', etiqueta = 'Escanear con la cámara' }) {
  if (!camaraDisponible()) return null
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        prepararSonido()
        onClick()
      }}
      aria-label={etiqueta}
      title={etiqueta}
    >
      <Icono nombre="escanear" tam={22} />
    </button>
  )
}
