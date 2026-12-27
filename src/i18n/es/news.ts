import type { Messages } from '../messages'

const messages: Messages['news'] = {
  title: 'Novedades',
  badge: 'Nuevo',
  hint: 'Lo que ha cambiado en OpenFlyover, versión tras versión.',
  version: 'Versión {version}',
  'v19.imagery.title': 'Ultramar francés y España',
  'v19.imagery.text': 'Las fotos y el Plan IGN cubren los territorios franceses de ultramar, y España tiene su mapa topográfico.',
  'v19.confirm.title': 'Nada se pierde con un clic',
  'v19.confirm.text': 'Cancelar una exportación, cerrar un trazado o eliminar un paquete sin conexión pide confirmación.',
  'v19.clock.title': 'La hora de la salida',
  'v19.clock.text': 'La hora y las fechas de la película siguen la zona horaria de la salida, si el archivo la indica.',
  'v19.files.title': 'Más archivos se abren',
  'v19.files.text': 'Los GPX y KML antiguos conservan sus acentos, y se abre un FIT que el reloj no llegó a cerrar.',
  'v18.opening.title': 'Dos nuevos inicios',
  'v18.opening.text': 'Inicio de la película: en «Horizonte» el título surge tras las montañas, «Relieve» parte del mapa IGN.',
  'v18.ending.title': 'Terminar con el perfil',
  'v18.ending.text': 'En Cierre, «Perfil» convierte el track en el perfil de altitud, bajo el nombre y las cifras.',
  'v18.horizon.title': 'Elegir el horizonte',
  'v18.horizon.text': 'En «Vista desde la cumbre», una brújula elige la parte del horizonte que se muestra.',
  'v18.loop.title': 'Un bucle para compartir',
  'v18.loop.text': 'En Exportar, «Bucle» gira alrededor del track en 12 s, del alba al atardecer, y se repite sin cortes.',
  'v18.poster.title': 'Un póster del día',
  'v18.poster.text': 'En Póster, «Día completo» ilumina la vista del alba, a la izquierda, al atardecer, a la derecha.',
  'v18.images.title': 'Imágenes más fieles',
  'v18.images.text': 'Las fotos IGN pierden su velo gris y las montañas lejanas se funden con el color del cielo.',
  'v17.stages.title': 'Dividir un track largo en etapas',
  'v17.stages.text':
    'En Track, Herramientas del track, «Dividir en etapas» corta por día, por pausa o a mano. Cada etapa tiene su color, su actividad y su tarjeta.',
  'v17.looks.title': 'Un ambiente en un clic',
  'v17.looks.text':
    'Arriba en Luz, «Ambiente» ajusta a la vez el sol, las nubes, la nieve y los colores: Hora dorada, Mañana suave, Pleno mediodía, Invierno o Noche clara.',
  'v17.harmony.title': 'Colores que combinan',
  'v17.harmony.text':
    'En Gráficos, «Armonía de colores» combina el track, el marcador, las etiquetas y los gráficos. Ocho armonías, que se deshacen en un paso.',
  'v17.texts.title': 'Textos que entran en escena',
  'v17.texts.text':
    '«Animación de los textos» hace llegar títulos y tarjetas con fundido, deslizamiento o revelado. El estilo Cine llena el encuadre de un vídeo vertical.',
  'v17.labels.title': 'Etiquetas estables',
  'v17.labels.text': 'Las etiquetas aparecen y desaparecen con un fundido y conservan su sitio. Tienen tres tamaños según la importancia del lugar.',
  'v17.scene.title': 'Un relieve más vivo',
  'v17.scene.text': 'La nieve es blanca y muestra las pendientes, los pueblos se iluminan al anochecer y el track lleva un borde que lo separa del suelo.',
  'v16.extract.title': 'Exportar un extracto',
  'v16.extract.text':
    'Marque una zona de reproducción en la línea de tiempo con I y O, o desde el menú «⋯». La exportación ofrece entonces «Zona de reproducción» y solo genera ese tramo.',
  'v16.boundaries.title': 'Límites sobre el relieve',
  'v16.boundaries.text':
    'Países, regiones, provincias y parques se eligen en el mapa, en la pestaña Límites de la ventana del mapa. Cada límite tiene su nombre, su color y su trazo.',
  'v16.summit.title': 'La vista desde la cumbre',
  'v16.summit.text':
    'Una parada puede usar la cámara «Vista desde la cumbre»: baja sobre el punto y recorre el horizonte, con el nombre de las cumbres lejanas.',
  'v16.keys.title': 'Fotogramas clave como en un editor',
  'v16.keys.text':
    'Cada fotograma clave elige su interpolación: suavizado, lineal, salida gradual, entrada gradual o mantener. Las flechas ◀ ▶ siguen visibles.',
  'v16.ui.title': 'Una interfaz revisada de principio a fin',
  'v16.ui.text':
    'La exportación nombra lo que produce, la búsqueda encuentra más ajustes y el teléfono tiene botones más grandes y su búsqueda en el menú «⋯».',
  'v15.projects.title': 'Proyectos mejor protegidos',
  'v15.projects.text':
    'El inicio muestra sus últimos proyectos, y un proyecto abierto en otra pestaña lo indica. Guardar vuelve a escribir el archivo conocido, incluso después de cerrar.',
  'v15.ui.title': 'Gestos más naturales',
  'v15.ui.text':
    'El valor de un control deslizante se escribe con el teclado, la búsqueda encuentra cada ajuste y, en el teléfono, el botón atrás cierra lo que está abierto.',
  'v15.map.title': 'Un mapa que ya no bloquea',
  'v15.map.text': 'Los paneles se abren mientras se carga el mapa, y una tesela ya no se pide dos veces.',
  'v12.altitude.title': 'La altitud ajustada al relieve',
  'v12.altitude.text': 'Un track grabado con una altitud errónea toma la del relieve, sin escribir nada. La herramienta está en Track, Herramientas del track.',
  'v11.film.title': 'Su primera película, sola',
  'v11.film.text': 'Añada un track y una película de un minuto empieza sola. Elija Corta, Estándar o Larga y compártala al terminar la exportación.',
  'v11.ui.title': 'Una interfaz más clara',
  'v11.ui.text': 'Una palabra por concepto, una búsqueda para cada ajuste, la visita guiada a petición. Una exportación fallida ofrece Reintentar.',
  'v11.draft.title': 'Borrador rápido',
  'v11.draft.text': 'Un botón exporta toda la película en baja calidad, para revisarla deprisa. Sus ajustes no cambian.',
  'v11.files.title': 'Archivos que viajan',
  'v11.files.text': 'Abra un track desde el explorador de archivos en la aplicación de escritorio. Pase sus preajustes de un dispositivo a otro en un archivo.',
  'v11.colours.title': 'Colores de las imágenes del mapa',
  'v11.colours.text':
    'Brillo, contraste, temperatura y más para las imágenes aéreas, con deslizadores más finos. El agua es plana y las curvas de nivel ya no están.',
  'v10.film.title': 'Su salida en película 3D',
  'v10.film.text':
    'Suelte un track GPX, FIT, IGC o KML: OpenFlyover lo sobrevuela en 3D, sobre el relieve real y las fotos aéreas abiertas de su país. Seis estilos de cámara, una apertura, un cierre, paradas y panoramas de 360°.',
  'v10.timeline.title': 'Un montaje de verdad en la línea de tiempo',
  'v10.timeline.text':
    'Planos, paradas, tramos ralentizados, noches, textos, fotos y vídeos se colocan en la línea de tiempo. Cada ajuste con control deslizante puede cambiar a lo largo de la película con fotogramas clave.',
  'v10.light.title': 'La luz y el tiempo del día',
  'v10.light.text':
    'El sol está a la hora real de la salida, con las sombras del relieve. El tiempo del día trae las nubes y sus sombras, y de noche el cielo se llena de estrellas.',
  'v10.overlay.title': 'Unos gráficos a su gusto',
  'v10.overlay.text':
    'Títulos, contadores, perfil, minimapa, referencias de OpenStreetMap y tarjetas de día se arrastran y se redimensionan sobre la vista previa, con guías de alineación y los márgenes de seguridad de cada plataforma.',
  'v10.export.title': 'Exportar, sin cuenta',
  'v10.export.text':
    'Vídeo MP4 o WebM de 720p a 4K, en 16:9, 9:16, 1:1, 4:5 o 21:9, imagen fija o póster para imprimir. Sin cuenta: sus archivos se quedan en su dispositivo, en el navegador igual que en la aplicación de escritorio.',
}

export default messages
