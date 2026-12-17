// Plugin de ejemplo de tipo «script»: se ejecuta aislado (sin require ni acceso a archivos).
// Debe exportar con module.exports una función por herramienta. Recibe los argumentos ya validados
// y un objeto api con { fetch, console }. Puede devolver texto, un objeto (se envía como JSON) o una promesa.

const CHISTES = {
  informatica: [
    '¿Por qué los programadores confunden Halloween con Navidad? Porque OCT 31 es igual a DEC 25.',
    '—¿Cuál es tu contraseña? —«Incorrecta». Así, cuando la olvido, el ordenador me la recuerda.',
    'Hay 10 tipos de personas: las que entienden binario y las que no.',
    '¿Qué le dice un bit a otro? Nos vemos en el bus.',
    'Mi ordenador me ganó al ajedrez, pero no tuvo nada que hacer contra mí en kickboxing.',
    '—Papá, ¿qué es la nube? —Un ordenador de otra persona, hijo.',
    'Un SQL entra en un bar, se acerca a dos mesas y pregunta: «¿Puedo unirme (JOIN) a vosotras?»'
  ],
  animales: [
    '¿Qué le dice un pez a otro? Nada, nada.',
    '¿Cómo se dice pañuelo en japonés? Saka-moko.',
    '—Mamá, mamá, en el colegio me llaman despistado. —Niño, tú vives en la casa de enfrente.',
    '¿Qué hace una abeja en el gimnasio? ¡Zum-ba!',
    '¿Por qué el libro de matemáticas estaba triste? Porque tenía demasiados problemas.',
    '¿Qué le dijo un gusano a otro gusano? Me voy a dar una vuelta a la manzana.',
    '¿Cuál es el animal más antiguo? La cebra, porque está en blanco y negro.'
  ],
  cortos: [
    '—¿Qué tal el viaje? —Pues un poco largo, de ida.',
    '¿Qué le dice el 0 al 8? Bonito cinturón.',
    '¿Por qué las focas miran siempre hacia arriba? ¡Porque ahí están los focos!',
    '¿Cuál es el café más peligroso del mundo? El ex-preso.',
    '—Doctor, doctor, tengo complejo de feo. —¿Complejo? ¡Qué va, es sencillo!',
    '¿Qué hace un perro con un taladro? Taladrando.',
    'Me compré un bumerán nuevo. Ahora no sé cómo tirar el viejo.'
  ]
}

module.exports.contar = function contar(args) {
  const categoria = args && CHISTES[args.categoria] ? args.categoria : null
  const lista = categoria ? CHISTES[categoria] : [].concat(CHISTES.informatica, CHISTES.animales, CHISTES.cortos)
  return lista[Math.floor(Math.random() * lista.length)]
}
