const FRASES = {
  motivacion: [
    ['La vida no es la que uno vivió, sino la que uno recuerda y cómo la recuerda para contarla.', 'Gabriel García Márquez'],
    ['Caminante, no hay camino, se hace camino al andar.', 'Antonio Machado'],
    ['El éxito es la suma de pequeños esfuerzos repetidos día tras día.', 'Robert Collier'],
    ['No cuentes los días, haz que los días cuenten.', 'Muhammad Ali'],
    ['Siempre parece imposible hasta que se hace.', 'Nelson Mandela'],
    ['La disciplina es el puente entre las metas y los logros.', 'Jim Rohn']
  ],
  trabajo: [
    ['Elige un trabajo que te guste y no tendrás que trabajar ni un día de tu vida.', 'Atribuida a Confucio'],
    ['Primero resuelve el problema. Después escribe el código.', 'John Johnson'],
    ['La simplicidad es la máxima sofisticación.', 'Leonardo da Vinci'],
    ['Hecho es mejor que perfecto.', 'Sheryl Sandberg'],
    ['La calidad no es un acto, es un hábito.', 'Aristóteles']
  ],
  vida: [
    ['Lo esencial es invisible a los ojos.', 'Antoine de Saint-Exupéry'],
    ['No hay que ir para atrás ni para darse impulso.', 'Lao Tse'],
    ['Somos lo que hacemos día a día.', 'Aristóteles'],
    ['El que lee mucho y anda mucho, ve mucho y sabe mucho.', 'Miguel de Cervantes'],
    ['La gratitud convierte lo que tenemos en suficiente.', 'Anónimo']
  ],
  humor: [
    ['El trabajo en equipo es esencial: te permite echarle la culpa a otro.', 'Anónimo'],
    ['Hoy puede ser un gran día, plantéatelo así.', 'Joan Manuel Serrat'],
    ['El optimista cree que vivimos en el mejor de los mundos posibles; el pesimista teme que sea verdad.', 'James Branch Cabell'],
    ['Si no puedes convencerlos, confúndelos.', 'Harry S. Truman']
  ]
}

module.exports.frase = function frase(args) {
  const tema = args && FRASES[args.tema] ? args.tema : null
  const lista = tema ? FRASES[tema] : [].concat(FRASES.motivacion, FRASES.trabajo, FRASES.vida, FRASES.humor)
  const [texto, autor] = lista[Math.floor(Math.random() * lista.length)]
  return '«' + texto + '» (' + autor + ')'
}
