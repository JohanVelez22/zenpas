# Plugins de Zenpas

Un plugin añade herramientas nuevas que el asistente puede usar cuando hablas con él. Cada plugin es una
carpeta dentro de la carpeta de plugins de Zenpas (`%APPDATA%\Zenpas\plugins`; desde la app: Ajustes ›
Plugins › Abrir carpeta). Después de añadir o editar un plugin, pulsa **Recargar**.

```
plugins/
  mi-plugin/
    zenpas-plugin.json   ← manifiesto (obligatorio)
    script.ps1           ← solo si usas herramientas de tipo powershell
    modulo.js            ← solo si usas herramientas de tipo script
```

## El manifiesto `zenpas-plugin.json`

```json
{
  "id": "mi-plugin",
  "nombre": "Mi plugin",
  "version": "1.0.0",
  "descripcion": "Qué hace el plugin, en una frase.",
  "autor": "Tu nombre",
  "herramientas": [
    {
      "name": "saludar",
      "description": "Descripción pensada para la IA: cuándo usarla y qué devuelve.",
      "parameters": {
        "type": "object",
        "properties": {
          "nombre": { "type": "string", "description": "A quién saludar" }
        },
        "required": ["nombre"]
      },
      "risk": "seguro",
      "tipo": "http",
      "url": "https://ejemplo.com/api/saludo?nombre={{nombre}}"
    }
  ]
}
```

Reglas:

- `id`: minúsculas, números y guiones, máximo 24 caracteres. Debe ser único.
- `name` de cada herramienta: minúsculas, números y `_`, máximo 36. La IA la verá como
  `<id>__<name>` (por ejemplo `cripto__precio`).
- `parameters`: JSON Schema de tipo `object`. Se admiten `type`, `enum`, `default`, `minimum`, `maximum`,
  `minLength`, `maxLength`, `items` y `required`. Zenpas valida los argumentos antes de ejecutar nada.
- `risk`: `seguro`, `moderado` o `peligroso`. Zenpas pide confirmación según el ajuste «Confirmar desde»
  y **siempre** en las peligrosas. Sé honesto: si la herramienta cambia algo en el equipo, no es «segura».
- `timeoutMs` (opcional): tiempo máximo entre 1000 y 120000 ms (por defecto 15 s; 60 s en PowerShell).

## Tipos de herramienta

### `http`: llamar a una API web

| Campo       | Descripción |
|-------------|-------------|
| `url`       | URL con marcadores `{{parametro}}`. Los valores se codifican para URL automáticamente. |
| `metodo`    | `GET` (por defecto), `POST`, `PUT`, `PATCH` o `DELETE`. |
| `headers`   | Cabeceras; admiten `{{parametro}}` (se eliminan los saltos de línea). |
| `body`      | Texto u objeto JSON. En un objeto, `"{{x}}"` conserva el tipo del valor (número, booleano...). |
| `respuesta` | `{ "ruta": "a.b.0.c", "max": 3000 }`: extrae una parte del JSON y recorta el texto. |

Para claves de API usa `{{secreto:NOMBRE}}`: Zenpas lo sustituye por el secreto guardado (cifrado) con el
nombre `plugin.<id>.NOMBRE`. Un plugin solo puede leer sus propios secretos.

### `powershell`: ejecutar un script de Windows

```json
{ "name": "espacio", "description": "...", "tipo": "powershell", "script": "espacio.ps1", "risk": "moderado",
  "parameters": { "type": "object", "properties": { "Unidad": { "type": "string" } } } }
```

El script debe estar dentro de la carpeta del plugin y declarar sus parámetros con `param(...)`. Zenpas lo
llama así: `& 'ruta\espacio.ps1' -Unidad 'C'`, con cada valor escapado como literal de PowerShell, de modo
que el texto que llega del modelo nunca se interpreta como código. Lo que el script escriba en la salida
se devuelve a la IA. El riesgo mínimo de estas herramientas es `moderado`.

### `script`: JavaScript aislado

```json
{ "name": "contar", "description": "...", "tipo": "script", "modulo": "chistes.js", "funcion": "contar", "risk": "seguro" }
```

```js
module.exports.contar = async function (args, api) {
  const r = await api.fetch('https://api.ejemplo.com/datos?q=' + encodeURIComponent(args.q))
  const datos = await r.json()
  return datos.resultado // texto u objeto
}
```

Cómo se aísla:

1. Se ejecuta en un hilo aparte con 64 MB de memoria como máximo, sin variables de entorno y con tiempo
   límite. Si se pasa del tiempo, el hilo se destruye aunque esté en un bucle infinito.
2. Dentro del hilo corre en un contexto propio, sin `require`, `process`, `Buffer` ni acceso a archivos, y
   con `eval` y `new Function` desactivados. Solo dispone de `fetch` (http/https, respuestas de hasta 1 MB)
   y de `console`.
3. Los argumentos y el resultado viajan como JSON.

Este aislamiento evita accidentes y abusos de recursos, pero **no es una frontera de seguridad absoluta**
(el módulo `vm` de Node no lo es). Instala plugins solo de fuentes en las que confíes, igual que harías con
una extensión del navegador.

## Ejemplos incluidos

- `cripto`: precio de criptomonedas con CoinGecko (http).
- `wikipedia-es`: resumen y búsqueda en la Wikipedia en español (http).
- `chistes`: chistes en español sin conexión (script).

Si borras un ejemplo, no vuelve a copiarse. Para desactivar un plugin sin borrarlo, usa el interruptor en
Ajustes › Plugins. Ese estado se guarda en `plugins-estado.json`.

## Problemas frecuentes

- **El plugin aparece con error**: el mensaje dice qué campo del manifiesto falla. Revisa que el JSON sea
  válido (sin comas finales).
- **La herramienta no aparece**: comprueba que el plugin está activado y que la herramienta no está
  desactivada en Ajustes › Herramientas.
- **Auditoría**: cada ejecución se anota en `auditoria.log` (sin secretos), dentro de la carpeta de datos.
