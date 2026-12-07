// Impresión de tickets con la impresora que tenga la computadora (térmica de 58/80 mm o normal).
// Dibuja el ticket en una zona oculta y abre el cuadro de imprimir del navegador:
// al imprimir solo sale esa zona, con el ancho del rollo.
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { datosTienda } from '../data/sesion.js'

let zona = null
let raiz = null
let estilo = null

function preparar() {
  if (zona) return
  zona = document.createElement('div')
  zona.id = 'zona-impresion'
  document.body.appendChild(zona)
  raiz = createRoot(zona)
  estilo = document.createElement('style')
  document.head.appendChild(estilo)
}

// Imprime un ticket (elemento de React). El ancho sale de "Mi tienda" (58 u 80 mm).
export function imprimir(elemento, { ancho = datosTienda().ancho } = {}) {
  preparar()
  const util = ancho === 80 ? 72 : 48 // área que realmente imprime el rollo
  // Sin tamaño de hoja fijo: lo da la impresora (rollo). Solo quitamos márgenes y ajustamos el ancho.
  estilo.textContent = `@media print { @page { margin: 0; } #zona-impresion { width: ${util}mm; } }`
  flushSync(() => raiz.render(elemento))
  window.print()
}
