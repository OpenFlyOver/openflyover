import type { Messages } from '../messages'

const messages: Messages['news'] = {
  title: 'Novedades',
  badge: 'Nuevo',
  hint: 'Lo que ha cambiado en OpenFlyover, versión tras versión.',
  version: 'Versión {version}',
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
