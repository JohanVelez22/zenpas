import { useZenpas } from '../estado/ZenpasContexto'
import type { PestanaAjustes } from '../estado/tipos'
import {
  IconoAcerca,
  IconoCerebro,
  IconoChip,
  IconoEnchufe,
  IconoEnlace,
  IconoEscudo,
  IconoGeneral,
  IconoHerramientas,
  IconoMemoria,
  IconoMicro,
  IconoOjo,
  IconoPaleta,
  IconoRed
} from '../componentes/Iconos'
import { Fila, Interruptor, Seccion } from '../componentes/Controles'
import { useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/types'
import { AjustesGeneral } from './ajustes/General'
import { AjustesCerebro } from './ajustes/Cerebro'
import { AjustesMotorLocal } from './ajustes/MotorLocal'
import { AjustesVoz } from './ajustes/Voz'
import { AjustesVision } from './ajustes/Vision'
import { AjustesApariencia, AjustesSeguridad } from './ajustes/SeguridadApariencia'
import { AjustesHerramientas, AjustesMcp, AjustesMemoria, AjustesPlugins } from './ajustes/Extensiones'
import { AjustesCelular } from './ajustes/Celular'
import { IconoCelular } from '../componentes/Iconos'
import { AjustesCuentas } from './ajustes/Cuentas'
import { IconoCorreo } from '../componentes/Iconos'
import { Orbe } from '../orbe/Orbe'

type Icono = (p: { tam?: number }) => React.JSX.Element
const PESTANAS: { id: PestanaAjustes; texto: string; Icono: Icono; grupo: number }[] = [
  { id: 'general', texto: 'General', Icono: IconoGeneral, grupo: 0 },
  { id: 'cerebro', texto: 'Cerebro (IA)', Icono: IconoCerebro, grupo: 0 },
  { id: 'local', texto: 'Motor local', Icono: IconoChip, grupo: 0 },
  { id: 'voz', texto: 'Voz', Icono: IconoMicro, grupo: 0 },
  { id: 'vision', texto: 'Visión', Icono: IconoOjo, grupo: 0 },
  { id: 'celular', texto: 'Celular', Icono: IconoCelular, grupo: 0 },
  { id: 'cuentas', texto: 'Correo y calendario', Icono: IconoCorreo, grupo: 0 },
  { id: 'seguridad', texto: 'Seguridad', Icono: IconoEscudo, grupo: 1 },
  { id: 'apariencia', texto: 'Apariencia', Icono: IconoPaleta, grupo: 1 },
  { id: 'memoria', texto: 'Memoria', Icono: IconoMemoria, grupo: 2 },
  { id: 'herramientas', texto: 'Herramientas', Icono: IconoHerramientas, grupo: 2 },
  { id: 'plugins', texto: 'Plugins', Icono: IconoEnchufe, grupo: 2 },
  { id: 'mcp', texto: 'Servidores MCP', Icono: IconoRed, grupo: 2 },
  { id: 'acerca', texto: 'Acerca de', Icono: IconoAcerca, grupo: 3 }
]

function AcercaDe(): React.JSX.Element {
  const { info, settings, actualizar } = useZenpas()
  const enlace = (url: string, texto: string): React.JSX.Element => (
    <button type="button" className="boton secundario" onClick={() => void window.zenpas.system.openExternal(url)}>
      <IconoEnlace tam={15} /> {texto}
    </button>
  )
  return (
    <Seccion titulo="Acerca de Zenpas">
      <div className="acerca">
        <div className="acerca-orbe">
          <Orbe estado="reposo" acento={settings.theme.accent} estilo={settings.theme.orbStyle} radio={0.26} simple />
        </div>
        <div>
          <h2 className="acerca-nombre">Zenpas</h2>
          <p className="tenue mono">Versión {info?.appVersion ?? '—'}</p>
          <p>Asistente de voz con IA para Windows. Funciona con modelos locales o en la nube, y tú decides qué puede hacer en tu equipo.</p>
          {info && (
            <dl className="datos-sistema mono">
              <div>
                <dt>Procesador</dt>
                <dd>{info.cpu}</dd>
              </div>
              <div>
                <dt>Núcleos</dt>
                <dd>{info.cores}</dd>
              </div>
              <div>
                <dt>Memoria</dt>
                <dd>{info.totalRamGB.toFixed(1)} GB</dd>
              </div>
              {info.gpu && (
                <div>
                  <dt>Gráfica</dt>
                  <dd>{info.gpu}</dd>
                </div>
              )}
              <div>
                <dt>Sistema</dt>
                <dd>{info.platform}</dd>
              </div>
            </dl>
          )}
          <div className="fila-botones">
            {enlace('https://github.com/JohanVelez22/proyecto-zenpas', 'Código fuente')}
            <button type="button" className="boton fantasma" onClick={() => void actualizar({ onboardingDone: false })}>
              Repetir la bienvenida
            </button>
          </div>
        </div>
      </div>
      <Actualizaciones />
    </Seccion>
  )
}

function textoEstado(s: UpdateStatus): string {
  switch (s.state) {
    case 'inactivo':
      return 'Aún no se ha comprobado.'
    case 'buscando':
      return 'Buscando actualizaciones…'
    case 'sin-novedades':
      return `Tienes la última versión (${s.version}).`
    case 'disponible':
      return `Hay una versión nueva (${s.version}). Se está descargando.`
    case 'descargando':
      return `Descargando actualización… ${s.percent} %`
    case 'lista':
      return `La versión ${s.version} está lista. Se instalará al reiniciar Zenpas.`
    case 'error':
      return s.message
  }
}

function Actualizaciones(): React.JSX.Element {
  const { settings, actualizar } = useZenpas()
  const [estado, setEstado] = useState<UpdateStatus>({ state: 'inactivo' })
  useEffect(() => {
    void window.zenpas.updates.status().then(setEstado)
    return window.zenpas.updates.onStatus(setEstado)
  }, [])
  const ocupado = estado.state === 'buscando' || estado.state === 'descargando'
  return (
    <div className="actualizaciones">
      <Fila titulo="Actualizaciones" descripcion={textoEstado(estado)}>
        {estado.state === 'lista' ? (
          <button type="button" className="boton primario" onClick={() => void window.zenpas.updates.install()}>
            Reiniciar y actualizar
          </button>
        ) : (
          <button type="button" className="boton secundario" disabled={ocupado} onClick={() => void window.zenpas.updates.check().then(setEstado)}>
            Buscar ahora
          </button>
        )}
      </Fila>
      <Fila titulo="Actualizar automáticamente" descripcion="Descarga las mejoras en segundo plano y las instala al cerrar Zenpas.">
        <Interruptor activo={settings.autoUpdate} onCambiar={(v: boolean) => void actualizar({ autoUpdate: v })} etiqueta="Actualizar automáticamente" />
      </Fila>
    </div>
  )
}

export function Ajustes(): React.JSX.Element {
  const { pestana, irA } = useZenpas()
  const contenido: Record<PestanaAjustes, React.JSX.Element> = {
    general: <AjustesGeneral />,
    cerebro: <AjustesCerebro />,
    local: <AjustesMotorLocal />,
    voz: <AjustesVoz />,
    vision: <AjustesVision />,
    celular: <AjustesCelular />,
    cuentas: <AjustesCuentas />,
    seguridad: <AjustesSeguridad />,
    apariencia: <AjustesApariencia />,
    memoria: <AjustesMemoria />,
    herramientas: <AjustesHerramientas />,
    plugins: <AjustesPlugins />,
    mcp: <AjustesMcp />,
    acerca: <AcercaDe />
  }
  return (
    <div className="pagina ajustes">
      <nav className="pestanas" aria-label="Secciones de ajustes">
        <h1 className="pagina-titulo">Ajustes</h1>
        {PESTANAS.map((p, i) => (
          <div key={p.id}>
            {i > 0 && PESTANAS[i - 1].grupo !== p.grupo && <hr className="pestanas-sep" />}
            <button type="button" className={`pestana ${pestana === p.id ? 'activa' : ''}`} aria-current={pestana === p.id ? 'page' : undefined} onClick={() => irA('ajustes', p.id)}>
              <p.Icono tam={17} />
              {p.texto}
            </button>
          </div>
        ))}
      </nav>
      <div className="pagina-contenido" key={pestana}>
        {contenido[pestana]}
      </div>
    </div>
  )
}

/** Vistas de la barra lateral que reutilizan páginas de ajustes. */
export function VistaMemoria(): React.JSX.Element {
  return (
    <div className="pagina pagina-simple">
      <div className="pagina-contenido">
        <AjustesMemoria />
      </div>
    </div>
  )
}

export function VistaHerramientas(): React.JSX.Element {
  return (
    <div className="pagina pagina-simple">
      <div className="pagina-contenido">
        <AjustesHerramientas />
        <AjustesPlugins />
        <AjustesMcp />
      </div>
    </div>
  )
}
