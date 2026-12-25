# Charte d'OpenFlyover : « Atelier »

Votre sortie, vue d'en haut.

OpenFlyover transforme une trace GPS en film de survol en 3D : le relief, la météo du jour, la caméra, les textes et la musique, montés sur une timeline puis exportés en vidéo. La charte part de ce que le logiciel fait : un poste de montage, où l'image compte plus que le cadre.

## L'idée : un atelier

L'interface est un établi neutre autour de l'image : des gris froids sans teinte chaude, des barres en graphite, des cartes blanches ou gris clair qui se détachent du fond par une ombre douce, et un seul bleu pour tout ce qui agit ou qui est sélectionné.

Le logo ne change pas et garde ses couleurs d'origine. Une ligne de crête tracée d'un seul trait avec un point de balise au sommet, sur une tuile d'encre :

| Élément du logo | Couleur du logo |
| --- | --- |
| Le fond, une tuile aux coins arrondis | Encre `#1C2A33` |
| La crête, un trait continu | Crème `#F5F2EA` |
| L'itinéraire, un trait plus fin dans la vallée | Glacier `#A9CCD9` |
| Le point au sommet | Balise orange `#FF5A36` |

Ces quatre couleurs ne servent qu'au logo et à l'icône de l'application. L'interface n'a pas de balise orange : son accent est bleu.

## Principes

1. **Un seul accent.** Le bleu marque ce qui agit ou ce qui est sélectionné : l'onglet ouvert du rail, la tête de lecture, le focus, les tuiles et les interrupteurs actifs. Un bloc bleu plein n'existe que pour l'action principale d'une vue (« Exporter »).
2. **Le trait plutôt que la surface.** L'interface dessine avec des lignes de 2 px aux bouts arrondis : icônes, profils d'altitude, traces, filets. Les cartes ont une ombre douce et des coins arrondis ; les blocs de la timeline sont des aplats translucides, sans dégradé.
3. **Lisible comme une carte.** Les étiquettes et les chiffres empruntent aux cartes topographiques : titres de section en Manrope, chiffres tabulaires, unités normalisées avec leur espace (12,6 km, 2 394 m, 30°, 01:11).
4. **L'image d'abord.** Le graphite s'efface autour de la vue 3D ; la couleur est réservée au film et à l'accent. Les couleurs des traces et l'accent choisi dans « Réglages » restent ceux de la personne.

## Couleurs

Chaque rôle a une valeur en thème clair (fond gris très clair, cartes blanches ou gris clair) et en thème sombre ; les variables sont listées à la fin (« Dans le code »). Les barres, le rail et la timeline restent sombres dans les deux thèmes (graphite en clair, `#0A0C10` en sombre).

- **Graphite** (`ink`, `ink-raised`) : le cadre et le texte. `ink-raised` pour ce qui flotte au-dessus des barres (menus, bulles, messages).
- **Gris froids** (`paper`, `card`, `line`, `ink-soft`) : le fond des panneaux, les cartes, les filets, le texte secondaire.
- **Bleu** (`accent`, `accent-strong`, `accent-tint`, `accent-light`) : l'action et la sélection. `accent` sur les panneaux (blanc dessus : 6,2:1), `accent-strong` au survol, `accent-tint` pour une tuile ou une pastille sélectionnée, `accent-light` sur le graphite et dans le thème sombre (contraste 7,4:1 avec le graphite).
- **Glacier** (`glacier`, `glacier-deep`) : l'accompagnement. `glacier` pour le texte secondaire sur le graphite (9,7:1), `glacier-deep` pour une information sur les panneaux (7,8:1).
- **États** (`moss`, `amber`, rouge d'erreur) : réussi, attention (réglage lourd, valeur modifiée), erreur. Jamais pour décorer.

Sur la timeline, chaque type de bloc a sa teinte, posée à plat et translucide : les plans en bleu clair, les vitesses en ambre, les textes, cartes et musiques en mousse, les photos en glacier.

Sur un téléphone (écran de moins de 700 px de large, ou de moins de 500 px de haut), les panneaux, les feuilles du bas et les champs prennent toujours les rôles du thème sombre, quel que soit le réglage : ils se fondent dans les barres sombres qui les entourent, sans éblouir le soir (`dark-roles` dans `theme.css`). La feuille d'un onglet y est compacte : un en-tête d'une ligne (titre à gauche, « Terminé » en toutes lettres à droite, « Agrandir » à côté ou en tirant la poignée) et la moitié de l'écran, l'aperçu restant entier au-dessus.

Tout texte atteint 4,5:1 sur son fond, dans les deux thèmes, et les bordures de champ 3:1. Deux couleurs qu'il faut distinguer diffèrent par leur clarté, pas seulement par leur teinte.

## Typographie

Trois familles, chacune à sa place : Manrope pour les titres de l'interface, IBM Plex pour le reste de l'interface, Barlow pour ce qui se lit sur la carte.

- **Manrope**, demi-gras et gras : les titres de l'interface, en minuscules (seule la première lettre est une capitale). Le titre d'une section est en gras à 16 px, les parties d'une section (« Ligne », « Halo ») en demi-gras à 13 px et en gris, le nom d'un réglage reste en IBM Plex Sans. Des capitales condensées espacées, comme les noms de massifs sur une carte, rendaient la lecture sèche : les lettres rondes de Manrope la rendent plus douce.
- **IBM Plex Sans** : le corps de l'interface (14 px), les aides (12 px), les noms de réglage et les boutons, les étiquettes courtes, les chiffres des lectures (temps, distance, altitude), toujours en chiffres tabulaires. IBM Plex Sans Condensed ne sert plus qu'aux films (style « Diffusion » de l'habillage).

- **Barlow Semi Condensed**, demi-gras et gras : la police de la carte et de l'habillage. Dessinée d'après la signalétique routière, elle se lit vite, de loin et par-dessus une image ; condensée, elle fait tenir les longs noms (« Pic de la Coumette d'Aygues Tortes »). Elle sert aux étiquettes posées sur le relief (sommets, cols, lacs, repères), aux titres et aux chiffres de l'habillage (compteurs, carte d'ouverture et de clôture, affiche). Toujours sur un fond d'encre ou avec son contour, jamais en corps de texte dans l'interface.

Fraunces quitte l'interface. Elle reste parmi les polices proposées pour les textes des films, qui appartiennent à la personne, comme Barlow, Plex et les autres.

Les tailles suivent la taille de l'écran : une seule échelle, proportionnelle au plus petit côté (`clamp(13px, 10.85px + 0.735vmin, 16px)`), avec des planchers de lisibilité (11 px pour une étiquette, 12 px sur un téléphone, 13 px pour le corps, 44 px pour une cible tactile).

## Formes et motifs

- **Rayons** : 8 px (boutons, champs) et 14 px (cartes, feuilles). Les blocs de la timeline ont un rayon de 6 px. La tuile du logo garde son rayon de 22 %.
- **Ombres** : une ombre douce sous une carte, une ombre plus large sous ce qui flotte (menus, fenêtres). Pas de dégradé, ni dans les cartes ni dans les blocs de la timeline.
- **Le profil d'altitude** : le motif propre au logiciel. Il habille le bloc du vol sur la timeline, le bandeau du film, l'affiche.
- **Les courbes de niveau** : quelques lignes fines en glacier sur le graphite, pour l'écran d'accueil et les états vides. Jamais derrière un texte long.
- **La tête de lecture** : un trait blanc sur les pistes, coiffé d'un disque bleu clair.

## Iconographie

Les icônes de Lucide (licence ISC), au trait de 2 px aux bouts arrondis comme le logo, sur une grille de 24 px, affichées à 20 px (18 dans une barre dense). Une icône seule porte toujours un nom accessible. Pas d'icône en couleur pleine.

## L'icône de l'application

L'icône reprend le logo, avec ses couleurs d'origine, en verre dépoli : la crête est en verre crème, l'itinéraire en verre glacier, et la balise reste orange. Derrière elles, de fines courbes de niveau très pâles s'effacent vers les bords de la tuile d'encre, sous une lueur douce centrée sur le sommet.

En dessous de 64 px, l'icône redevient le logo plat sur la tuile d'encre, sans courbes ni verre, pour rester lisible dans un onglet ou une barre des tâches. Le verre et les dégradés restent réservés à l'icône : l'interface garde ses aplats et ses ombres douces.

Les sources sont dans `src-tauri/icons/source/` pour la version pleine et la version Android, et dans `public/favicon.svg` pour la version plate.

## Ton

Le français d'abord, quatre autres langues ensuite. Des phrases courtes, à la voix active, avec le vocabulaire du terrain : trace, survol, arrêt, crête, col, dénivelé. Guillemets français et espaces insécables. Pas de point d'exclamation, pas de promesse : on dit ce que fait le bouton.

- Oui : « Exporter la vidéo », « Ajouter un arrêt à la position du marqueur », « 2 394 m ».
- Non : « Lancez-vous ! », « Super export », « 2394m ».

## À éviter

- Un bloc d'accent plein ailleurs que sur l'action principale d'une vue.
- Une couleur qui ne vient pas de ces jetons (hors couleurs des traces et accent choisi par la personne).
- Les dégradés, les ombres lourdes et les effets de verre dans l'interface (seule l'icône de l'application y fait exception).
- Les gris à dominante chaude : les neutres restent bleutés.
- Un texte sur une photo ou sur la vue 3D sans fond graphite.

## Dans le code

| Rôle de la charte | Variable de `src/ui/theme.css` | Valeur |
| --- | --- | --- |
| Fond des panneaux | `--color-paper` | `#F5F6F8` |
| Cartes, champs segmentés | `--color-card` | `#EAEDF1` |
| Graphite (barres, texte) | `--color-ink` | `#14171C` |
| Menus, bulles sur les barres | `--color-ink-raised` | `#232932` |
| Texte secondaire | `--color-ink-soft` | `#465061` |
| Filets | `--color-line` | `#DDE2E9` |
| Bordure de champ | `--color-line-strong` | `#8590A1` |
| Accent sur les panneaux | `--color-accent` | `#2557D6` (blanc dessus : 6,2:1) |
| Accent au survol | `--color-accent-strong` | `#1A43B0` |
| Tuile ou pastille sélectionnée | `--color-accent-tint` | `#DCE7FD` |
| Accent sur le graphite | `--color-accent-light` | `#7AA5FF` |
| Glacier | `--color-glacier` | `#AEBFDD` |
| Information sur les panneaux | `--color-glacier-deep` | `#28489A` |
| Réussi | `--color-moss` / `--color-moss-light` | `#1D7A52` / `#72D6A4` |
| Attention | `--color-amber` / `--color-amber-light` | `#86580A` / `#F4C75A` |

Le thème sombre redéfinit les rôles : fond des panneaux `#0F1217`, cartes `#181C23`, champs et barres `#0A0C10`, texte `#EEF1F6`. Les contrastes mesurés sont dans `docs/architecture/interface.md`.

La police des titres est `--font-heading` (Manrope), celle de la carte et de l'habillage `barlow` dans `OVERLAY_FONT_IDS`. L'accent par défaut est le bleu ; « Réglages » › « Apparence » permet toujours d'en choisir un autre. Les rayons sont `--radius-sm` (8 px) et `--radius-md` (14 px), les ombres `--shadow-card` et `--shadow-pop`. Le logo plat : `public/favicon.svg`. L'icône en verre : `src-tauri/icons/source/`. Les habillages du film ont leurs propres palettes et ne suivent pas cette charte.
