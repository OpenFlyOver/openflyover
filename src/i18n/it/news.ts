import type { Messages } from '../messages'

const messages: Messages['news'] = {
  title: 'Novità',
  badge: 'Nuovo',
  hint: 'Cosa è cambiato in OpenFlyover, versione dopo versione.',
  version: 'Versione {version}',
  'v19.imagery.title': 'Oltremare francese e Spagna',
  'v19.imagery.text': 'Le foto e il Plan IGN coprono i territori francesi d’oltremare, e la Spagna ha la sua carta topografica.',
  'v19.confirm.title': 'Niente si perde con un clic',
  'v19.confirm.text': 'Annullare un’esportazione, chiudere un tracciato o eliminare un pacchetto offline chiede conferma.',
  'v19.clock.title': 'L’ora dell’uscita',
  'v19.clock.text': 'L’ora e le date del film seguono il fuso orario dell’uscita, quando il file lo indica.',
  'v19.files.title': 'Più file si aprono',
  'v19.files.text': 'I vecchi GPX e KML conservano gli accenti, e si apre un FIT che l’orologio non ha chiuso.',
  'v18.opening.title': 'Due nuovi inizi del film',
  'v18.opening.text': 'Con «Orizzonte» il titolo sorge dietro le montagne, «Rilievo» parte dalla mappa IGN.',
  'v18.ending.title': 'Finire sul profilo',
  'v18.ending.text': 'In Chiusura, «Profilo» trasforma la traccia nel profilo altimetrico, sotto il nome e le cifre.',
  'v18.horizon.title': 'Scegliere l’orizzonte',
  'v18.horizon.text': 'In «Vista dalla cima», una bussola sceglie la parte di orizzonte da mostrare.',
  'v18.loop.title': 'Un loop da condividere',
  'v18.loop.text': 'In Esporta, «Loop» crea una clip di 12 s che si ripete: un giro della traccia, dall’alba alla sera.',
  'v18.poster.title': 'Un poster della giornata',
  'v18.poster.text': 'In Poster, «Giornata intera» illumina la vista dall’alba, a sinistra, alla sera, a destra.',
  'v18.images.title': 'Immagini più fedeli',
  'v18.images.text': 'Le foto IGN perdono il velo grigio e le montagne lontane sfumano nel colore del cielo.',
  'v17.stages.title': 'Dividere una traccia lunga in tappe',
  'v17.stages.text':
    'In Traccia, Strumenti della traccia, «Dividere in tappe» taglia per giorno, per pausa o a mano. Ogni tappa ha il suo colore, la sua attività e la sua scheda.',
  'v17.looks.title': 'Un look in un clic',
  'v17.looks.text': 'In alto in Luce, «Look» imposta insieme sole, nuvole, neve e colori: Ora d’oro, Mattina dolce, Mezzogiorno, Inverno o Notte chiara.',
  'v17.harmony.title': 'Colori che stanno bene insieme',
  'v17.harmony.text': 'In Overlay, «Armonia dei colori» accorda traccia, marcatore, etichette e overlay. Otto armonie, annullabili in un passo.',
  'v17.texts.title': 'Testi che entrano in scena',
  'v17.texts.text':
    '«Animazione dei testi» fa arrivare titoli e schede con dissolvenza, scorrimento o rivelazione. Lo stile Cinema riempie l’inquadratura di un film verticale.',
  'v17.labels.title': 'Etichette stabili',
  'v17.labels.text': 'Le etichette compaiono e scompaiono in dissolvenza e mantengono il loro posto. Hanno tre dimensioni secondo l’importanza del luogo.',
  'v17.scene.title': 'Un rilievo più vivo',
  'v17.scene.text': 'La neve è bianca e mostra i pendii, i paesi si illuminano al calar della notte e la traccia ha un bordo che la stacca dal suolo.',
  'v16.extract.title': 'Esportare un estratto',
  'v16.extract.text':
    'Imposta un’area di riproduzione sulla timeline con I e O, o dal menu «⋯». L’esportazione propone allora «Area di riproduzione» e produce solo quel tratto.',
  'v16.boundaries.title': 'Confini sul rilievo',
  'v16.boundaries.text':
    'Paesi, regioni, province e parchi si scelgono sulla mappa, nella scheda Confini della finestra della mappa. Ogni confine ha il suo nome, il suo colore e il suo tratto.',
  'v16.summit.title': 'La vista dalla cima',
  'v16.summit.text': 'Una sosta può usare la camera «Vista dalla cima»: scende sul punto e fa il giro dell’orizzonte, con il nome delle cime lontane.',
  'v16.keys.title': 'Keyframe come in un programma di montaggio',
  'v16.keys.text':
    'Ogni keyframe sceglie la sua interpolazione: graduale, lineare, uscita graduale, entrata graduale o blocco. Le frecce ◀ ▶ restano visibili.',
  'v16.ui.title': 'Un’interfaccia rivista da cima a fondo',
  'v16.ui.text': 'L’esportazione nomina ciò che produce, la ricerca trova più impostazioni e il telefono ha pulsanti più grandi e la sua ricerca nel menu «⋯».',
  'v15.projects.title': 'Progetti più protetti',
  'v15.projects.text':
    'La schermata iniziale elenca gli ultimi progetti, e un progetto aperto in un’altra scheda lo segnala. Salva riscrive il file noto, anche dopo una chiusura.',
  'v15.ui.title': 'Gesti più naturali',
  'v15.ui.text':
    'Il valore di un cursore si scrive da tastiera, la ricerca trova ogni impostazione e, sul telefono, il tasto indietro chiude ciò che è aperto.',
  'v15.map.title': 'Una mappa che non blocca più',
  'v15.map.text': 'I pannelli si aprono durante il caricamento della mappa, e una tessera non viene più richiesta due volte.',
  'v12.altitude.title': 'L’altitudine riallineata al rilievo',
  'v12.altitude.text':
    'Una traccia registrata con un’altitudine sbagliata prende quella del rilievo, senza digitare nulla. Lo strumento è in Traccia, Strumenti della traccia.',
  'v11.film.title': 'Il tuo primo film, da solo',
  'v11.film.text': 'Aggiungi una traccia e parte da solo un film di un minuto. Scegli Corto, Standard o Lungo, poi condividilo a fine esportazione.',
  'v11.ui.title': 'Un’interfaccia più chiara',
  'v11.ui.text': 'Una parola per ogni concetto, una ricerca per ogni impostazione, il tour guidato a richiesta. Un’esportazione fallita propone Riprova.',
  'v11.draft.title': 'Bozza rapida',
  'v11.draft.text': 'Un pulsante esporta tutto il film in bassa qualità, per controllarlo in fretta. Le tue impostazioni non cambiano.',
  'v11.files.title': 'File che viaggiano',
  'v11.files.text': 'Apri una traccia dal gestore di file nell’app per computer. Sposta i tuoi preset da un dispositivo all’altro in un file.',
  'v11.colours.title': 'Colori delle immagini della mappa',
  'v11.colours.text':
    'Luminosità, contrasto, temperatura e altro per le immagini aeree, con cursori più fini. L’acqua è piatta, le curve di livello non ci sono più.',
  'v10.film.title': 'La tua uscita in un film 3D',
  'v10.film.text':
    'Trascina una traccia GPX, FIT, IGC o KML: OpenFlyover la sorvola in 3D, sul rilievo reale e sulle foto aeree aperte del suo paese. Sei stili di camera, un’apertura, una chiusura, soste e panorami a 360°.',
  'v10.timeline.title': 'Un vero montaggio sulla timeline',
  'v10.timeline.text':
    'Inquadrature, soste, tratti rallentati, notti, testi, foto e video si posizionano sulla timeline. Ogni impostazione con un cursore può cambiare lungo il film con i keyframe.',
  'v10.light.title': 'La luce e il meteo del giorno',
  'v10.light.text':
    'Il sole è all’ora reale dell’uscita, con le ombre del rilievo. Il meteo del giorno porta le nuvole e le loro ombre, e di notte il cielo si riempie di stelle.',
  'v10.overlay.title': 'Un overlay a modo tuo',
  'v10.overlay.text':
    'Titoli, contatori, profilo, minimappa, punti di riferimento di OpenStreetMap e schede del giorno si trascinano e si ridimensionano sull’anteprima, con guide di allineamento e i margini di sicurezza di ogni piattaforma.',
  'v10.export.title': 'Esportare, senza account',
  'v10.export.text':
    'Video MP4 o WebM da 720p a 4K, in 16:9, 9:16, 1:1, 4:5 o 21:9, immagine fissa o poster da stampare. Nessun account: i tuoi file restano sul tuo dispositivo, nel browser come nell’app per computer.',
}

export default messages
