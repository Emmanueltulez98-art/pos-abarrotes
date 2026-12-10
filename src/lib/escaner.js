// Lector de códigos de barras con la cámara del celular o de la computadora.
// - Chrome en Android (y otros) ya traen BarcodeDetector integrado.
// - Safari en iPhone no lo trae: se carga una versión compatible (barcode-detector, MIT)
//   desde jsDelivr solo la primera vez que alguien abre la cámara.

const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'itf', 'qr_code']

const VERSIONES_CDN = [
  'https://cdn.jsdelivr.net/npm/barcode-detector@3/dist/es/ponyfill.min.js',
  'https://fastly.jsdelivr.net/npm/barcode-detector@3/dist/es/ponyfill.min.js',
  'https://cdn.jsdelivr.net/npm/barcode-detector@2/dist/es/pure.min.js',
]

export function camaraDisponible() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}

let promesaDetector = null

export function crearDetector() {
  if (!promesaDetector) {
    promesaDetector = (async () => {
      if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
        try {
          const soportados = await window.BarcodeDetector.getSupportedFormats()
          const formatos = FORMATOS.filter((f) => soportados.includes(f))
          if (formatos.includes('ean_13')) return new window.BarcodeDetector({ formats: formatos })
        } catch {
          // Si falla el integrado, usamos el de respaldo
        }
      }
      let ultimoError
      for (const url of VERSIONES_CDN) {
        try {
          const modulo = await import(/* @vite-ignore */ url)
          const Detector = modulo.BarcodeDetector || modulo.default?.BarcodeDetector
          if (Detector) return new Detector({ formats: FORMATOS })
        } catch (e) {
          ultimoError = e
        }
      }
      throw ultimoError || new Error('No se pudo cargar el lector de códigos')
    })()
    // Si falló (por ejemplo, sin internet), que se pueda intentar de nuevo
    promesaDetector.catch(() => {
      promesaDetector = null
    })
  }
  return promesaDetector
}

// El navegador solo deja sonar audio si se prepara dentro de un toque del usuario:
// llamar prepararSonido() en el clic del botón que abre la cámara.
let audio = null

export function prepararSonido() {
  try {
    if (!audio) {
      const Contexto = window.AudioContext || window.webkitAudioContext
      if (Contexto) audio = new Contexto()
    }
    audio?.resume?.()
  } catch {
    audio = null
  }
}

export function avisoLectura(bien = true) {
  try {
    navigator.vibrate?.(bien ? 60 : [90, 60, 90])
  } catch {
    // Algunos navegadores no vibran
  }
  if (!audio) return
  try {
    const t = audio.currentTime
    const osc = audio.createOscillator()
    const vol = audio.createGain()
    osc.type = 'square'
    osc.frequency.value = bien ? 1760 : 300
    vol.gain.setValueAtTime(0.0001, t)
    vol.gain.exponentialRampToValueAtTime(0.12, t + 0.01)
    vol.gain.exponentialRampToValueAtTime(0.0001, t + (bien ? 0.09 : 0.25))
    osc.connect(vol).connect(audio.destination)
    osc.start(t)
    osc.stop(t + (bien ? 0.1 : 0.26))
  } catch {
    // Sin sonido no pasa nada
  }
}
