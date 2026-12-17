import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { instalarMock } from './mock/zenpasMock'
import { instalarRegistroInterfaz } from './estado/registro'
import './estilos/base.css'
import './estilos/app.css'
import './estilos/paginas.css'
import './estilos/fase2.css'
import './estilos/autodestruccion.css'
import './estilos/ironman.css'

// Fuera de Electron (navegador normal) instalamos una API falsa para poder ver la interfaz.
if (!window.zenpas) instalarMock()

// Los errores no controlados de la interfaz van al registro de eventos (vista «Registro»).
instalarRegistroInterfaz()

// ?widget=1 → orbe flotante: ventana transparente con solo el orbe (sin voz ni estado global).
const esWidget = new URLSearchParams(location.search).get('widget') === '1'
if (esWidget) document.documentElement.classList.add('modo-widget')

// Importación diferida para que el mock exista antes de evaluar el estado global.
void (esWidget ? import('./vistas/Widget').then((m) => m.Widget) : import('./App').then((m) => m.default)).then((Raiz) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Raiz />
    </StrictMode>
  )
})
