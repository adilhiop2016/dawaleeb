# دواليب · Dawaleeb

محرّر بارامتري للدواليب: رسم + لوحة تقنية + لائحة قص + تحسين الألواح + تقدير ثمن بالدرهم.
Concepteur paramétrique d'armoires : modèle 3D, planche technique, débit, optimisation et devis.

**0 dépendance à l'exécution** — tout est en SVG vectoriel, imprimable et utilisable hors ligne (PWA).

## Lancer / تشغيل

```bash
npm install
npm run dev      # http://127.0.0.1:5178/
npm test         # 107 tests du moteur
npm run build    # dist/ (site) + dist-offline/index.html (fichier unique)
npm run preview
```

## Hors atelier · خارج الورشة

`npm run build` produit deux sorties : `dist/` pour l'hébergement (GitHub Pages) et
**`dist-offline/index.html`**, un **fichier unique** où le JS et le CSS sont intégrés
(`scripts/offline.mjs`). C'est nécessaire car Chrome refuse, en `file://`, de charger un
`<script type="module">` externe (origine `null` → CORS) : sans inlining, la page double-cliquée
reste vide. L'injection utilise une **fonction** de remplacement : une chaîne déclenche
l'expansion `$&` / `$1`, et le code minifié contient `$&&` — le bundle livrait alors une page vide.
Le script vérifie aussi qu'il ne reste qu'un seul `</script>` et un seul `</style>`.
Copier ce fichier (avec `icons/` et `START-HERE.txt`, ou l'archive ZIP du dossier)
sur une clé USB et double-cliquer `index.html` : éditeur, planche, nomenclature, devis et
impression PDF fonctionnent sans serveur ni internet ; les projets restent dans le
`localStorage` du poste. Le service worker et le manifest ne s'activent qu'en `http(s)`.

## Organisation

| Fichier | Rôle |
| --- | --- |
| `src/core/model.js` | arborescence du projet, valeurs par défaut, **stock de chutes** et `hydrate()` des anciens fichiers |
| `src/core/materials.js` | **catalogue de 19 panneaux** : code, épaisseur, prix MAD/m², aspect (uni / bois / pierre) |
| `src/core/geometry.js` | normalisation, implantation, **nomenclature/débit**, `drawerBox()`, ferrures, cinématique des portes, **`cm()` : seul passage mm → cm** |
| `src/core/props.js` | placement déterministe du linge (penderie, piles, paniers, réserves, chaussures) |
| `src/core/views.js` | isométrique, vue de face, coupe A-A, plan (SVG) + rendu procédural |
| `src/core/rules.js` | moteur d'avis (tiroir > 90 cm, plateau > 80 cm, porte > 240 cm, profondeur de tiroir, **pièces contre le fil / hors-format du plateau retenu**) |
| `src/core/nest.js` | placement guillotine **par matériau** (format du plateau venant du projet), **sens du fil**, **12 stratégies tri×insertion**, **stock de chutes**, remplissage et perte |
| `src/core/cnc.js` | perçages 32 mm et fraisages ⌀35, export XML + points |
| `src/core/price.js` | coût matière **en feuilles débitées** (ou surface nette), **plateaux évités par le stock**, marge, prix client |
| `src/core/storage.js` | projets multiples (localStorage), import/export JSON |
| `src/core/share.js` | **lien de partage** : le projet compressé (gzip) voyage dans le fragment `#p=…` de l'URL — le navigateur n'envoie jamais le fragment, aucun serveur |
| `src/core/qr.js` | **QR vectoriel sans dépendance** : encodeur octet, niveau L, versions 1–40, choix de masque par pénalité, sortie `<svg>` à un seul `<path>` |
| `src/core/kit.js` | **stock de ferrures par appareil** (`dawaleeb:kit`) : besoin du devis vs ce que l'atelier possède, clé `slide:50` par longueur, déduction à la livraison |
| `src/core/pool.js` | **bibliothèque de chutes partagée** (`dawaleeb:pool`) : lecture/écriture nettoyées, fusion `mergeStock()` des chutes de même matière et dimensions |
| `src/core/photo.js` | **mesure d'une chute en photo** : homographie DLT sur les 4 coins d'une feuille A4, les 4 coins de la chute donnent longueur × largeur en cm (arrondi au demi-cm) |

## Rendu · الرسم

Trois niveaux dans la barre de l'éditeur (تقني · مظلّل · واقعي) :

- **تقني / Trait** — aplats blancs, aucun dégradé : pour la planche imprimée.
- **مظلّل / Ombré** — un dégradé linéaire par face (recto, dessus, chant, intérieur).
- **واقعي / Réaliste** — ajoute le veinage procédural (`feTurbulence` dans un `<pattern>` tourné
  par orientation de face), l'ombre de contact au sol, l'occlusion de fond et le brillant des
  laqués. Les panneaux *unis* restent en dégradé, seuls les bois et les pierres reçoivent le veinage.

Le linge (الثياب) et l'ouverture des portes (فتح الباب, 0–110° avec sens de charnière par colonne,
boutons ouvrir / fermer / تحريك) sont **purement cosmétiques** : la nomenclature, le débit et le devis
ne bougent pas, comme le vérifie le test `opening doors and toggling contents never moves the cut list`.
Le tirage est déterministe (graine `seed|module|rangée`), donc la même maquette donne le même dessin ;
le bouton 🎲 mélange.

## Hypothèses de calcul (à ajuster par atelier)

- Unités de saisie **cm**, export CNC en **mm**, origine = angle avant-gauche de la face recto.
- **Les épaisseurs viennent des matériaux** : `global.panel` et `global.back` sont déduits du panneau
  choisi pour la caisse et le fond ; une colonne peut prendre sa propre matière de porte.
  ⚠ Le catalogue parle **millimètres**, le moteur et les dessins parlent **centimètres**. La conversion
  se fait **une seule fois** par `cm(mm)` exporté depuis `geometry.js` : `buildLayout()` renvoie `tc`
  (l'épaisseur en cm) et `cutList()` ne manipule que des cm, tandis que le champ `t` d'une pièce reste
  en mm (c'est ce que lit la CNC). `views.js` appelle `cm(g.panel)` — jamais `g.panel` tout seul.
  Un `g.panel` non converti dessinait des chants de 18 cm et une caisse de 204 cm pour un 240.
  La couleur `look.edge` (PVC du chant) est celle de ces bandes, pas la teinte de la face.
- Bank de tiroirs : la hauteur saisie est celle du **rangée complète**, répartie en `qty` façades
  avec jeu de 3 mm ; chaque façade ≥ 12 cm sinon le moteur d'avis le signale (glisse).
- **Caisse de tiroir** — `drawerBox()` est la seule source (nomenclature, devis, coupe A-A, fiche
  de l'élément sélectionné) : **façade** `outerW − 6` × `drawerFrontH`, **deux côtés** `profondeur` ×
  `(façade − 8)`, **fond de caisse** `façade − 2 × 15 mm`, **fond de tiroir**. Profondeur par défaut
  `P − 10` (ex. 50 cm dans une caisse de 60), écrasée par `r.depth` en cm et ramenée à `P − 1` si elle
  dépasserait le fond de caisse. `r.bottom` vaut `'back'` (défaut : MDF 3 mm rainuré, prix du fond)
  ou `'panel'` (le fond reprend le panneau 15 mm). Une façade de 19,7 cm donne donc des côtés de
  11,7 cm — pas 28 cm comme quand l'épaisseur 15 mm était lue en centimètres.
- Chant de fond : **10 mm** ; profondeur des plateaux = `P − 10`.
- Portes à recouvrement (**battant**) : jeu de **3 mm**, dépassement de **3 mm** en hauteur.
- Portes **coulissantes** : vantail **noyé** dans la colonne — largeur `(outerW + 6·(n−1)) / n`
  avec un **recouvrement de 6 cm** entre vantaux, hauteur `H − socle`, **2 vantaux minimum** par colonne.
  `doorLeaves()` / `doorLeafW()` / `doorSpan()` sont la **seule source** : la planche dessinée et la
  nomenclature facturent le même vantail (avant, un coulissant 300 sortait des panneaux de 165 cm).
- Charnières : 2 (≤ 160 cm), 3 (≤ 240 cm), 4 (> 240 cm) · fraisage ⌀35 à **22,5 mm** du bord de porte,
  **12 mm** du bord de caisse, à **100 mm** des extrémités. Le type se choisit par projet
  (`global.hingeType`) : **standard 19**, **fermeture douce 38**, **angle 165° 48** MAD — le nombre de
  charnières ne change pas, seule la ligne du devis suit (`hinge` / `hingeSoft` / `hingeWide`).
- Ferrure coulissante **chiffrée** : `2 × L` de **rail au mètre** (haut + bas) + **un jeu de roulettes
  et d'arrêtoirs par vantail** ; aucune charnière n'est facturée sur un coulissant.
- Chevilles ⌀5 : rangs tous les **32 mm**, premier à **64 mm**, à **37 mm** des bords.
- Guillotine : coupe **3 mm**, marge **2 cm**, plateau **280 × 207 cm** par défaut.
- Prix par défaut (MAD) : 195/m² mélaminé blanc 18 · 245 chêne · 268 noyer · 250 béton · 145 aggloméré ·
  238 sonoma · 240 terracotta · 250 bleu nuit · 340 massif · 320 laqué · 335 laqué vert sauge ·
  165/m² 15 mm · 95/m² MDF 3 mm (gris 100) · 9/ml chant PVC ·
  19 charnière 35 mm · 38 fermeture douce · 48 angle 165° · **glisse par longueur** : 25→95, 30→100,
  35→110, 40→115, 45→120, 50→130, 55→140 MAD la paire · **95/ml rail coulissant · 140 roulettes+arrêtoirs
  par vantail** · 28 poignée · 65 tube penderie · 11 pied · 70/m² main d'œuvre · marge 25 %.
  La longueur de glisse n'est pas saisie à la main : `slideLengthFor(drawerBox().depth)` prend la plus
  grande longueur standard qui tient dans la caisse (caisse 50 → paire 50 ; profondeur 46 → 36 cm de
  caisse → paire 35 ; deux banques de profondeurs différentes font **deux lignes** distinctes dans le
  devis). Un prix de longueur manquant emprunte la longueur supérieure (`slidePrice()`).
  Chaque code du catalogue a son prix éditable (onglet **القص والثمن**), et une surcharge locale est
  mémorisée dans `matPrices` sans toucher au catalogue.
- **La matière est facturée en feuilles achetées** : `global.buySheets` (défaut `true`) remplace la
  surface nette des pièces par `feuilles × 5,8 m²` issus du débit, par matériau — une chute de 90 %
  reste payée à l'usineur. Décocher la case **Facturer le plateau entier** revient à la surface nette
  (stock de chutes) ; l'écart est affiché en pastille **chutes … m²**. ⚠ Sur un 240×240 classique,
  cela change le prix client (9 463 → 13 009 MAD) : c'est le coût réel, pas une marge cachée.
- Une pièce plus grande que le plateau utile (275 × 202 cm, rotations comprises) part en
  **hors-format** et n'ouvre pas une feuille fantôme ; elle est facturée à sa surface nette.
- **Stock de chutes** (`p.stock`, même unité que le plateau : cm) : une chute déclarée se débite
  **avant d'ouvrir un plateau** — même code matériau, donc même épaisseur, sans marge de bridage.
  Le bouton **Réserver les chutes du débit** remplace le stock par les rectangles libres ≥ 25 cm du
  plan affiché (dédupliqués et comptés) ; `♻ X m² · N plateaux évités · −Y MAD` vient du même plan,
  calculé en rejouant le débit **sans** stock. Le chant PVC reste facturé sur la pièce reprise.
- **Mesurer une chute avec un téléphone** (bouton « 📷 قياس بالصورة » de la carte مخزون الرفوض) : on pose
  une feuille A4 contre la chute, on photographie, puis on tape les 4 coins de la feuille et les 4 coins
  de la chute. `measureOffcut()` résout l'homographie image → centimètres (DLT 8×8) sur le quad A4,
  ordonne les coins (plus long bord d'abord), rejette croix / points alignés / quadrilatère non
  rectangulaire / valeur hors 10–400 cm, et arrondit au demi-cm. Les longueurs restent modifiables à la
  main avant « + Au stock », et le quad A4 qui occupe moins de 2 % du cadre affiche un avertissement de
  confiance. Les points sont gardés en fractions de l'image : pivoter le téléphone ne les décale pas.
- **La bibliothèque de chutes est celle de l'atelier, pas du projet** : `state.stock` est recopié à
  chaque rendu dans `localStorage['dawaleeb:pool']` (clé séparée). Nouveau projet, modèle type,
  réinitialisation ou ouverture d'un projet enregistré rechargent la bibliothèque ; un projet importé
  (JSON ou lien de partage) **fusionne** ses propres chutes dedans (`mergeStock()` : même matière et
  mêmes dimensions s'additionnent, quantité plafonnée à 99). Un « Vider le stock » vide vraiment la
  bibliothèque ; l'undo/redo restaure aussi l'état du stock. Au premier lancement d'une version
  antérieure, le stock du projet en cours amorce la bibliothèque.

## Le plateau du fournisseur · مقاس اللوح

- **Le format est une donnée par matériau**, pas une constante du moteur : carte « مقاس اللوح عند المورد »
  de l'onglet القص والثمن. Presets stapaïens : **280 × 207** (import), **275 × 183** (panneau marocain),
  **244 × 122** (MDF / miroir), **305 × 152**, plus « مقاس خاص » pour taper L × l à la main. La table
  `matSheets` du projet ne stocke que les formats réellement modifiés ; « استرجاع » efface la ligne et
  le catalogue reprend la main (`sheetOf(key, over)`). `boardSizes(p)` alimente ensuite **un seul**
  `nestFor()` — planche dessinée, réserves de chutes, devis et avis partagent donc le même débit.
- **Sens du fil (عرق الخشب)** : `global.grain` (défaut `true`, la case « احترام عرق الخشب »). Une pièce
  de matière *wood* ou *stone* déclare le bord de la nomenclature que suit son veinage — porte **`h`**
  (vertical, comme un montant), plateau / côté / façade / semelle **`w`** (horizontal). Le veinage du
  panneau court le long d'**un axe du plateau** : les deux axes sont essayés, et **le plan qui achète
  le moins de feuilles gagne** (`grainAxis` dans le résultat). Une pièce posée dans la rotation
  interdite est marquée `broke` : **contour rouge pointillé + ↻** sur la planche, pastille
  « N pièce(s) posée(s) contre le fil », et un avis dans la prancha — l'atelier peut refuser la feuille
  au lieu de monter une porte de travers. Un panneau *solid* (blanc, laqué) n'a pas de fil : rien ne
  tourne, et décocher la case ne change **ni une feuille ni un dirham** sur un job tout en blanc.
  Éteindre la règle ne peut jamais acheter plus de plateaux (`turns` retombe à 0) — vérifié en test.

## Les chants · الأحزمة

- **Trois bandes PVC au catalogue** : **0,4 mm** (5 MAD/ml), **1 mm** (7), **2 mm** (9, la référence
  historique `mad_ml`). Prix éditables dans la carte الأحزمة PVC. `p.edgeTypes` associe une bande à
  chaque nature de pièce (`door`, `shelf`, `side`, `drawerFront`, …) ; une valeur inconnue retombe sur
  2 mm et un fond de 3 mm rainuré reste **sans chant** (`et = 0`).
- Le devis détaille **une ligne par bande** (`q.edge.lines`, reprise telle quelle dans le CSV et la
  prancha) et le `unit` de la ligne `edge` globale est la moyenne pondérée — un projet qui n'a jamais
  touché au sélecteur facture exactement comme avant (`total = ml × mad_ml`, test inclus).

## Le stock de ferrures · مخزون العتاد

- `src/core/kit.js` tient, par appareil (`localStorage['dawaleeb:kit']`), ce que l'atelier **possède
  déjà** : une ligne par article, la **longueur de glisse faisant partie de la clé** (`slide:50`,
  `slide:35`) parce qu'une paire de 35 ne se monte pas sur une caisse de 50.
- La carte compare besoin (`kitNeed(q)`, hors chant et main d'œuvre) et stock : la colonne
  **À acheter / ناقص** sort en rouge, et la pastille résume « X pièces à acheter sur Y articles ».
  **خصم هاد الطلب** décrémente le stock à la livraison (une boîte finie disparaît de la table),
  **لائحة الناقص (CSV)** ne sort que les manquants — c'est le papier qu'on porte au ferrailleur.

## Sorties

- `CSV` — nomenclature complète (L × l × épaisseur × **matière / code** × quantité × m² × ml × perçages).
- **CSV des ferrures** — bouton « لائحة العتاد للشراء (CSV) » sous la liste du matériel : une ligne par
  achat (`hardwareRows()` dans `price.js`) — charnières, **une ligne par longueur de glisse** (colonne
  `Longueur cm`), poignées, tube, pieds, puis chant en ml et main d'œuvre en m², et une ligne `TOTAL`
  qui égale `matériel + chants + main d'œuvre` du devis. C'est la liste qu'on porte au négociant.
- **CSV des manquants** — bouton « لائحة الناقص (CSV) » dans مخزون العتاد : mêmes articles mais
  **uniquement ce qui manque** (`Besoin / Stock / À acheter`), pour un ordre d'achat sans double emploi
  avec l'étagère de l'atelier.
- `CNC XML` — pièces + chants + perçages, avec `material` / `material-name` / `thickness` par pièce.
- `CSV points` — une ligne par perçage (repère, X, Y, outil).
- `JSON` — sauvegarde du projet, transférable entre machines.
- **Lien de partage** (bouton « نسخ رابط المشاركة » dans la carte المشاريع المحفوظة) — le projet
  entier tient dans le fragment `#p=z…` de l'adresse (~1,4 kB pour une armoire 3 portes) : copié dans
  le presse-papiers (ou affiché dans une boîte si l'accès au presse-papiers est refusé), il s'ouvre
  tel quel sur un téléphone ou un autre poste. C'est le navigateur qui décode le fragment
  (`DecompressionStream`), rien n'est envoyé au serveur ; les projets enregistrés sur l'appareil
  d'accueil ne sont pas touchés et le projet reçu s'enregistre avec « حفظ ». Un lien corrompu est
  refusé avec un message, sans écraser la maquette en cours. En `file://` (copie portable) le bouton
  est masqué : un lien vers un chemin local n'aurait de sens que sur cette machine.
- **QR du lien** — sous le bouton, le même lien est dessiné en **QR vectoriel** (encodeur maison
  `qr.js`, niveau L, version choisie selon la longueur ; ~1 510 caractères pour l'armoire 3 portes →
  version 28) avec le lien en clair dans un champ lecture seule : le téléphone photographie l'écran
  du poste, sans réseau ni application. Au-delà de **2 953 octets** le QR n'existe pas (capacité
  maximale du niveau L) : l'application l'écrit et laisse le lien à copier. Le QR disparaît dès
  que le projet est modifié (il ne représenterait plus l'état affiché).
- **Devis client** — fiche imprimable isolée à l’atelier : en-tête (nom, téléphone, ville), n° et date, validité, TVA %, acompte %, reste dû, conditions et deux cadres de signature.
- `Imprimer / PDF` — planche A4 **paysage** vectorielle : élévation avec portes, élévation sans portes,
  coupe A-A, plan, perspective, avis, **nomenclature par panneau** et cartouche. Chaque figure est
  signée de l’échelle où elle tombe vraiment sur le papier (1:25 pour l’élévation et sa coupe, 1:15 au
  plan, 1:20 en perspective) ; la coupe a sa propre colonne étroite, sinon elle montait à 529 mm et
  découpait la planche en 12 pages.
- **Nomenclature de la planche** — sous les avis, une ligne par matériau facturé : épaisseur, nom et
  **code catalogue**, nombre de pièces, surface nette, plateaux achetés (`4 × 5,8 m²`), puis total des
  chants et des pièces. C’est `quote().boards`, donc la planche, l’onglet القص والثمن et le devis
  affichent les mêmes nombres. `composition()` (dans `geometry.js`) produit de même les lignes
  **Mesures** et **Composition** du cartouche : `240,0 × 60,0 × 240,0 cm · socle 10,0` et
  `4 porte battante · 2 réserve · 1 penderie · 2 plateau · 3 tiroir · 1 casier`, comptées sur le même
  layout que la nomenclature.
- **Un seul formatage des nombres** : `fmt()` vit dans `geometry.js` (réexporté par `views.js`) et
  écrit la virgule décimale. `price.js` construit ses chaînes `qty` avec, `rules.js` appelle `fmt()`
  sur chaque cote d'un avis — sinon la planche montrait `117.3 سم` dans les avis à côté de `117,3`
  sur le dessin, et l'atelier mesurait le panneau sur le mauvais nombre.

## Modèles intégrés · النماذج الجاهزة

Armoire 2 / 3 / 4 portes, coulissant 300, angle 260, armoire enfant 160, cuisine basse 240 (socle 15), cuisine haute 180×90×35, bureau 140 sans porte, meuble TV 180×55×42. Chaque bouton reconstruit un projet paramétrique complet ; les cotes restent modifiables ensuite.

Les projets enregistrés par une version antérieure sont complétés automatiquement au chargement
(`hydrate()`) : un ancien `panel: 15` devient le panneau 15 mm du catalogue, `shade` devient le niveau
de rendu, les colonnes reçoivent `open`, `hingeSide`, `mat` et le `fill` du linge par défaut, et les
rangs reçoivent `bottom: 'back'` — un `depth` absurde (< 10 cm) est jeté plutôt que cru. Un projet
sans `hingeType` reçoit la charnière standard, et un ancien prix de glisse unique devient le prix de
la paire de **50 cm** (les six autres longueurs viennent du catalogue).

## Limites connues

- Le sens du fil est porté par la **nature de pièce** (porte verticale, plateau horizontal), pas par la
  pièce individuelle : deux vantaux d'une même colonne ne peuvent pas avoir des filets différents, et le
  format saisi par matériau s'applique à toutes ses colonnes. Une pièce qui ne tient pas dans le fil est
  **posée en travers et signalée** (rouge + ↻ + avis), jamais abandonnée silencieusement — c'est à
  l'atelier de refuser la feuille ou de changer de format.
- Le choix du chant est **par nature de pièce** (`edgeTypes.door`, `edgeTypes.shelf`, …) : la table ne
  distingue pas le chant long du chant court d'un même plateau, ni un chant assorti sur une seule façade.
- Le stock de ferrures vit dans `localStorage['dawaleeb:kit']`, **par navigateur** : il ne voyage ni dans
  le JSON du projet ni dans le lien de partage (ce sont des articles d'atelier, pas une donnée de devis),
  et il n'y a ni historique d'achat ni multi-dépôt.


- Le guillotine cherche le meilleur plan sur **12 stratégies** (4 tris : surface / grand côté / petit
  côté / largeur × 3 insertions : best-area-fit / best-short-side-fit / bottom-left), compare les plans
  feuille achetée puis surface utilisée, et garde le moins de feuilles ; il reste **sans
  preuve d'optimalité** et ne coupe pas en batch (une pièce = un passage de scie).
- La bibliothèque de chutes est partagée entre **tous les projets de ce navigateur / de cet appareil**
  (`localStorage['dawaleeb:pool']`) : elle ne suit pas un autre poste, sauf via le JSON ou le lien de
  partage qui fusionne ses chutes. Une chute n'est pas géolocalisée ni datée.
- Le kit coulissant est facturé **au forfait** (rail au ml + roulettes par vantail) : joints,
  brosses, grillottes et serrures ne sont pas chiffrés. Les glisses suivent 7 longueurs standard
  (25 à 55 cm, `SLIDE_LENGTHS`) : une caisse plus profonde que 55 cm est facturée la paire de 55 cm.
  Trois types de charnières seulement (standard, fermeture douce, angle 165°) — pas de 110°/155° ni
  de charnière à amortissement réglable.
- La mesure photo vaut **±1–2 cm** sur une chute de 100 cm : c'est un doigt qui tape des coins, pas un
  pied à coulisse, et l'exactitude dépend de la place que prend la feuille A4 dans le cadre (une feuille
  minuscule est signalée). L'image est réduite à 1280 px de côté avant calcul, aucune photo ne quitte le
  navigateur, et la valeur reste éditable avant d'entrer au stock.
- Le QR est de niveau **L** (correction ~7 %) et en mode octet : un projet très lourd (beaucoup de
  colonnes, textes longs) peut dépasser 2 953 octets de lien et n'aura pas de QR (le lien reste
  copiable). Le lecteur du téléphone doit avoir l'écran assez net pour ce symbole dense.
- Le rendu « واقعي » reste de la SVG procédurale (pas de three.js, pas de textures externes) :
  le veinage est un bruit fractif apparié par face, pas une photographie de panneau.
- Le linge est cosmétique : il ne réduit pas le volume utile ni ne change le devis.
