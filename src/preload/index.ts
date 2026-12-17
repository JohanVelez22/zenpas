import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type ZenpasApi } from '@shared/types'

const on = <T>(channel: string, cb: (v: T) => void): (() => void) => {
  const handler = (_e: unknown, v: T): void => cb(v)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}
const invoke = ipcRenderer.invoke.bind(ipcRenderer)

const api: ZenpasApi = {
  settings: {
    get: () => invoke(IPC.settingsGet),
    update: (patch) => invoke(IPC.settingsUpdate, patch),
    setApiKey: (id, key) => invoke(IPC.settingsSetApiKey, id, key),
    clearApiKey: (id) => invoke(IPC.settingsClearApiKey, id),
    setSecret: (n, v) => invoke(IPC.settingsSetSecret, n, v),
    hasSecret: (n) => invoke(IPC.settingsHasSecret, n)
  },
  brain: {
    send: (c, t) => invoke(IPC.brainSend, c, t),
    stop: (c) => invoke(IPC.brainStop, c),
    listModels: (p) => invoke(IPC.brainListModels, p),
    pullModel: (p, m) => invoke(IPC.brainPullModel, p, m),
    precalentar: () => invoke(IPC.brainPrecalentar),
    testProvider: (p) => invoke(IPC.brainTest, p),
    onEvent: (cb) => on(IPC.brainEvent, cb)
  },
  local: {
    catalog: () => invoke(IPC.localCatalog),
    installed: () => invoke(IPC.localInstalled),
    download: (id) => invoke(IPC.localDownload, id),
    cancelDownload: (id) => invoke(IPC.localCancel, id),
    remove: (id) => invoke(IPC.localRemove, id),
    onProgress: (cb) => on(IPC.localProgress, cb)
  },
  conversations: {
    list: () => invoke(IPC.convList),
    get: (id) => invoke(IPC.convGet, id),
    remove: (id) => invoke(IPC.convRemove, id)
  },
  memory: {
    list: () => invoke(IPC.memList),
    add: (t, tags) => invoke(IPC.memAdd, t, tags),
    remove: (id) => invoke(IPC.memRemove, id),
    clear: () => invoke(IPC.memClear)
  },
  tools: {
    list: () => invoke(IPC.toolsList),
    setEnabled: (n, e) => invoke(IPC.toolsSetEnabled, n, e),
    onConfirm: (cb) => on(IPC.toolsConfirm, cb),
    onConfirmClosed: (cb) => on(IPC.toolsConfirmClosed, cb),
    respond: (id, ok, remember) => invoke(IPC.toolsRespond, id, ok, remember)
  },
  plugins: {
    list: () => invoke(IPC.pluginsList),
    setEnabled: (id, e) => invoke(IPC.pluginsSetEnabled, id, e),
    openFolder: () => invoke(IPC.pluginsOpenFolder),
    reload: () => invoke(IPC.pluginsReload),
    catalog: () => invoke(IPC.pluginsCatalog),
    install: (id) => invoke(IPC.pluginsInstall, id),
    uninstall: (id) => invoke(IPC.pluginsUninstall, id),
    installFromFolder: () => invoke(IPC.pluginsInstallFolder)
  },
  mcp: {
    status: () => invoke(IPC.mcpStatus),
    reconnect: (id) => invoke(IPC.mcpReconnect, id)
  },
  voice: {
    transcribeCloud: (a, m) => invoke(IPC.voiceTranscribe, a, m),
    synthesizeCloud: (t) => invoke(IPC.voiceSynthesize, t),
    elevenVoices: () => invoke(IPC.voiceElevenVoices),
    elevenSearch: (op) => invoke(IPC.voiceElevenSearch, op),
    elevenAdd: (p, id, n) => invoke(IPC.voiceElevenAdd, p, id, n),
    voicePreview: (u) => invoke(IPC.voicePreview, u),
    onPushToTalk: (cb) => on(IPC.voicePushToTalk, cb)
  },
  contacts: {
    list: () => invoke(IPC.contactsList),
    save: (c) => invoke(IPC.contactsSave, c),
    remove: (id) => invoke(IPC.contactsRemove, id)
  },
  vision: {
    onCameraRequest: (cb) => on(IPC.cameraRequest, cb),
    respondCamera: (id, png, error) => invoke(IPC.cameraRespond, id, png, error)
  },
  browser: {
    status: () => invoke(IPC.browserStatus),
    show: () => invoke(IPC.browserShow),
    close: () => invoke(IPC.browserClose)
  },
  logs: {
    list: (f) => invoke(IPC.logsList, f),
    clear: () => invoke(IPC.logsClear),
    report: (f) => invoke(IPC.logsReport, f),
    openFolder: () => invoke(IPC.logsOpenFolder),
    add: (l, s, m, d) => ipcRenderer.send(IPC.logsAdd, l, s, m, d),
    onEntry: (cb) => on(IPC.logsEntry, cb)
  },
  accounts: {
    list: () => invoke(IPC.accountsList),
    connectOAuth: (p) => invoke(IPC.accountsOAuth, p),
    connectImap: (i) => invoke(IPC.accountsImap, i),
    remove: (id) => invoke(IPC.accountsRemove, id)
  },
  remote: {
    status: () => invoke(IPC.remoteStatus),
    pair: () => invoke(IPC.remotePair),
    revoke: (id) => invoke(IPC.remoteRevoke, id),
    onStatus: (cb) => on(IPC.remoteEvent, cb)
  },
  routines: {
    list: () => invoke(IPC.routinesList),
    save: (r) => invoke(IPC.routinesSave, r),
    remove: (id) => invoke(IPC.routinesRemove, id),
    run: (id) => invoke(IPC.routinesRun, id)
  },
  updates: {
    status: () => invoke(IPC.updStatus),
    check: () => invoke(IPC.updCheck),
    install: () => invoke(IPC.updInstall),
    onStatus: (cb) => on(IPC.updEvent, cb)
  },
  system: {
    info: () => invoke(IPC.sysInfo),
    openExternal: (u) => invoke(IPC.sysOpenExternal, u),
    onOrbState: (cb) => on(IPC.orbState, cb),
    setOrbState: (s) => ipcRenderer.send(IPC.orbSet, s),
    atenuarMedios: (a) => ipcRenderer.send(IPC.sysAtenuar, a)
  },
  widget: {
    activar: () => ipcRenderer.send(IPC.widgetActivar),
    mostrarPrincipal: () => ipcRenderer.send(IPC.widgetMostrar),
    publicarEstado: (s) => ipcRenderer.send(IPC.widgetEstado, s),
    arrastre: (f) => ipcRenderer.send(IPC.widgetArrastre, f)
  },
  window: {
    minimize: () => ipcRenderer.send(IPC.winMinimize),
    toggleMaximize: () => ipcRenderer.send(IPC.winToggleMax),
    hide: () => ipcRenderer.send(IPC.winHide),
    setCompact: (c) => ipcRenderer.send(IPC.winCompact, c),
    capturar: () => ipcRenderer.invoke(IPC.winCapturar)
  }
}

contextBridge.exposeInMainWorld('zenpas', api)
