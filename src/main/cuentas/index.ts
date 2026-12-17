/** Correo y calendario: Google (Gmail + Calendar), Microsoft (Graph) e IMAP/SMTP (+ CalDAV). */
export { createAccountManager, type AccountManager, type DependenciasCuentas, ARCHIVO_CUENTAS, SECRETO_GOOGLE } from './gestor'
export { crearHerramientasCuentas, SIN_CUENTAS } from './herramientas'
export type { ProveedorCorreo, ProveedorCalendario, CorreoResumen, CorreoCompleto, EventoCalendario, EventoNuevo, CuentaGuardada } from './tipos'
export { ErrorCuenta } from './tipos'
