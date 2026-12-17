/** Navegador de Zenpas: ventana de navegador controlada por el asistente. */
export { crearNavegador, MENSAJE_CAMPO_SENSIBLE, PARTICION } from './navegador'
export { crearHerramientasNavegador } from './herramientas'
export {
  describirObjetivo,
  esCampoSensible,
  esquemaDe,
  esUrlNavegable,
  formatearLectura,
  interpretarObjetivo,
  limpiarUserAgent,
  nombreDescargaSeguro,
  normalizarDestino,
  normalizarTecla,
  recortar,
  urlDeBusqueda,
  type DestinoNormalizado,
  type InfoCampo,
  type TeclaNormalizada
} from './helpers'
export {
  ATRIBUTO_ID,
  MUNDO_AISLADO,
  scriptClicDirecto,
  scriptDesplazar,
  scriptFijarValor,
  scriptFocoSensible,
  scriptLeer,
  scriptPrepararClic,
  scriptPrepararEscritura,
  scriptValor
} from './scripts'
export {
  ErrorNavegador,
  type Buscador,
  type Descarga,
  type Direccion,
  type ElementoInteractivo,
  type Navegador,
  type Objetivo,
  type ObjetivoNormalizado,
  type OpcionesNavegador,
  type ResultadoLectura
} from './tipos'
