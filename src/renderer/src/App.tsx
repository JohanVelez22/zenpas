import { ProveedorZenpas, useZenpas } from './estado/ZenpasContexto'
import { BarraLateral, BarraTitulo } from './componentes/Marco'
import { Avisos } from './componentes/Avisos'
import { Confirmacion } from './componentes/Confirmacion'
import { Autodestruccion } from './componentes/Autodestruccion'
import { ModoIronMan } from './componentes/ModoIronMan'
import { Inicio } from './vistas/Inicio'
import { Ajustes, VistaHerramientas, VistaMemoria } from './vistas/Ajustes'
import { Conversaciones } from './vistas/Conversaciones'
import { Contactos } from './vistas/Contactos'
import { Rutinas } from './vistas/Rutinas'
import { Registro } from './vistas/Registro'
import { Onboarding } from './vistas/Onboarding'
import { Compacto } from './vistas/Compacto'
import { OrbeGlobal } from './orbe/OrbeGlobal'

function Contenido(): React.JSX.Element {
  const { vista, listo, settings, compacto } = useZenpas()
  if (!listo) return <div className="cargando" aria-busy="true" />
  // primera vez: solo la bienvenida (no se dibuja la vista principal detrás)
  if (!settings.onboardingDone)
    return (
      <>
        <Onboarding />
        <Confirmacion />
        <Avisos />
        <Autodestruccion />
        <ModoIronMan />
      </>
    )
  if (compacto)
    return (
      <>
        <Compacto />
        <Confirmacion />
        <Avisos />
        <Autodestruccion />
        <ModoIronMan />
      </>
    )
  return (
    <div className="app">
      <div className="fondo" aria-hidden="true" />
      <BarraTitulo />
      <div className="cuerpo">
        <BarraLateral />
        <main className="principal">
          {vista === 'inicio' && <Inicio />}
          {vista === 'conversaciones' && <Conversaciones />}
          {vista === 'contactos' && <Contactos />}
          {vista === 'rutinas' && <Rutinas />}
          {vista === 'memoria' && <VistaMemoria />}
          {vista === 'herramientas' && <VistaHerramientas />}
          {vista === 'registro' && <Registro />}
          {vista === 'ajustes' && <Ajustes />}
        </main>
      </div>
      <Confirmacion />
      <Avisos />
        <Autodestruccion />
        <ModoIronMan />
    </div>
  )
}

export default function App(): React.JSX.Element {
  return (
    <ProveedorZenpas>
      <OrbeGlobal>
        <Contenido />
      </OrbeGlobal>
    </ProveedorZenpas>
  )
}
