/**
 * Plantillas de servidores MCP listas para añadir con un clic en Ajustes › Servidores MCP.
 * Solo servidores oficiales o mantenidos por el propio servicio. Los comandos «npx» necesitan Node.js.
 * Los valores vacíos de `env` y las cabeceras con «…» son datos que tiene que poner el usuario.
 */
import type { McpServerConfig } from './types'

export interface PlantillaMcp {
  id: string
  nombre: string
  descripcion: string
  /** frases de ejemplo para pedírselo a Zenpas */
  ejemplos: string[]
  config: Omit<McpServerConfig, 'id' | 'enabled'>
  /** qué tiene que completar el usuario antes de guardar */
  nota?: string
  /** dónde conseguir la clave o el token */
  enlace?: { texto: string; url: string }
  /** necesita Node.js (npx) en el equipo */
  necesitaNode?: boolean
}

export const MARCA_PENDIENTE = '…'

export const PLANTILLAS_MCP: readonly PlantillaMcp[] = [
  {
    id: 'archivos',
    nombre: 'Archivos',
    descripcion: 'Lee, busca y organiza archivos dentro de las carpetas que elijas (Documentos y Escritorio por defecto).',
    ejemplos: ['resume el README de mi proyecto', 'busca en Documentos los archivos que hablen de facturas'],
    config: {
      name: 'Archivos',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '%USERPROFILE%\\Documents', '%USERPROFILE%\\Desktop']
    },
    nota: 'Solo puede tocar las carpetas de la lista. Añade más, una por línea (por ejemplo C:\\Proyectos).',
    necesitaNode: true
  },
  {
    id: 'navegador',
    nombre: 'Navegador',
    descripcion: 'Controla Microsoft Edge: abre páginas, lee su contenido, hace clic y rellena formularios por ti.',
    ejemplos: ['entra a la página del banco y dime qué dice el aviso', 'rellena este formulario con mis datos'],
    config: { name: 'Navegador', command: 'npx', args: ['-y', '@playwright/mcp@latest', '--browser', 'msedge'] },
    necesitaNode: true
  },
  {
    id: 'github',
    nombre: 'GitHub',
    descripcion: 'Tus repositorios, issues y pull requests con el servidor oficial de GitHub.',
    ejemplos: ['¿qué issues tengo abiertos en proyecto-zenpas?', 'resume el último pull request'],
    config: { name: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: `Bearer ${MARCA_PENDIENTE}` } },
    nota: 'Crea un token personal en GitHub y pégalo en la cabecera, en lugar de «…».',
    enlace: { texto: 'Crear token de GitHub', url: 'https://github.com/settings/personal-access-tokens/new' }
  },
  {
    id: 'notion',
    nombre: 'Notion',
    descripcion: 'Busca, lee y crea páginas en tu espacio de Notion.',
    ejemplos: ['busca en Notion mis apuntes de la reunión', 'crea una página con estas ideas'],
    config: { name: 'Notion', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'], env: { NOTION_TOKEN: '' } },
    nota: 'Crea una integración interna en Notion, copia su token en NOTION_TOKEN y comparte con ella las páginas que quieras.',
    enlace: { texto: 'Integraciones de Notion', url: 'https://www.notion.so/profile/integrations' },
    necesitaNode: true
  },
  {
    id: 'brave',
    nombre: 'Búsqueda Brave',
    descripcion: 'Busca en internet con resultados frescos (web, noticias e imágenes) usando la API de Brave Search.',
    ejemplos: ['busca opiniones del portátil que quiero comprar', '¿qué se sabe hoy de…?'],
    config: { name: 'Búsqueda Brave', command: 'npx', args: ['-y', '@brave/brave-search-mcp-server'], env: { BRAVE_API_KEY: '' } },
    nota: 'Pide una clave gratuita de Brave Search API y ponla en BRAVE_API_KEY.',
    enlace: { texto: 'Clave de Brave Search', url: 'https://brave.com/search/api/' },
    necesitaNode: true
  },
  {
    id: 'documentacion',
    nombre: 'Documentación de código',
    descripcion: 'Documentación actualizada de librerías y frameworks (React, Electron, Laravel…) con Context7.',
    ejemplos: ['¿cómo se usa useEffect en la última versión de React?', 'ejemplo de ipcMain en Electron'],
    config: { name: 'Documentación', url: 'https://mcp.context7.com/mcp' }
  }
]

/** Datos que la plantilla deja por completar (variables vacías o cabeceras con «…»). */
export function pendientesMcp(c: Pick<McpServerConfig, 'env' | 'headers'>): string[] {
  const faltan: string[] = []
  for (const [k, v] of Object.entries(c.env ?? {})) if (!v.trim()) faltan.push(k)
  for (const [k, v] of Object.entries(c.headers ?? {})) if (!v.trim() || v.includes(MARCA_PENDIENTE)) faltan.push(k)
  return faltan
}
