# دواليب · Dawaleeb

محرّر بارامتري للدواليب: رسم + لوحة تقنية + لائحة قص + تحسين الألواح + تقدير ثمن بالدرهم.
Concepteur paramétrique d'armoires : modèle 3D, planche technique, débit, optimisation et devis.

**0 dépendance à l'exécution** — tout est en SVG vectoriel, imprimable et utilisable hors ligne (PWA).

## Lancer / تشغيل

```bash
npm install
npm run dev      # http://127.0.0.1:5178/
npm test         # 342 tests du moteur
npm run e2e      # 62 contrôles dans un vrai Chrome sur dist/ (voir CI, job `e2e`)
npm run offline  # 10 contrôles sur dist-offline/index.html ouvert en file:// (le double-clic)
npm run golden   # 12 captures de référence + géométrie papier, à ±1/255 près
npm run golden:view 05-print-plancha   # les 6 fenêtres qui ont bougé, 3×, référence/capture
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

Le service worker (`public/sw.js`) recharge toujours `index.html` (`fetch(req, { cache: 'reload' })`) :
GitHub Pages sert le document avec `max-age=600`, donc sans cela un atelier qui redémarre l'appli
après une mise en ligne voit encore l'interface de la veille — vérifié en comparant le bundle chargé
(`index-CvkHuBar.js` en cache contre `index-Cj1Iwp5C.js` en ligne). Les fichiers sous `/assets/` sont
hashés, donc nommés par contenu : ils restent en cache-first. Icônes et manifeste, eux, se revalident
en arrière-plan derrière la réponse. `CACHE = 'dawaleeb-v3'` fige le shell installé ; à changer quand
une release doit chasser un vieux snapshot, pas à chaque push.

### CI · ce que vérifie GitHub

Le workflow `ci` a quatre jobs : **`test`** (les 342 tests du moteur sous `node --test`),
**`e2e`** (le smoke `.e2e/smoke.mjs` : `dist/` est servi par `.e2e/serve.mjs`, un vrai Chrome
headless ouvre la page, change une cote, **trace une pièce à la souris** (les deux axes du coin
suivent le curseur, pas la lettre-box du `viewBox`), enregistre un devis, imprime les quatre documents,
**lit une photo d'étiquette** (un PNG bruité et tourné de 9° passe par le `<input type=file>` et le
décodeur maison compte la pièce), **calcule et imprime les trois offres** (A/B/C sortent sur une feuille
`page: scen` en portrait, l'atelier reste caché, et appliquer une offre change les panneaux achetés puis
undo les rend), **mesure une chute en photo** (un JPEG synthétique — mêmes coordonnées que
`tests/photo.test.js` — entre par le `<input type=file>`, les douze taps vont de la fraction d'écran aux
centimètres, le tap du bord bombé fait passer 76,5 × 53,5 à **59,5 × 44,5** pour une planche vraie de
60 × 45, ⇄ permute les bords, une A3 change l'échelle, et la façade devient un projet annulable),
**survit à un `localStorage.clear()`** (la carte annonce la caisse IndexedDB, puis le
projet revient de la base après qu'on a vidé le slot et rechargé), **scelle un projet et le rouvre** (le
`.dlws` téléchargé ne contient ni le nom ni le code, le lien `#e=` arrive comme une question — hash vidé,
cote locale intacte — un mot faux est refusé comme tel, et le même mot tapé sur un clavier arabe l'ouvre
avec Entrée), **affiche la semaine au mur** (un plateau à la fois, dessiné en centimètres, zéro défilement, chaque cote dans sa pièce et lue de gauche à droite malgré le paragraphe arabe, la coche repris après un rechargement de page), **passe les cotes au contrôle bidi** (un `Range` par chiffre sur toute la page peinte — 43 courses sur la page devis, 7 sur la nomenclature — et zéro course dont le premier nombre arrive à droite du second), exporte le PNG et le CSV, puis passe en 430 × 932),
**`offline`** (`.e2e/offline.mjs` : la livraison
réelle — `dist-offline/index.html` ouvert en `file://` sans serveur, où Chrome n'accepte qu'un worker
classique en blob URL, ce qui est exactement ce que `?worker&inline` produit, dont la puce de caisse doit
annoncer le magasin que le navigateur a vraiment accordé, et où le paquet scellé part et revient par la
même page : le bouton lien y est **absent** — `file://` n'a pas d'URL à donner — et le hash doit ressortir
vide de la barre d'adresse), que l'écran d'atelier s'y ouvre et que le `localStorage` du fichier garde sa coche) et **`pages`**
(déploiement). Le job `e2e`
tourne sur **node 22** : node 20 n'a pas de `WebSocket` global, et c'est par là que le pilote
parle à Chrome. `pages` ne dépend que de `test` — une panne de Chrome dans le runner ne doit pas
bloquer le site.

### `npm run golden` · la porte des captures

`.e2e/golden.mjs` rouvre les mêmes écrans que le dossier de développement (`Dawaleeb-screens/`) sur
`dist/` et les compare pixel par pixel aux images de `.e2e/golden/baseline/` : **un canal ne bouge que
d'un pas de 8 bits, et sur une part bornée de l'image** (0,2 % sur desktop, 2 % sur téléphone où le
texte en DPR 2 respire). Le pilote dresse aussi la **géométrie papier** — `page: a3sheet` calculé,
bandes 112×123 mm en A4 contre 163×173,6 mm en A3, les règles `@page` lues dans la CSSOM — parce
qu'aucune capture ne peut montrer une taille de page.

Vérifié dans les deux sens : rejoué deux fois, l'écart est de **0 pixel** sur les dix cadres (le tracé
SVG est déterministe) ; un seul hexe de l'accent (`#d0021b → #c01020`) fait tomber **8 cadres sur 10**
avec un pas maximal de 16, et les feuilles d'étiquettes restent `SAME` puisqu'elles n'utilisent pas
cette couleur. Après un changement visuel voulu : `npm run golden -- --update`, puis relire les images.

Deux choses rendent la porte fiable plutôt qu'impressionnante. **Le scroll est épinglé** avant chaque
cadre (`scrollTop = 0`, ou `scrollIntoView` sur la figure demandée pour les deux cadres téléphone) —
un clic d'onglet qui fait défiler la page déplacerait le dessin de quelques pixels et se lirait comme un
changement de matière. Et **un pourcentage ne se juge pas** : `npm run golden:view 05-print-plancha`
écrit `.e2e/golden/actual/<cadre>-ab.png`, les six fenêtres les plus bougées, référence au-dessus /
capture dessous, zoomées 3× — un crayon plus appuyé et un trait relevé au minimum lisible y sont
visibles, ils ne le sont pas dans « 3,2 % des pixels ».

**Les baselines viennent d'un Windows rendu.** Chrome dessine les polices arabes différemment sous
Linux, donc cette porte est locale — l'intégrer au job `e2e` ferait échouer chaque PR sans rien prouver.
C'est le contrôle à passer avant et après toute retouche matière, lumière ou tone mapping.

## Organisation

| Fichier | Rôle |
| --- | --- |
| `src/core/model.js` | arborescence du projet, valeurs par défaut, **stock de chutes** et `hydrate()` des anciens fichiers |
| `src/core/materials.js` | **catalogue de 22 panneaux** : code, épaisseur, prix MAD/m², aspect (uni / bois / pierre / miroir / vitre), `faceInk()`, `isGlass()` |
| `src/core/geometry.js` | normalisation, implantation, **nomenclature/débit**, `drawerBox()`, ferrures, cinématique des portes, `composition()`, `cutOffsets()`, `nextCut()`, `roomOf()` / `fmtM()` (la pièce, en cm bruts et en mètres affichés), **`cm()` : seul passage mm → cm** |
| `src/core/props.js` | placement déterministe du linge (penderie, piles, paniers, réserves, chaussures) |
| `src/core/views.js` | isométrique, vue de face, coupes A-A à D-D, plan (SVG) + rendu procédural, largeurs papier, `heroTracks()` et le plancher d'encre `inkFloor()` / `guardInk()`, `guardBidi()` qui isole chaque groupe de cotes peint |
| `src/core/scene.js` | **scène du tracer** : chaque pièce du layout devient un OBB yawé (épaisseur réelle du matériau, porte ouverte = vantail pivoté), + sol/murs/plafond de la **pièce tracée** (`roomOf`), `LAMPS` et la rig lumière visée |
| `src/core/trace.js` | **path tracer maison** : BVH sur tableaux plats, aires lumineuses rectangulaires, rebonds diffus cosinus, tonemap filmique, `sampleBand` / `paintAccum` |
| `src/core/render3d.js` | **pilote progressif** : un échantillon par bande, `MessageChannel` (pas `setTimeout`), PNG exporté du canvas, `renderStill()` pour l'impression |
| `src/core/render.worker.js` | **le même tracer hors du fil principal** : `createRender3d` sur un `OffscreenCanvas`, l'état miroité vers la page, les images en `ImageBitmap` transférées, le PNG en `Blob`, et les redemandes de repaint repliées sur 50 ms |
| `src/core/render-client.js` | **façade de ce worker** : mêmes champs plats que `createRender3d` (`running` / `sample` / `accum` …), commandes envoyées en messages, et repli dans **ce** fil si `Worker` est absent ou meurt — la carte rend donc aussi sous Safari vieux et en `file://` restrictif |
| `src/core/rules.js` | moteur d'avis (tiroir > 90 cm, plateau > 80 cm, porte > 240 cm, profondeur de tiroir, **pièces contre le fil / hors-format du plateau retenu**) |
| `src/core/nest.js` | placement guillotine **par matériau** (format du plateau venant du projet), **sens du fil**, **12 stratégies tri×insertion**, **stock de chutes**, remplissage et perte |
| `src/core/cnc.js` | perçages 32 mm et fraisages ⌀35, export XML + points |
| `src/core/dxf.js` | **DXF R12 ASCII sans dépendance** : `sheetsDxf()` (plateaux + pièces placés + flèche du fil + couches par matière) et `partsDxf()` (pièces à leur origine + un cercle par perçage, couche par outil) |
| `src/core/price.js` | coût matière **en feuilles débitées** (ou surface nette), **plateaux évités par le stock**, marge, prix client |
| `src/core/scenario.js` | **les trois offres d'un même plan** : `scenarioPlan()` substitue un panneau **de même épaisseur** (rôles carcasse / porte / tiroir / fond), pose les bandes PVC et la charnière du niveau, décale la marge de 5 points ; `applyScenario()` ne touche **aucune cote**, `compareScenarios()` rend trois prix par le `quote()` du devis lui-même, `scenarioCsv()` / `scenarioHtml()` la feuille du client |
| `src/core/storage.js` | projets multiples (localStorage), import/export JSON |
| `src/core/autosave.js` | **la caisse IndexedDB** : `createAutosave()` écrit `live` (l'état en cours) + une échelle de 8 copies datées, prunées à 14 jours, `tick()` débounced depuis chaque rendu, `flush()` à la fermeture de l'onglet, `recover()` qui décide slot/vaut, et repli **localStorage** (3 rangées) quand le poste refuse la base |
| `src/core/share.js` | **lien de partage** : le projet compressé (gzip) voyage dans le fragment `#p=…` de l'URL — le navigateur n'envoie jamais le fragment, aucun serveur |
| `src/core/seal.js` | **partage chiffré sans serveur** : `sealProject()` / `unsealProject()` — PBKDF2-SHA256 (210 000 tours, indexé sur un barème d'un octet) → AES-GCM 256, enveloppe `ver·iter·salt16·iv12·chiffré+tag`, préfixe `k1`, gzip marqué dans le clair ; `normCode` plie NFKC + chiffres arabes/urdu, `codeBits` ne compte que ce qu'un clavier de téléphone tape, `deriveMs` mesure un tour réel sur **ce** poste, `sealFile` / `tokenFromFile` pour la clé USB |
| `src/core/qr.js` | **QR vectoriel sans dépendance** : encodeur octet, niveau L, versions 1–40, choix de masque par pénalité, sortie `<svg>` à un seul `<path>` |
| `src/core/qrread.js` | **QR lu à l'envers, sans dépendance** : binarisation locale, motifs de repérage en signature 1:1:3:1:1, homographie reprise de `photo.js`, vote 5 points par module, Reed–Solomon GF(256) (Berlekamp–Massey + Chien + Forney), le bandeau de format servant d'oracle pour classer les coins |
| `src/core/kit.js` | **stock de ferrures par appareil** (`dawaleeb:kit`) : besoin du devis vs ce que l'atelier possède, clé `slide:50` par longueur, déduction à la livraison |
| `src/core/pool.js` | **bibliothèque de chutes partagée** (`dawaleeb:pool`) : lecture/écriture nettoyées, fusion `mergeStock()` des chutes de même matière et dimensions |
| `src/core/photo.js` | **mesure d'une chute en photo** : homographie DLT sur les 4 coins d'une feuille A4, les 4 coins de la chute donnent longueur × largeur en cm (arrondi au demi-cm) |
| `src/core/scan.js` | **journal de comptage, pur et sans DOM** : `parseLabel()` (payload ASCII `DLW1|…`, `SX` = hors-plan), `ledger()` / `recordScan()` / `forgetScan()` sur `meta.scans` clé par clé, `scanProgress()` et `nextUnscanned()` pour la carte, `resolveScan()` qui rend le verdict (ok / again / seen / foreign / other-job / unknown), `scanCsv()` |
| `src/core/scanner.js` | **la caméra de ce comptage** : `BarcodeDetector` quand le poste l'a, sinon `qrread.js` sur l'image réduite du canvas ; passe bon marché par frame + passe fin une frame sur douze, dédup 4 s, `fromFile()` pour la photo, repli `capture="environment"` |
| `src/core/clients.js` | **carnet clients** (`dawaleeb:clients`) : identité par **nom normalisé**, jamais par téléphone, stats `jobs` / `lastRef` lues sur les devis enregistrés, `nextRef()` pour `DEV-AAAA-NNN` |
| `src/core/export.js` | **sorties papier** : `downloadCsv` (point-virgule + BOM), et un document par impression — `printPage` / `printDevis` / `printWeek` / `printLabels` posent une classe `print-*` sur `<body>` pour que seule la fiche visée sorte |
| `src/core/week.js` | **plan de coupe de la semaine** : `weekPlan()` met en commun les pièces de plusieurs devis **par matériau**, `weekSheets()` donne les plateaux à poser sur la table, `weekCsv()` l'ordre d'achat |
| `src/core/bench.js` | **la semaine sur le mur** (`src/main.js` → وضع الورشة) : `benchBoards()` une ligne par plateau physique dans l'ordre de la scie, `benchSig()` la signature qui tue les ✓ périmés, `benchStats()`/`benchJobs()`/`benchBiggest()` les compteurs, `benchFit()`/`benchLabel()` la cote qui tient dans la pièce — **vue de `weekPlan()`, jamais un second nest** |
| `src/core/labels.js` | **planche d'étiquettes** : `labelRows()` une ligne par pièce (repère, devis, matière, position sur le plateau, rotation), `labelSheetHtml()` 15 autocollants 62 × 40 mm par A4, chacun avec son QR |
| `src/core/png.js` | **SVG → PNG** : `prepareSvg()` répare le `xmlns` et les tailles portées par le CSS, `pngFromSvg()` rasterise sur un canvas à l'échelle demandée |
| `src/core/backup.js` | **ZIP sans dépendance** : en-têtes locaux + répertoire central + EOCD écrits à la main, CRC-32 table, noms UTF-8 — `collectBackup()` / `readBackup()` / `applyBackup()` |

### Le format sauvegardé · إصدار الملف

`src/core/model.js` exporte `SCHEMA` (3 aujourd'hui) : chaque projet enregistré porte la forme qui l'a
écrit, et `hydrate()` ramène n'importe quel fichier à cette forme. C'est le seul point de passage —
reprise automatique, ouverture du carnet, duplication, import JSON, lien `#p=` et plan de la semaine.
Trois règles, tenues par `tests/schema.test.js` :

- un brouillon **sans tampon** est reconstruit à partir des clés encore vivantes (`global.panel` /
  `global.back` deviennent des panneaux du catalogue, le `materials.slide.mad` à chiffres unique est la
  glisse de 50 cm, `room`, `view` et les prix manquants viennent des défauts), puis il repart stampé ;
- un fichier **plus récent que le build** s'ouvre quand même : les clés inconnues sont gardées, jamais
  effacées, seul le tampon revient à `SCHEMA` — un devis ne se perd pas parce qu'il a été enregistré sur
  le poste du voisin ;
- `view.quality` se déduit de l'ancien `shade` **seulement** quand l'enregistrement n'a pas de `quality`,
  sinon un dessin resté en trait plat s'ouvrirait ombré.

Dans l'autre sens : on **enseigne d'abord l'ancienne forme à `hydrate()`**, puis on incrémente `SCHEMA`.
`readBackup()` contrôle le CRC-32 de chaque entrée du ZIP avant de restaurer quoi que ce soit.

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

- **Un trait sous le pixel device n'est plus un trait, c'est une pellicule grise.** Les figures sont
  dessinées en **cm** et ajustées par le CSS (`preserveAspectRatio` = meet), donc la largeur d'un trait
  ne veut rien dire sans l'échelle affichée : à 430 px de large l'axo tient **1,2 px par cm**, et le
  trait nominal de 0,12 cm arrive à **0,14 px device** — l'isométrique perdait ses arêtes sur le
  téléphone du camion, pas sur l'écran de l'atelier. `inkFloor(pxParUnit, dpr)` exprime donc le minimum
  en **pixels device** (0,65 px, plafonné à 1,2 cm pour que l'objet reste un trait et ne devienne pas un
  lavis), et `guardInk()` ne fait que **monter** une largeur, jamais la baisser — idempotent, borné, la
  hiérarchie des épaisseurs intacte. Mesuré dans Chrome sur le cadre téléphone : sur les 150 traits de
  l'axo, **86 relevés à 0,271 et 0 sous le plancher**, encre 128 562 → 142 285 pixels sombres, et rien
  d'autre ne bouge. La même échelle gouverne l'**export PNG** : `scale` vient de px/unit × DPR × 2
  (borné 2–10), soit **4,17 px par px CSS** sur ce cadre — un fichier ne peut plus être plus plat que
  l'écran. Le contrôle est dans `.e2e/smoke.mjs` (il rasterise gardé vs nu et compte l'encre) et les
  deux cadres téléphone de la porte dorée photographient maintenant le **dessin**, pas l'aside.

## التصيير الواقعي · Rendu tracé de lumière

Carte **« تصيير واقعي — تتبع مسار الضوء »** en bas de l'onglet المحرّر. Elle est **purement additive** :
le dessin SVG, la nomenclature, le débit et le devis ne lisent rien de ce code, et un test vérifie
qu'un `build()` + `run()` ne modifie **ni le projet ni la cut list**. Le tracer part du **même**
`buildLayout()` / `doorLeaves()` / `propsFor()` que la planche — une porte à 45° dans le dessin est un
vantail à 45° dans l'image, avec son épaisseur réelle (`board(mat).t`).

- **Le linge est un assemblage, pas un pavé** : une pièce pendue = patère + **silhouette** + corps. La
  silhouette suit **un seul profil** `prof` (`scene.js`) — épaules 0,72 de la largeur, poitrine 1, taille
  `waist`, ourlet `flare` — échantillonné en trois bandes, si bien qu'une chemise ne commence plus jamais
  comme une planche. Chaque bande tombe dans les **colonnes que le tissu lui donne** (`drape`), avancées ou
  enfoncées de ~1 cm et inclinées de quelques degrés : les plis courent **dans la longueur**, parce que
  c'est comme ça que le linge tombe d'une patère. Les step par bande avaient été retirés — ils faisaient
  un quadrillage, c'est-à-dire du lambris, pas une chemise. Le matériau est **tissé** (`fabric` dans
  `trace.js` : diffuse + spéculaire rasant, `silk` ≠ `wool`). Toutes les mesures viennent d'**une seule
  table `CLOTH`** (`props.js`) lue par le tracer **et** par la planche (`sideProfile`, coupes) : la pile
  dessinée et la pile tracée ont le même pli. Sur une tringle les crochets sont espacés de ~13 cm — le
  chevauchement est voulu — et un `fan` alterné enfonce chaque vêtement plus ou moins : deux tons identiques
  côte à côte se lisent comme un seul rideau, ce qu'aucune photo de référence ne montre. Ce `fan` est payé
  sur la place **arrière** (`reach` dans `hangingPrim`) : une boîte tournée déborde sa propre demi-épaisseur,
  et un vêtement qui penche à travers le fond est le même mensonge que la coupe imprimée refuse déjà.
- **Le cadrage « داخل · Intérieur »** (`frameCam` dans `scene.js`, bouton sous les tailles) est une
  **décision de lentille, pas de meuble** : la cible tombe sur la tringle qui porte le plus de cintres — à
  largeur égale, la plus proche du centre, sinon une porte ouverte occuperait la moitié de l'image — un peu
  sous le tube et en avant du fond, à `radius × 1,25` avec un fov de 30°. `sceneOf(..., { frame: 'in' })`
  renvoie **exactement les mêmes primitives** que le cadrage large : un test le fige. Comme les curseurs de
  caméra, le bouton ne relance rien — il marque l'image périmée, et le magasin retape « تصيير » quand le
  crop lui plaît.
- **La pièce tracée** (carte **« الغرفة (سم) »**, éteinte par défaut) : `roomOf()` dans `geometry.js` est la
  **seule** source des murs, lue à la fois par `sceneOf()` et par `plan()`. En 3D elle ferme l'angle regardé
  — fond + retour proche + plafond — et garde les lampes **à l'intérieur** du volume ; sur le plan elle
  n'ajoute que des **souches de mur** à traits de rupture et la cote en mètres (`fmtM` : « 3,60 × 3,40 »).
  Les valeurs sont bornées (`L ≥ déport + caisse + 10`, `D ≥ P + 20`, `H ≥ caisse`, cloison 4…40 cm) et la
  nomenclature ne bouge **pas** : un test fige la cut list avant/après. Éteinte, la planche sort comme avant.
- **Elle se dessine à la souris** : `roomEditor()` est la même pièce vue de dessus, avec trois poignées —
  le caisson déplace le **déport**, le mur droit tire **L**, le seuil tire **D** — chacune focalisable
  (`tabindex`) et sensible aux flèches (1 cm, 10 avec Maj). Le glisser n'appelle **pas** `render()` —
  l'élément disparaîtrait sous le curseur — il réécrit la figure et les champs, et la planche se repeint au
  `pointerup`. Vérifié dans un Chrome réel (`.e2e/smoke.mjs`) : déport **40 → 93** cm au glisser, mur
  **360 → 665**, retour à **83** à la flèche Maj, la cote du plan suit, et éteinte la planche redevient l'ancienne.
- **Quatre tailles** (`RENDER_SIZES`) : **مسودة** 420 × 280 · 8 éch./px, **معاينة** 640 × 430 · 20,
  **صورة نهائية** 960 × 640 · 48, **4K نهائية** 3840 × 2160 · 12. Le noyau coûte ~5 µs par
  pixel-échantillon mesurés sous `node` sur le portable de l'atelier : la مسودة sort en ~5 s, la معاينة ≈ 30 s,
  l'image finale ≈ 3–4 min **en tâche de fond**, et le 4K ≈ 65 s par balayage, donc **12–14 min**.
  Chrome tient ~1,5 µs (le tracé part du même code, dans le worker) : la même مسودة y sort en **1,9 s**,
  mesurée par le smoke.
  Le 4K n'achète **pas** cent échantillons de plus : à 8,3 Mpx, dix suffisent et le reste du grain est
  nettoyé par l'anti-bruit — même image, des secondes au lieu d'une heure. Rebonds : 2 en مسودة,
  3 ailleurs (`prepare()`).
- **La tranche est en pixels, pas en bandes.** Une bande valait un quatorzième de la hauteur, soit
  **3 s de tracé** à 3840 px : l'onglet ne répondait plus entre deux tranches et le magasin croyait à
  un plantage. `tick(budgetMs)` découpe maintenant `budget × ~190 px` par passe — une ligne à 4K — et
  la page garde la main. Un test le fige (« a 4K tick stays inside its budget »).
- **Le matériau est un BSDF, pas trois courbes ajustées à l'œil.** `trace.js` évalue un mélange
  diffuse + GGX + vernis avec **Fresnel-Schlick et le terme d'ombrage de Smith**, et le même lobe
  sert à la fois à l'évaluation et à la densité de probabilité : les poids (`pDiff/pSpec/pCoat`) sont
  partagés entre `bsdfEval` et l'échantillonnage, sinon le estimateur est biaisé et laque et métal
  brillent faux. Les lobes spéculaires partent du **VNDF** (`sampleVndf`), l'aire lumineuse est payée
  par **NEE + MIS** entre l'échantillon de la lampe et celui du lobe, et le diffuse par demi-sphère
  cosinus. Une seule exception assumée : la capture de rugosité d'aire (Turquin) — un softbox 60 × 80
  fait ~0,04 sr vu de la façade, et un GGX poli à `rough` 0,16 le réfléchit en rasoir que deux
  échantillons ne trouvent jamais. Le NEE élargit donc α de l'angle solide de l'émetteur, **pour cette
  évaluation seulement** ; le rebond garde le vrai α.
- **Calibrage de la lumière.** L'ancien renderer utilisait un lobe de Lambert **non normalisé** avec un
  gain de 0,32 ; passer au `/π` physique éteignait la pièce (mean 117, plus aucune ombre portée).
  `prepare()` rend donc `k = π × 0,42` aux couleurs d'émetteur, et `scene.js` autorise `power` en
  irradiance reçue (`lux × (d² + aire/2) / aire`) : la distance se compense par construction, une lampe
  qu'on recule n'éteint pas le meuble.
- **Un rayon diffus ne regarde pas une lampe.** Le NEE a déjà payé la lumière qui arrive sur cette
  face ; un rebond diffus qui tombe sur le softbox mesure un second trajet que personne ne voit, payé
  d'un pic ~5 × la moyenne — c'était le sel-et-poivre sur les façades mates (grain de mur 1,574).
  Seul un rayon **spéculaire** garde le droit de voir un émetteur : c'est le reflet du bandeau sur une
  arête de chant, et sa densité est assez haute pour que le poids reste proche de 1.
- **Le budget est par pixel, pas par image.** `qmc.js` donne un stream (0,2)-Cranley-Palmer + scramble
  + permutation de Owen (une seule table de 256 octets) pour que les passes soient corrélées ;
  `sampleBand` tient `means`/`varSum`/`counts`/`done` et retire un pixel dès qu'il est stable après
  12 échantillons. Un plan de mur converge en ~14 passes, une arête de chant garde ses 48. **Ce que ça
  change :** le grain mesuré de l'image finale tombe de 0,46 à 0,22 à 48 éch./px pour le même temps
  (~4 min), et le mur passe de 0,217 à 0,126 — sans que les poignées disparaissent, ce que la version
  non guidée faisait.
- **La roulette russe a été mesurée, puis abandonnée.** Couper un rayon par probabilité de survie
  (p = luminance du throughput, plancher, repondération 1/p) est **sans biais** et ne coûte rien en
  mémoire — mais ici ça ne rapporte rien : à 24 éch./px le temps ne bouge pas (60,9 s / 61,3 s / 58,7 s
  sur trois passes, soit 0–4 % dans le bruit du portable), et le grain haute fréquence monte de
  **4,822 à 5,153** dès qu'on survit moins longtemps. Or `prepare()` s'arrête à **3 rebonds** : c'est
  exactement à cette profondeur que les rays meurent, donc le gain serait payé en pixels qui divergent
  plus tôt. Le code est retiré plutôt que gardé éteint — une option par défaut à faux est une dette.
- **La finition photographique** (linear, avant le tonemap) : trois cases sous les tailles —
  **grisées sur مسودة و معاينة** : une taille rapide reste brute, une case peut donc *retirer* une
  passe, jamais l'imposer (laissé « توهّج » coché sur une مسودة, le bright-pass étalait chaque pic de
  grain sur ses voisins et le draft revenait en brouillard — mean 150 au lieu de 122) —
  **عمق ميداني** (mise au point : lentille mince dans `cameraFor`, `aperture` √ distance focale, le
  linge net et le fond doux — fermée d'office sous 640 px, où le disque de flou fait 2 px et se lit
  comme du bruit), **توهّج** (`bloom` : passe-haut sur la luminance, flou séparable, remise à l'échelle
  — une cellule basse résolution est une **moyenne**, pas une somme, sinon la frange vaut 64 × son
  énergie), **تنعيم الحبيبات** (`denoise` : bilatéral joint **guidé par le G-buffer**, à la àrous, pyramide
  `1<<i` : la normale d'ombrage, la distance à l'œil **et l'albédo** du premier impact, moyenne sur les
  échantillons de chaque pixel. La luminance seule ne peut pas distinguer un chant de 2 mm d'un pic GGX —
  les deux changent la valeur de la même manière — et elle ne peut pas davantage séparer une poignée
  métallique sombre de la planche claire qu'elle couvre : les deux faces pointent vers la caméra et sont à
  quelques centimètres, donc seul l'albédo les sépare. Sans lui, la fenêtre élargie par la variance
  absorbait la poignée dans la porte et le métal partait en barre grise), et sur l'étiquette **4K** —
  8,3 Mpx, pas de livres adaptatifs, donc pas de normale ni de profondeur — l'albédo seul est capturé sur
  une grille **2 × 2** : 25 Mo au lieu de 99, et la fenêtre de luminance passe à 0,2 parce qu'un cadre à
  12 échantillons rejette presque tous ses voisins à 0,055 (le mur et le sol restaient granuleux au 1:1).
  Aller plus loin en floutant une copie quart-résolution — le vrai pyramid àrous — a été **mesuré puis
  abandonné** : sur une rainure de 4 px ça nettoyait moins que la fenêtre élargie, et ça la remplissait
  cinq fois. Un guide moyenné ne peut plus protéger ce qu'il ne voit plus, **précédé de `clampFireflies`** :
  un rayon qui regarde la bande LED en entier y dépose vingt fois l'énergie de son voisin, et un
  bilatéral *protège* ce genre de discontinuité — l'épi isolé ressort du 4K en point blanc. Le clamp ne
  touche un pixel que si son anneau est plat, ce qui laisse la trame du rotin intacte. **Ne pas monter
  `edge` pour gagner du temps** : mesuré sur la même image, 0.055 → 0.12 écrase le grain (écart
  haute-fréquence 5,8 → 1,4) et efface la vannerie avec ; ce sont les échantillons qui achètent la
  texture, le filtre ne fait que la lisser. S'y ajoutent, sans case : le
  micro-relief procédural (`bumpNormal` — la normale géométrique reste seule responsable des ombres, la
  normale tramée ne fait que courber la lumière), le **vernis** des panneaux laqués (lobe Schlick),
  les cernes de placage et les pores du bois, et un vignettage doux. Les deux tailles rapides restent
  **brutes** : une مسودة doit montrer la géométrie exactement telle qu'elle est.
- **L'épi est tranché à l'échantillon, plus seulement au filtre** : `capSample()` plafonne la luminance de
  chaque échantillon avant qu'il rejoigne la somme, à `0,42 + 2,4 ×` la moyenne **de ce pixel** (1,9 au
  premier échantillon, faute de moyenne). Un seuil absolu aurait raboté une face réellement éclairée ; le
  rapport à la moyenne de la cellule ne voit que ce qui dépasse son voisinage, et le facteur est commun
  aux trois canaux pour ne pas déplacer la teinte. Coût : zéro mémoire de plus — `accum` tient déjà la
  somme — et une comparaison dans le même processus, même graine : écart maximal **44 → 27** niveaux sur
  8 bits en معاينة 20 éch./px, **57 → 35** en مسودة, luminance moyenne **−0,01 %**, 0,38 % des pixels
  touchés. Sur les 1:1 des huit points les plus modifiés, poignées, joints et chant oblique sont
  **superposables** et l'écart-type local ne bouge pas de plus de 0,1 (15,08 → 15,07) : ce qui part est un
  point blanc isolé, pas la matière. `opts.clamp:false` laisse le passage désactivable, c'est ce qui a servi
  à mesurer les deux moitiés de l'A/B.
- **Ce que l'œil lit dans un dressing** : chaque façade de tiroir reçoit une **poignée métallique** sur
  deux pieds (quatre petites faces qui accrochent le bandeau et portent l'ombre sur le foil), le panier
  est en **rotin** (`wicker` : chaîne/trame serrée, anses pincées dans les flancs, bouche sombre avec le
  linge dedans) et non plus en laine, la boîte de réserve fermée a sa **fente de couvercle** et son
  **étiquette** de papier, la pile de linge plié se termine par une **couronne** retournée, et une
  chaussure a une **semelle** de caoutchouc plus sombre que son tige de cuir.
- **Le tracer court dans un worker, la page reste l'atelier** : `createRender()`
  (`src/core/render-client.js`) envoie `build` / `run` / `stop` / `png` à
  `src/core/render.worker.js`, qui tient **le même** `createRender3d` sur un `OffscreenCanvas`. Pas un
  second moteur, donc pas une seconde image : après la bascule, les onze captures de référence sont
  revenues à **0 px d'écart** (11/11). Ce que ça achète est mesuré dans le smoke, pas affirmé : une
  مسودة de **1,9 s** ne coûte plus que **0,01 s** de script au fil principal (**0 %**) — le curseur,
  les cotes et la menuiserie répondent pendant que la douche tombe. Le prix est payé une seule fois :
  le tracer est **dupliqué** dans le bundle (le worker en veut une copie, le repli en veut une autre),
  d'où 254,6 → **322 ko** de JS et **339 ko** pour le fichier unique.
- **Pas de WASM, et c'est écrit tel quel** : la clause du plan dit « OffscreenCanvas/WASM », et c'est la
  moitié *OffscreenCanvas* qui est tenue. Le tracer est déjà du JS à tableaux plats que `vite` emballe
  sans outil externe ; le passer en WASM ajouterait une chaîne de compilation — donc un pas de build que
  personne n'a sur le poste de l'atelier — pour un gain non mesuré, alors que ce qui coûtait vraiment
  était le fil principal bloqué, et que le worker le paie déjà.
- **Un worker classique en blob URL, et c'est tout** : Vite avec `?worker&inline` produit la seule forme
  que Chrome accepte en `file://` — un *module* worker en blob y est refusé, et la livraison
  double-cliquée sur clé USB n'est pas un repli. `.e2e/offline.mjs` (`npm run offline`, **10 contrôles**,
  job `offline` du CI) ouvre `dist-offline/index.html` **sans serveur** et vérifie que c'est bien le
  worker qui trace (0 % de script page) avant de rendre un PNG — et qu'une étiquette tapée dans le
  champ de comptage y reçoit encore une réponse, le décodeur n'ayant besoin d'aucune origine.
- **Une frame est un `ImageBitmap` transféré, pas un encode** : `transferToImageBitmap()` rend la surface
  et laisse l'accumulateur sur place; sinon chaque repaint 4K fait traverser le bord de fils **33 Mo** de
  pixels. Le PNG part en `Blob` parce que `toDataURL` appartient à un canvas que la page ne voit plus.
  Piège figé par test : un objet transféré doit **aussi** être une propriété du message — la liste de
  transfert seule livre `undefined`, et la carte reste un rectangle noir de 300 × 150.
- **Taper une cote coupe le rendu en cours** : `rdSig()` — cotes globales, pièce, modules, matières,
  **jamais** la caméra, la lampe ni le cadre — est comparé dans `render()` ; différent pendant un run,
  `rd3.stop()`, et la puce garde «التصميم تبدّل — أعد التصيير». Un 4K de plusieurs minutes ne se cuit
  donc plus pour un plan jeté, tandis qu'un changement d'onglet ou de langue ne coupe rien. Le dernier
  état arrivé **après** l'annulation n'écrase pas la puce : un pourcentage y publiciterait un travail qui
  n'a plus lieu.
- **Caché ≠ arrêté** : «إيقاف عند إخفاء التبويب» est lu comme *ne rien dessiner que personne ne voit*.
  Le worker **continue de tracer** (c'est précisément ce qu'un worker achète : une مسودة lancée avant un
  onglet oublié finit quand même), mais **aucune frame** ne part tant que la page est masquée et **une**
  est forcée au retour. Les redemandes de repaint — la carte reconstruit son canvas à chaque frappe — se
  replient sur un seul timer de **50 ms**.
- **La carte rendue doit le canvas *tout de suite*, pas à la fin** : `rdRun()` attache le nœud, puis son
  propre `render()` le remplace par un neuf. Si le re-attachement attend une première frame (`accum`),
  chaque bande atterrit sur un nœud détaché : la puce compte «تصيير… 42 %» au-dessus d'une planche vide de
  300 × 150, et l'image n'apparaît qu'à la fin du palier — pour une 4K, des minutes à croire que la machine
  ne dessine rien. `attachRender()` retient donc le nœud **dès que le moteur existe** et ne redemande un
  repaint que s'il y a un accumulateur. Figé par le contrôle «the pane shows the frame while the tracer is
  still gathering it».
- **Sans worker, la carte rend quand même** : constructeur absent ou qui lance ⇒ le moteur tourne dans ce
  fil ; `onerror` ⇒ `terminate()` puis reprise dans ce fil au `build()` suivant. Une page qui ne peut pas
  donner un worker doit pouvoir presser تصيير. `tests/renderworker.test.js` (8 tests) tient les deux
  chemins, le repli après un worker qui meurt **en cours de rendu**, et le `png` demandé **avant** tout
  `build`, qui doit répondre un refus — sinon la page garde son slot d'ancrage ouvert et le second clic
  ne fait plus rien.
- **La pompe n'est pas un timer.** Chrome réduit `setTimeout` à ~1 appel/s dès que l'onglet passe en
  arrière-plan : une مسودة y mettait **142 s**. Un `MessageChannel` n'est pas clampé → **6,5 s**, avec
  une tranche de 16 ms quand la page est visible et 140 ms quand elle est cachée.
- **Un 4K qui continue au lieu de recommencer** (`live`/`max` sur le seul barreau **4K نهائية**) : à 12
  éch./px la tranche s'arrête **avant** les passes de finition — `hold()` rend l'accumulateur tel quel,
  somme brute de lumière, et le pompage s'arrête pour rendre la machine à l'atelier. **« تعزيز الدقة »**
  (`extend()`) remonte la cible de douche en douche jusqu'à 48 et reprend le pompage : les nouveaux
  échantillons tombent **sur** les anciens, donc 24 éch./px coûtent le temps de 24, pas celui de 36.
  Le plafond est là parce qu'un onglet oublié ne doit pas cuire le portable tout l'après-midi, et
  `pausedAt` décale `t0` pour que l'ETA d'une image reprise ne compte pas l'appel téléphonique comme un
  rendu lent. **Reprendre oblige aussi à rouvrir les livres adaptatifs** : `sampleBand` saute tout pixel
  dont `counts ≥ maxSamples` ou dont `done` est posé, donc monter la cible sans toucher aux deux ne
  traçait **rien** — mesuré sur un barreau 4K assez petit pour porter les livres, l'image « continuée »
  revenait identique octet pour octet. `extend()` remplit donc `maxSamples` du nouveau budget et efface
  `done`, et le test tient les deux. Les passes photographiques courent à l'export **PNG ↓** (ou au plafond atteint) : le fichier
  porte le même halo et le même dégrainage qu'une «نهائية», et une image encore en cours n'est jamais
  arrêtée par un export. Un 4K coupé par **« إيقاف »** reprend au même endroit — l'accumulateur est intact.
  Les tailles rapides ne changent pas de comportement — elles finissent comme avant et le bouton reste grisé.
- **Lumière** : trois ambiances `LAMPS` — **أتيليه · Studio**, **نهار · Jour**, **ليلي · Nuit** — plus la
  case **إضاءة داخلية** (bandeaux LED des colonnes ouvertes, balisées `'strip'`, émissives seulement
  quand le vantail est ouvert). Chaque rect est **visé** sur la caisse par `aim()`, et sa puissance est
  normalisée par la distance et l'aire pour que `power` lise l'irradiance reçue sur les faces avant ;
  le softbox est placé **au-dessus** du meuble (à hauteur d'œil il frôle les faces et laisse le dessus
  noir) et un panneau de plafond (`'wash'`) pose la flaque derrière l'armoire qui dit « il y a une pièce ».
- **Caméra** : azimut −52…52°, élévation 3…40°, cadrage automatique sur la caisse, ratio suivi par la
  taille choisie. L'export **PNG ↓** vient du canvas (`toDataURL`), pas du SVG.
- **Péremption** : `rdSig()` hache les cotes globales et, par module, `w/open/doors/mat/rows`. Dès que le
  hash bouge la pastille dit **« التصميم تبدّل — أعد التصيير »** ; les curseurs de caméra disent
  **« الزاوية تبدّلت — أعد التصيير »** (l'image reste valide, elle est juste cadrée ailleurs), et les trois
  cases de finition disent **« العوامل تبدّلت — أعد التصيير »** — une frame déjà lancée garde le look sous
  lequel elle est née. Le curseur
  d'ouverture de porte passe par un chemin rapide qui ne re-rend pas la page : il réécrit donc la
  pastille lui-même, sinon la photo reste celle d'un placard qui n'existe plus. La pastille porte aussi
  l'**ETA** (`eta()`, calculé sur les balayages réellement finis) : « تصيير… 46% · باقي 6min 12s ».
- **Ce qui valide le noyau** (`tests/render3d.test.js`, `tests/renderfinish.test.js`) : un
  **référence indépendante** — chaque OBB
  découpé en 12 triangles et résolu par Möller–Trumbore — confrontée à `intersect` / `occluded` sur
  210 rayons ; un faux contexte 2D pour vérifier que les pixels arrivent bien dans `ImageData.data` ;
  un test de **couverture des bandes** (le ratio de luminosité ligne 2 / ligne band+2 doit rester entre
  0,7 et 1,4) qui échoue à 0,17 sur le vieux planning ; et le contrôle que chaque primitive est une
  vraie pièce avec la bonne épaisseur. `renderfinish.test.js` tient le reste : **zéro pixel NaN** sur une
  frame complète (un `mat.coat` absent sur une poignée métallique faisait `undefined × 0.14 = NaN`, qu'un
  filtre propageait ensuite à toute l'image — la moitié d'une 4K était partie en noir sans une seule
  erreur levée), l'équivalence `paintAccum` avec et sans diviseur, l'anti-bruit qui écrase le grain **et
  garde le bord**, le clamp d'épis — un point blanc isolé sur panneau plat disparaît, une feature d'un
  pixel de large (le chant) garde sa valeur au bit près, et le fond plat ne bouge pas —, et le plafond à
  l'échantillon — un épi ramené sous le plafond relatif, une vraie haute lumière qui passe intacte, une
  teinte qui ne dérive pas, et `clamp:false` qui rouvre exactement le vieux chemin —, le halo qui
  reste une frange, la lentille, `bumpNormal` qui ne retourne jamais une face, le vernis réservé au
  laqué, la tranche 4K qui tient son budget, les parties nouvelles (poignées, rotin, étiquette,
  couronne, semelles), et le moteur physique lui-même : le stream QMC se répète et couvre quand même
  l'intervalle, les livres adaptatifs stoppent un pixel posé **sans perdre son compte d'échantillons**,
  `paintAccum` avec compteurs rend l'image exacte de leurs moyennes, l'échantillonneur GGX ne lance
  jamais un rayon sous la surface, et le G-buffer tient quatre cas — un décroché de facette que la
  luminance seule efface, une **objet sombre sur face claire** que seul l'albédo sauve, et une fenêtre de
  variance **non bornée** qui lisse mieux le plan et efface la feature en même temps (le cap est là
  pour que la métrique et l'image soient d'accord), et un **guide quart-résolution** qui protège la rainure
  aussi bien que le guide pixel — vérifié de plus par la planche 960 rendue **octet pour octet identique**
  à celle d'avant : ce qui est validé ne bouge pas quand l'étiquette 4K change.
- **Hors ligne total** : pas d'ouvrier, pas de WASM, pas de texture externe — donc la copie portable
  `file://` (un seul fichier HTML) image aussi bien que le site.

## Le fond miroir · ظهر بالمراية

Le plan §3 demandait une matière pour chaque chose que l'atelier débite. La première est **le miroir
4 mm** (`MIR-4`, `MIR-4-BRZ`), celle qu'un dressing porte au fond du corps, et elle est entrée par la
seule porte qui existait déjà : `MAT_ROLES` filtre le rôle *fond* sur `t ≤ 5`, donc une plaque de 4 mm
s'y propose **sans toucher au modèle, au schéma ni au projet par défaut** — les onze captures dorées
ont tenu à 0 px avant même d'ajouter la douzième.

- **C'est un métal, pas une couleur.** `materialOf()` pose `metal: true`, `rough: 0.03`, `spec: 1`,
  `coat: 0`, `bump: 0`. Le lobe métallique de `bsdfEval` teinte le Fresnel avec l'albédo (l'argent), et
  `pSpec = 1 - pCoat` tue le diffus : un terme diffus gris sur un miroir est un mur. La rugosité à
  0,03 — plus plate qu'une poignée chromée à 0,16 — est ce qui garde le reflet du bandeau LED **une
  ligne** au lieu d'une tache.
- **Le tracé fait le travail, pas le pigment.** `surfaceColor()` pour `kind === 'mirror'` ne peint
  qu'un argent quasi plat avec une dérive de 12 % vers la teinte de frôlement (`vein`, le vert d'une
  glace flottée vue de biais). Ce que l'œil lit comme « miroir » est la lumière que le tracer ramène
  de la pièce à travers le lobe GGX, bounce après bounce.
- **Le dessin SVG a sa propre branche.** `skin()` refuse le `feTurbulence` sur une fréquence `'0 0'`,
  remplace l'intérieur sombre (`I`) par le dégradé diagonal `M` — blanc, argent, vert de frôlement,
  argent, puis le dos noirci — et ne fait pas tourner la tuile de 90° : une bande de reflet alignée
  sur les bords du panneau se lit comme une couture. Seule la face **collée au mur** garde `back`, le
  ton terne du film protecteur.
- **Le comptoir voit une plaque, pas un bois** : la pastille du sélecteur est un dégradé à arrêts durs
  (la bande), pas le `repeating-linear-gradient` du veinage, et `faceInk()` range le miroir avec les
  faces claires pour que la cote sur le plan de débit reste à l'encre noire — le `vein` d'un miroir
  est une teinte de reflet, pas une couleur d'impression.
- **Vérifié mesuré, pas à l'œil** : `materialOf({mat:'miro4'})` donne bien les cinq champs ci-dessus ;
  deux frames `draft` de même graine, fond MDF contre fond miroir, diffèrent sur **6,4 % des canaux**
  (22 525 sur 352 800) avec un écart maximal de **5,47** — une lumière spéculaire que le mat ne peut
  pas produire — et la moyenne bascule de 0,1232 à 0,1157, parce qu'une plaque qui réfléchit la pièce
  montre aussi ses parts d'ombre ; `.e2e/smoke.mjs` clique le plot, voit `MIR-4` arriver dans les
  plateaux facturés, puis remet `MDF-3-BLC` et retrouve la facture à la virgule près ; et la planche
  `12-mirror-back` de la porte dorée photographie le résultat.
- **Et jugé sur l'image, pas sur le chiffre** : `Dawaleeb-renders/37-*` garde la paire de même graine et
  même caméra (640 × 430 face au fond, 5,7 % des pixels déplacés, crête 482/765). Le fond MDF y est un
  panneau clair, granuleux, qui renvoie la bande LED en nappe ; le fond miroir est **plus sombre, plus
  lisse, avec un dégradé vertical** — la plaque ne diffuse plus, elle renvoie, et à angle rasant (le
  cadre az 16 d'une 4K) une glace de dressing doit être sombre : c'est la Fresnel, pas un défaut.
- **Le verre a maintenant son rendu.** Un rayon vitré (`VTR-8`, رف زجاجي 8 mm) se choisit **sur la
  rangée**, se débite à 8 mm, se niche sur sa propre feuille et se facture sur la table du comptoir —
  et depuis ce morceau-ci, `trace.js` le **traverse** : la lobe diélectrique est décrite à la fin de la
  section suivante.

## Le rayon vitré · رف زجاجي 8 mm

Le miroir entrait par un rôle ; le verre **n'en a pas**. `MAT_ROLES` filtre par épaisseur — caisse et
porte `15 ≤ t ≤ 19`, fond `t ≤ 5`, tiroir `15|18` — et une vitre de 8 mm ne répond à aucun de ces
intervalles. Plutôt que d'inventer un rôle `glass` et de monter `SCHEMA`, la couture est **un champ de
plus sur la rangée** : `rows[].mat`, vide = « comme la colonne ». `hydrate()` propage `...r`, donc une
ancienne sauvegarde sans la clé se comporte exactement comme avant — `quote(base())` et
`quote(hydrate(JSON.stringify(base())))` sont `deepEqual`, et c'est une assertion.

- **Une couture, trois lecteurs.** `rowBoard(p, mod, r)` dans `geometry.js` est le seul endroit qui décide
  de la matière d'une rangée ; `cutList`, `views.js` (les polygones du dessus de l'axonométrie) et
  `scene.js` (le prim de l'étagère) l'appellent. Si l'un des trois lisait `resolveMat(...,'body')` en
  propre, le devis mentirait sur l'épaisseur pendant que le dessin la montre — c'est arrivé pendant la
  mise au point, la planche ne sortait pas du tout de la verrière.
- **Un verre se débite, il ne se travaille pas.** `edges: {}` → `et: 0` → `panelStats` ne compte **aucun
  mètre linéaire de chant** (le polissage est dans le prix de la feuille) ; `holes: 0` et
  `panelHoles()` filtré par `!isGlass(item.mat)` → le fichier CNC et le DXF de perçage reçoivent **un
  contour seul**, comme la feuille d'un vitrier. Quatre trous ⌀5 de taquets dans une vitre, c'est une
  fissure au premier pull chargé.
- **Le reste suit tout seul** : `isGrained('vitre8') === false` laisse la pièce tourner librement au
  nesting, `nest()` groupe déjà par `pv.mat` (le verre a sa propre feuille sans rien demander),
  `sheetOf()` honore `sheetW/sheetH` — **214 × 305**, le format haut que vend le vitrier, pas le 280 du
  mélaminé — et `faceInk()` range le verre avec les faces claires pour que la cote reste à l'encre noire.
- **Hypothèses de marché, à ajuster par atelier** : float 8 mm, **320 MAD/m² poli**, feuille 214 × 305.
  Une rangée vitrée sur le projet par défaut donne `117,3 × 59 × 8`, `et=0 ml=0 holes=0 grain=null`, et
  une ligne `1 × 6,5 m² · 320 MAD → 2 080 MAD`. ⚠ **C'est une feuille entière** : le vitrier vend au
  format, donc vitrer *un seul* rayon consomme 6,5 m² si la chute ne sert pas. C'est le `reuseM2`/`saved`
  de la table du comptoir qui doit le montrer, pas un prix au détail inventé ici.
- **Le dessin SVG a sa branche** : `skin()` peint un dégradé diagonal `G` (reflet, teinte
  de frôlement `#a9cfc4`, dos), refuse le `feTurbulence` sur la fréquence `'0 0'` — le prédicat `wood` est
  écrit **en avant** (`kind === 'wood' || kind === 'stone'`) précisément pour qu'un `kind` nouveau ne
  glisse pas dans le granuleux par défaut — et l'axonométrie pose le dessus d'étagère en
  `fill-opacity="0.4"` : on regarde **à travers**, pas dessus.
- **Vérifié** : `tests/materials.test.js` (« a row can be a pane, and a pane is cut rather than worked »)
  sur les chiffres ci-dessus, et `.e2e/smoke.mjs` sélectionne une rangée shelf dans le navigateur, voit
  `/vitre8` dans le sélecteur, `VTR-8` arriver sur la table du fournisseur, remet vide et retrouve la
  facture au caractère près. **Isolé** : aucun projet par défaut ne porte de vitre, les douze planches
  dorées sont restées à 0 px.

### La lobe dans le tracer · وجهين، IOR 1,5

`trace.js` ne connaissait que diffus, spéculaire et vernis. Le verre ajoute **quatre champs sur la
matière** (`transmit`, `ior`, `f0`, `absorb`) et une loi : un rayon qui entre dans une vitre en ressort.

- **Deux faces, pas une teinte.** À l'entrée, `refractDir()` applique Snell avec η = 1/1,5 ; la paroi
  interne est trouvée par **une descente BVH de plus** — `intersect(...) === hit.i`, si c'est encore la
  même planche c'est bien sa face opposée — puis Snell **en sens inverse** avec η = 1,5. Une plaque à
  faces parallèles rend exactement la direction d'origine : l'étagère ne décale pas la pièce derrière
  elle, ce qu'une « vitre » peinte en semi-transparent ne peut pas faire.
- **Fresnel exacte, pas Schlick.** `fresnelDielectric(ci, ct, n1, n2)` — la forme `(1−cos)⁵` ne dit rien
  de ce qui se passe **à l'intérieur**, et c'est là qu'une vitre fait le plus de verre : au-delà de
  **41,8°** le rayon ne peut plus sortir. La face devient miroir, et le poids de la continuation est
  alors la réflexion `(1−F₁)·1`, non la transmission. C'est la ligne claire qui court au ras d'un plateau
  vitré vu de face.
- **Le vert est une loi, pas une couleur.** `GLASS_ABSORB = [0,16 ; 0,132 ; 0,233]` **par centimètre** de
  trajet réellement parcouru dans la boîte : 8 mm laissent passer ≈ 88 / 90 / 83 %, le bleu part le
  premier, une tranche vue de chant est verte. Beer-Lambert s'applique sur les deux termes, l'interne
  comme l'ombre.
- **Une vitre n'éteint pas la lampe.** `shadowTint()` marche le chemin d'`occluded()` mais s'arrête au
  premier panneau **opaque** et multiplie la lumière par l'absorption (`2·e[axis] / |d·n|`, trois vitres
  maximum). Un plateau vitré continue donc d'éclairer le compartiment du dessous, tamisé ; une planche de
  18 mm le coupe toujours net. Sans ça, une étagère vitrée peignait une ombre rectangulaire sur les
  vêtements du dessous.
- **Toujours tracé, jamais roulette.** Le terme de transmission s'ajoute au rebond spéculaire sans tirer
  de numéro supplémentaire : `pSpec = 1`, `pDiff = 0`, `kenv = 0`, `pCoat = 0` pour une vitre, donc la
  variance du pixel — et le travail du débruiteur — ne change pas. Une étagère qui arrive tachetée est
  pire qu'une étagère qui coûte un chemin de plus.
- **Le coût ne touche que les projets vitrés.** `prepare()` remplit `scene.panes` **seulement si** une
  face transmissive existe, et `crossesPane()` (un `slabHit` par AABB) décide si le rayon d'ombre a le
  droit de faire la descente coûteuse. Sans verre, `scene.panes === null` : c'est littéralement l'ancien
  chemin de code. Mesuré sur la même frame 420 × 280 / 8 spp, **+43 %** quand chaque rayon d'ombre
  descendant l'arbre testait les vitres, **+4,5 %** avec le portillon (11,9 s → 12,7 s).
- **La plaque de chant reste un `bdi`.** Une cote `117,3 × 59 × 8` peinte sur une face vitrée en paragraphe
  RTL inverse le `×` comme partout ailleurs ; `guardBidi()` pinne le run, pas la ligne.
- **L'image, pas la métrique.** `38-pane-board-960x640` / `38-pane-glass-960x640` — même projet, même
  caméra (az 22, el 24), même graine 7, tier `final` 48 spp débruitée — et leur couple recadré 1:1
  `38-cmp-pane-crop` (242 × 62 px, le contour exact de la vitre). À gauche la planche : opaque, chant net,
  ombre rectangulaire sur les vêtements du dessous. À droite la vitre : le fond de la niche se voit
  **à travers**, le chant avant est une ligne claire, la pile rouge du bas est visible *sous* la plaque et
  tamisée là où le rayon la traverse, et l'ombre dure est devenue une nappe. 9,4 % des canaux bougent,
  crête 0,261 ; le grain **dans** la vitre tombe de 0,0455 à 0,0317 — une plaque débruitée est plus lisse
  qu'un panneau, pas plus sale. Coût sur la frame livrée : 372 s → 401 s, **+7,7 %**.
- **Vérifié** : `tests/glass.test.js` — les champs de la matière, Snell qui courbe à l'entrée et redresse
  à la sortie (`وجهين`), 41° franchit la face et 50° reste dedans, la courbe de Fresnel 4 % → miroir,
  `shadowTint` qui tamise à travers une vitre et rend `null` contre un flanc, `scene.panes === null` sans
  verre, et la frame finie sans un seul canal non fini. **Isolé** : douze planches dorées toujours à 0 px,
  `npm run offline` 10/10, et le devis ne bouge pas d'un centime — la lobe ne regarde que le tracer.

## مكتبة المواد · Les planches de l'atelier

Le catalogue de `materials.js` est ce que le marché marocain vend tel quel. Un atelier qui achète un panneau
dans une couleur que personne n'a jamais vue chez nous doit quand même le chiffrer — et **toute** la chaîne lit
déjà un seul objet : `resolveMat`, `board`, `sheetOf`, `boardSizes`, `isGrained`, le `skin()` du SVG,
`materialOf()` du tracer. L'extension n'est donc pas un second système qu'il faudrait faire passer chez chaque
lecteur (c'est exactement le défaut qu'a sorti le rang vitré : trois lecteurs, un qui demandait encore la
colonne) ; une matière d'atelier est **fusionnée dans `BOARDS`** au démarrage, et tous les lecteurs la voient
gratuitement. Le fichier est `src/core/library.js`, la carte « مكتبة المواد » est dans l'aside, entre
« المواد » et « النماذج الجاهزة ».

- **Une entrée est validée une fois, avant que quoi que ce soit la lise.** Les couleurs doivent être `#rgb` ou
  `#rrggbb` parce qu'elles atterrissent dans `style="background:…"` et dans des attributs SVG ; `|` est
  supprimé parce que l'autocollant de production est un enregistrement séparé par des pipes ; `<` et `>` sont
  supprimés parce que le nom est peint dans l'interface. Une entrée importée d'un fichier ne peut **pas** écraser
  une planche du catalogue : les clés atelier commencent par `usr-`.
- **Le reste suit tout seul** : `matPrice` prend le MAD/m², `sheetOf` le format de feuille saisi,
  `isGrained` et `isGlass` suivent le `kind`, `faceInk` range la face, la nomenclature affiche le code
  `CST-…`, et le nesting groupe la planche sur sa propre feuille — sans qu'aucun de ces lecteurs sache
  qu'elle est nouvelle.
- **Shop-wide, pas par projet** : `localStorage` sous `dawaleeb:mats:v1`, comme le tampon de TVA et la
  ferrure, plus un export/import JSON. Un vieux devis ouvert sur une machine sans la bibliothèque retombe sur la
  matière par défaut **et le dit** (`missingMats` → la puce rouge de la carte), au lieu de laisser la facture
  changer en silence. `usedBy` empêche de retirer une planche que le devis en cours utilise encore.
- **`MAX_CUSTOM = 24`** : une bibliothèque qui grossit sans plafond finit par noyer le sélecteur de matière du
  rangeau, et le comptoir ne cherche pas une planche dans cinquante lignes.

## استيراد مادة من صورة · la matière photographiée

`src/core/swatch.js`, zéro dépendance, déterministe. Le workflow réel est une photo : le client envoie une
porte, l'atelier photographie l'échantillon chez le fournisseur. `photo.js` mesurait déjà la **géométrie**
d'une image ; voici la moitié couleur — teinte de face, figure ou pas, dans quel sens elle court, et combien elle
brille.

- **Comment ça mesure** : la photo tombe sur une grille fixe 64 × 64 (un 4000 × 3000 de téléphone et une coupe
  300 × 200 doivent être d'accord), les couleurs dominantes sont groupées à 4 bits par canal avec fusion des
  voisines — un veinage ne doit pas devenir six peintures —, l'énergie du gradient en x contre y décide
  « figure » et son sens, les franchissements de zéro de la luminance donnent la **période** des veines, et la
  part de pixels très clairs donne le brillant.
- **Ce que la photo ne peut pas dire, elle ne l'invente pas.** Le prix, l'épaisseur et le format de feuille sont
  des faits commerciaux : la carte les demande. Un miroir et un verre ne sont jamais déduits — l'argenture et la
  transparence sont des comportements, pas des couleurs. Seule l'apparence arrive pré-remplie.
- **Le centre 60 % seulement**, parce qu'un échantillon se photographie avec une main dans le champ, un bord de
  table derrière et souvent l'ombre du photographe dans un coin.
- **Deux bugs trouvés en écrivant les tests.** Une planche découpée sur fond transparent (le PNG d'un
  catalogue) comptait ses cellules vides comme du noir et vendait une planche sombre que personne n'avait
  photographiée : les cellules vides sont maintenant masquées et **ignorées** de la palette, du contraste et du
  comptage des veines, au lieu de recevoir une couleur inventée. Et `makeBoard` écrasait la période mesurée par
  le `0.021 0.13` du chêne builtin — c'est-à-dire jetait la seule raison d'analyser une image ; un `freq` et un
  `oct` plausibles passent désormais, miroir et verre gardant `0 0` de force.
- **Vérifié** : `tests/swatch.test.js` (11) — face peinte → `solid` sans fréquence, veines verticales →
  `wood` + période ≈ 8 px + note du sens, veines horizontales → même genre autre note, grain fin monte plus haut
  en fréquence que grain large, mouchetis sans direction → `stone`, brillance qui se lit sur le laqué, miroir
  jamais inventé, photo entièrement transparente refusée, déterminisme et invariance d'échelle, et le grain mesuré
  qui traverse `makeBoard` → `BOARDS` → `writeLibrary` → `reloadLibrary` sans perte. Côté interface,
  `.e2e/smoke.mjs` photographie un échantillon synthétique 420 × 300 (veines verticales, lampe décentrée,
  bruit) par le vrai `<input type=file>` et vérifie que la planche arrive, que le sélecteur de rangée l'offre,
  qu'elle est stockée, et qu'elle disparaît du picker et du disque quand on la retire.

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
  une feuille (A4, A3 ou A2) contre la chute, on photographie, puis on tape les 4 coins de la feuille et
  les 4 coins de la chute. `measureOffcut()` résout l'homographie image → centimètres (DLT 8×8) sur le quad
  de la feuille, ordonne les coins, rejette croix / points alignés / quadrilatère non rectangulaire /
  valeur hors des bornes du mode, et arrondit au demi-cm. Les longueurs restent modifiables à la main
  avant « + Au stock », et le quad qui occupe moins de 2 % du cadre affiche un avertissement de
  confiance. Les points sont gardés en fractions de l'image : pivoter le téléphone ne les décale pas.
  **La suite — modes, correction de lentille, façade devenue projet — est détaillée plus bas
  (Mesurer en photo).**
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

## Au comptoir · الزبناء، الدفعة، والنسخة

- **Le carnet est tenu par le nom, pas par le numéro.** `nkey()` normalise (minuscule, sans accents
  inutiles, espaces repliés) et **deux clients peuvent partager le même téléphone** : un frère et une
  sœur, deux collègues, un foyer avec une ligne fixe. Fusionner sur le numéro renommerait donc un
  chantier chez le mauvais payeur. Un nom inconnu sur un numéro déjà inscrit **crée une ligne** et
  la pastille prévient « ⚠ نفس هاتف « سمير بناني» » : l'atelier tranche, l'application ne devine pas.
- **`meta.phone` reste le téléphone de l'atelier** (il s'imprime en tête du devis, avec `meta.shop` et
  `meta.city`). Le client a ses propres champs `meta.clientPhone` / `meta.clientCity`, ajoutés par
  `hydrate()` aux anciens fichiers — sinon le n° de la menuiserie partait dans le carnet comme étant
  celui du zbon.
- **Travail = un devis = une ligne du carnet** : « +Au carnet » (ou « سجّل التقدير ») enregistre le
  projet et pousse le client ; la colonne **الخدمات** affiche `3 devis · DEV-2026-011`, comptée sur les
  projets enregistrés à chaque rendu, jamais stockée. ↩ reprend le client sur le devis ouvert.
- **Numérotation `DEV-AAAA-NNN`** (`nextRef()`) : le rang reprend le maximum déjà enregistré dans
  l'année, donc le bouton « DEV-2026-002 » reste juste après une suppression, et deux boutons
  (carte devis, carte planche) montrent le même numéro. Taper un numéro reste libre : la case est un
  champ simple, l'atelier qui a son propre carnet papier l'utilise.
- **Les versements ne touchent pas au prix.** `p.meta.payments` (date, mode, montant, référence) est
  additionné par `invoice(q, {payments})` : **rien d'enregistré → le reste dû suit l'acompte %**,
  exactement comme avant (test dédié) ; **au moins un versement → `reste = TTC − payé`**, et un trop-perçu
  s'affiche en négatif plutôt que d'être masqué. Le mode suit la caisse : **كاش / شيك / تحويل / بطاقة**
  (`PAY_MODES`), et la ligne « مسجّل: MAD 10 000 » rappelle au client ce qu'il signe. Un remboursement
  est une ligne **négative**, pas une suppression.
- **La sauvegarde ZIP est fabriquée à la main** (`backup.js`, 0 dépendance) : un fichier par magasin
  (`v1` projets, `clients`, `settings`, `kit`, `pool`) + `manifest.json` + `README.txt`, en-têtes,
  répertoire central et EOCD écrits octet par octet avec un **CRC-32** calculé sur chaque payload.
  Le bouton **نسخة احتياطية ZIP ↓** emporte donc projets, carnet, marge, dense, ferrures et chutes ;
  **استرجاع من ZIP** les remet. Un fichier tronqué ou foreign est **refusé avec un message** — la
  CRC attrape un octet retourné, et l'atelier garde ce qu'il avait.
- **Restaurer = recharger tout de suite.** `applyBackup()` écrit sous l'application en cours : si un
  `render()` ou `persist()` se glisse avant `location.reload()`, le projet encore en mémoire écrase le
  `dawaleeb:v1` qui vient d'être restauré. Le message de confirmation voyage donc dans
  `sessionStorage['dawaleeb:restored']` et se lit au démarrage suivant.
- **Imprimer un devis n'imprime pas l'atelier** : `body.print-devis` masque les autres cartes. Les
  cartes sont des **petits-enfants** de `<section>` (l'onglet renvoie un `<div>` intermédiaire), donc
  le sélecteur est descendant — un `section > .card` ne matchait rien et la planche entière sortait.

## Les trois offres · ثلاث فرضات للثمن

Onglet **الإنتاج** → carte **ثلاث فرضات للثمن (A/B/C)** (« Trois offres de prix »). Le client qui entend
un seul chiffre négocie ce chiffre ; le client qui en entend trois choisit un **niveau**. La carte donne
donc le même plan, aux mêmes cotes, à trois grades d'équipement.

- **Ce qui bouge, et seulement ça** : le panneau de chaque rôle (carcasse, portes, caisses de tiroir,
  fond), le **sens du qualificatif** reste le même — 18 mm reste 18 mm ; les bandes PVC par nature de
  pièce ; la **charnière** (standard en A, fermeture douce en C) ; et la **marge** de l'atelier, de
  −5 à +5 points. Aucune cote, aucune porte, aucun rang ne bouge : `tests/scenario.test.js` compare la
  nomenclature des trois tiers ligne à ligne et refuse un tiers qui aurait épaissi la caisse.
- **A = le panneau le moins cher du catalogue à cette épaisseur, C = le plus cher, B = ce que la
  menuiserie a configuré.** Les paliers sont lus sur **les prix de la machine** (`matPrice`, donc la
  carte الأسعار modifiée), pas sur des dirhams gravés dans le code : si l'ammeloqué devient plus cher
  que le mélaminé blanc chez ce fournisseur, il cesse d'être l'offre économique. La carcasse ne prend
  jamais un laqué ni du pin massif (ce sont des finitions de porte), le fond reste dans les 3 mm.
- **Quand il n'y a pas de palier, la carte le dit.** Un 15 mm dont le blanc 15 est déjà le moins cher
  reste en blanc 15 et sort dans la ligne « بلا تبديل : الألواح 15mm » — plutôt que de gonfler le devis
  en changeant d'épaisseur. Le test de ce cas est écrit exprès (`a 15 mm carcass still gets a tier`).
- **Le prix vient du devis, pas d'une seconde calculette.** Chaque tier passe par le même
  `quote()` — feuilles débitées, chutes du stock, chants par bande, ferrures par longueur de glisse —
  donc la colonne B est **identique au dirham près** au devis imprimé (test dédié). Coût 23 ms pour les
  trois planches de nesting sur le projet par défaut, d'où le bouton plutôt qu'un calcul à chaque rendu.
- **Feuille client** : « طباعة للزبون » monte `#printScen` (document autonome, comme l'étiquette et la
  semaine), `@page scen { size: A4 portrait; margin: 12mm }`, un tableau à trois colonnes — panneaux,
  chants, ferrures, main-d'œuvre, pièces/plateaux, **prix client** avec l'écart en MAD et en %, et un
  pied qui rappelle la validité et l'exclusion de la pose. `CSV ↓` donne la même table pour le bureau.
- **Appliquer une offre est un acte ordinaire du projet** : « اعتمد » réécrit les panneaux (global **et**
  les modules qui portent leur propre choix), la charnière et les bandes, marque la feuille comme
  périmée, et **undo** rend la sélection d'origine — vérifié dans Chrome par le smoke, qui lit la
  colonne matière de la nomenclature avant, après l'application, et après le retour en arrière.
- **Une feuille calculée puis modifiée s'affiche avec « الحساب قديم »** : `scenSig()` couvre les cotes,
  les panneaux (global et par module), les bandes, tous les prix, le stock, la largeur de feuille et la
  marge. Un papier signé avec des prix qui ne suivent plus le dessin est une dispute, pas un détail.

## Mesurer en photo · القياس بالصورة

Onglet **الإنتاج** → carte **قياس بالصورة (Mesurer en photo)**. Une chute qui traîne dans l'atelier, une
façade déjà montée chez un client : l'atelier pose une **feuille de papier** à côté, photographiez avec
le téléphone du comptoir, tapez les coins, et la pièce entre dans le stock ou dans un projet avec ses
vraies cotes — sans pied à coulisse et sans installer quoi que ce soit (`src/core/photo.js`,
`measureOffcut`).

- **L'A4 est la règle, pas l'échelle du fichier.** Quatre coins de la feuille + quatre coins de la pièce
  → homographie → les pixels deviennent des centimètres. La feuille est un **choix** — A4, A3 ou A2 — parce
  qu'un atelier a ce qui tombe sous la main, et les trois portent l'échelle aussi bien (`SHEET_SIZES`,
  vérifié sur les trois dans `tests/photo.test.js`).
- **La position est dite, pas devinée.** Une homographie détache la feuille de la caméra mais ne connaît
  pas la gravité : lequel des deux bords récupérés est la hauteur, seul l'atelier le sait. **مسطّح / واقف / واجهة مركّبة**
  (`MODES`) change les mots sur le panneau (الطول·العرض / العلو·العرض / العرض·العلو), les bornes de
  plausibilité (une chute de 40 cm est normale, une armoire de 40 cm non) et la **destination** du nombre :
  l'étagère du stock, ou un projet. Le bouton **⇄** permute les deux bords récupérés si la photo les rend
  à l'envers.
- **Une façade mesurée sur place devient un projet** : « ↦ مشروع جديد » ouvre une armoire aux cotes
  mesurées — `global.L`/`global.H`, une colonne, portes selon la largeur, rangées recalées sur la hauteur
  intérieure — et **`Ctrl+Z` rend l'écran précédent**. Une chute, elle, va au stock avec sa matière.
- **Le bombé de l'objectif se mesure, et c'est un point sur le bord qui le dit.** Un homographie à quatre
  coins avale n'importe quel quadrilatère : **aucun nombre de taps de coins ne peut révéler une lentille**.
  Ce qui la révèle, c'un point **sur** l'arête : le milieu d'un bord de feuille, tapez-le (↷1…↷4,
  facultatif). `fitK` redresse l'image pour un k d'essai, recale une carte sur les coins redressés, et
  chaque tap doit tomber là où cette carte met le milieu physique de son bord. **Un seul tap suffit** pour
  retrouver k à 0,01 près (0,1 / 0,3 / 0,5 / −0,2 dans les tests), quatre le confirment.
  Le débourrage n'est pas l'approximation `r/(1+kρ²)` — fausse de ~1,4 % sur un coin de téléphone — mais la
  résolution Newton de `r_obs = r(1 + k·r²)`, donc `undistort` est l'inverse exact du bombé (à 1e-6 px).
- **Ce qui est refusé plutôt qu'inventé** : moins de 4 points, points alignés, quadrilatère crochu, coin
  tapé 25 cm à côté (le rectangle ne ferme plus → `shape`), feuille minuscule dans le cadre
  (`lowConf`, chiffrée), et surtout **des taps qui ne racontent pas la même lentelle** : un objectif réel ne
  met pas les quatre milieux à quatre endroits différents — `spread > max(2, 2·px)` → aucune correction
  appliquée, la puce le dit, on mesure sans. Un fisheye (k = 4) tombe dans ce cas : le nombre est refusé.

**Limite assumée :** un doigt vaut **un pixel de l'image affichée**. Sur une photo d'écran, le tap est
quantifié, et le bombé à corriger ne vaut souvent qu'1 à 2 px — la correction retrouvée vaut donc ~1 cm sur
60 cm (le smoke le mesure : 76,5 × 53,5 sans correction, **59,5 × 44,5** avec, planche vraie 60 × 45). Le
panneau laisse les deux chiffres éditables : la mesure pose le ordre de grandeur, l'atelier signe le devis.

## Partager scellé · المشاركة المقفّلة

Onglet **التصيير** → carte **مشاركة مقفّرة (Partage scellé)**, ouverte par le bouton **🔒 مقفول** de la
rangée des partages. Un lien de partage ordinaire (`#p=`) porte les cotes du client, la matière et les prix
**en clair** aussi longtemps que le conversation WhatsApp existe. Ici, le projet part **chiffré** et le seul
secret est le mot que l'atelier dit au téléphone.

- **Pas de serveur, donc le chiffré EST le transport.** C'est une règle de l'application : rien ne monte
  nulle part. Deux vecteurs, tous deux hors du serveur — le fragment `#e=…` d'une URL (le navigateur
  n'envoie jamais le fragment) et un fichier texte **`.dlws`** pour la clé USB, l'e-mail joint, ou le poste
  sans réseau. L'enveloppe : `ver · index_de_rond · sel(16) · iv(12) · AES-GCM + tag`, en base64url préfixé
  `k1` — donc un paquet scellé se reconnaît au premier caractère d'un lien ordinaire (`z` / `r`).
- **Le mot de passe n'est pas un mot de passe cloué.** PBKDF2-SHA256, **210 000 tours**, et ce chiffre est un
  **index** dans un barème `[100 000 · 210 000 · 600 000]` tenu par un octet : monter le barème plus tard ne
  orpheline aucun lien déjà envoyé (`reason: 'version'` le dirait au lieu d'ouvrir de travers).
- **La force annoncée est mesurée sur CE poste.** `deriveMs()` chronomètre une vraie ronde une seule fois par
  session, `codeBits()` ne compte que ce qu'un clavier de téléphone tape (chiffres, lettres, quelques
  séparateurs), et la puce traduit les deux en temps de recherche exhaustive. Sur le poste de test,
  « دار ٢٣٤ » vaut **36 bits ≈ 101 ans** ; « 1234 » se lit en minutes. Un téléphone n'est pas un laptop, et
  le chiffre change avec la machine — c'est voulu, pas une promesse.
- **Le mot plié, pas deviné.** NFKC **ne** plie **pas** les chiffres arabes : `normCode` écrit la table
  U+0660–0669 et U+06F0–06F9, plus les espaces. « دار ٢٣٤ » ouvre ce que « دار 234 » a scellé, et l'espace
  qu'un clavier tactile laisse derrière ne casse plus l'ouverture.
- **AES-GCM, et c'est le tag qui répond.** Un mauvais mot et un lien rogné tombent sur le même refus
  déchiré — on ne déchiffre jamais « pour voir ». Les motifs sont gardés distincts (`code`, `format`,
  `version`, `crypto`, `zip`, `plain`) parce qu'au comptoir « الكلمة غالطة » et « الرابط مكسّر » n'envoient
  pas l'appel au même endroit.
- **Rien ne traîne.** Le hash est effacé à l'arrivée (`history.replaceState`, et en `file://` — origine
  opaque, donc rejet — la retombée `location.hash = ''`), le mot n'est écrit ni dans le slot, ni dans la
  caisse, ni dans le ZIP, `snapshot` / `undo` / `redo` / un nouveau projet jettent le dernier lien, et le
  fichier `.dlws` **ne nomme personne** : en-tête bilingue, `v1`, ligne vide, le token. Pas « دولاب الصالون ».
- **Ce que le lien ne peut pas promettre** : pas de révocation, pas d'expiration, pas d'accusé de réception.
  Un mot faux laisse sur la table le projet en cours (vérifié : L 111 reste 111), et le mot fort reste le
  seul mur — le sel et l'IV sont dans l'enveloppe, ils ne protègent pas d'un mot court.

**Chiffres du smoke, pas des estimations :** un projet de test scelle en **1 824** caractères de token
(2 028 pour le fichier entier, gzip avant le chiffrement), le lien fait **1 849** caractères et tient donc
dans un QR (2 953 octets, version 40 niveau L) ; `tests/seal.test.js` vérifie aussi que deux scellés du même
projet diffèrent (sel + IV neufs) et que ni l'un ni l'autre ne contient une chaîne du projet.

## La caisse · النسخ التلقائية

Onglet **الإنتاج** → dernière carte **الحفظ التلقائي (Sauvegarde automatique)**. L'application tient
**deux copies du même projet**, parce qu'elles ne servent pas à la même chose.

- **Le slot** `localStorage['dawaleeb:v1']` est écrit à chaque rendu : c'est lui qui peint l'écran avant le
  premier `await`, et c'est la seule chose qu'une vieille `file://` garantit. Il est **limité à une seule
  version** — un enregistrement raté écrase le bon — et c'est le premier stockage qu'un téléphone reprend.
- **La caisse** `indexedDB: dawaleeb/autosave` (`autosave.js`) porte la clé `live` (l'état en cours) et une
  **échelle de 8 copies datées**, chacune avec `ref`, `nom`, `cotes`, `colonnes`, `octets` et le `sig` du
  dessin. Écriture débouncée à **4 s** derrière le rendu (une cote qu'on traîne repeint cinquante fois par
  seconde, aucune ne mérite un accès disque), une **rangée nouvelle seulement si le dessin a bougé**
  (`designSig()`), espacée de 90 s, et les copies de plus de **14 jours** tombent.
- **`pagehide` et `visibilitychange` forcent une rangée** : c'est exactement la seconde où le dernier
  quart-d'heure de travail n'était pas encore écrit. Enregistrer un devis en fait autant — une commande
  finie mérite sa marche.
- **Trois réponses au démarrage** (`recover()`), et pas une seule règle :
  le slot est **vide** (disque repris, fenêtre privée, cache vidé) → la caisse reprend la main **sans rien
  demander**, et le message dit de quand date la version ; la caisse est **plus récente** que le slot (le
  slot a été refusé, quota) → la copie est **proposée** avec un bouton, parce que l'écran tient peut-être
  la version voulue ; sinon le slot gagne et la carte reste muette.
- **Le `file://` a bien la caisse** — c'est mesuré, pas supposé : `.e2e/offline.mjs` ouvre le fichier
  double-cliqué, lit la puce de la carte et la compare à `indexedDB.open()` dans la même page, et Chrome
  répond **« الخزينة: IndexedDB »**. La copie sur clé USB n'est donc pas un simple débrouillard. Un poste
  qui refuse la base (mode privé Safari) affiche **« الخزينة مرفوضة — كنستعمل localStorage »** et l'échelle
  retombe sur 3 rangées dans `localStorage['dawaleeb:cp']`, projet tronqué si dépassement.
- **Éviction** : la carte montre `navigator.storage.estimate()` (octets pris / quota) et l'état de
  `persisted()`. Tant que ce n'est pas protégé, un bouton **امنعه من الحذف** appelle `persist()` — accordé
  sans dialogue dès que l'application est installée, refusé poliment sinon, et le message le dit.
- **`localStorage` saturé ne jette plus le projet** : `persist()` est entouré, l'échec pose un avertissement
  sur la carte (pas un `flash` — `persist()` tourne *dans* `render()`), et le vault continue d'écrire.
- **Ouvrir une copie est une édition annulable** : `Ctrl+Z` rend l'écran d'après. La carte a aussi
  « خلي نسخة دابا » (rangée forcée), un « × » par marche, et **مسخ السُلّم** qui ne touche **pas** aux
  devis enregistrés — l'échelle et le carnet de commandes sont deux choses distinctes.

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
- **`DXF débit` / `DXF perçage`** — deux dessins **R12 en ASCII, écrits à la main** (`dxf.js`, aucune
  dépendance) : le premier pose chaque plateau de la nomenclature avec ses boards à leur place, la
  boundary du format fournisseur, une **flèche de sens du fil** par pièce grainée et la couche `MEL-18-CHN`
  par matière ; le second aligne les pièces une à une à leur propre origine avec **un cercle par perçage**,
  la couche `TOOL2_D35` portant l'outil et son diamètre. R12 (AC1009) parce que c'est le plus vieux dialecte
  qu'une scie de 1998 et un DAO moderne ouvrent tous les deux : `POLYLINE` / `VERTEX` / `CIRCLE` / `TEXT`,
  pas d'entité post-1997, pas d'UTF-8 (les libellés arabes passent par `ascii()` — la machine garde la
  cote, l'atelier garde le nom). Validé en relisant les deux fichiers avec **ezdxf 1.4.5 : 0 erreur**.
- `JSON` — sauvegarde du projet, transférable entre machines.
- **ZIP de l’atelier entier** — bouton « نسخة احتياطية ZIP ↓ » (carte المشاريع المحفوظة) : projets,
  carnet clients, réglages, ferrures et chutes dans **une archive** nommée `dawaleeb-sauvegarde-AAAA-MM-JJ.zip`,
  lue et réinjectée par « استرجاع من ZIP » (sélectionneur de fichier, aucune dépendance). C’est le
  fichier qu’on garde sur une clé, contrairement au JSON qui ne contient qu’un seul projet.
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
- **Devis client** — fiche imprimable isolée à l’atelier : en-tête atelier (nom, téléphone, ville),
  **ن° `DEV-AAAA-NNN`** avec le bouton du suivant, date, validité, **ligne client (nom + téléphone +
  ville) avec saisie semi-automatique sur le carnet**, nomenclature par poste, **tableau des versements
  (date · moyen · montant · référence)**, TVA %, acompte %, **مدفوع** et **الباقي** en vert, conditions
  et deux cadres de signature. `Imprimer / PDF` sur cette carte ne sort **qu’elle**.
- `Imprimer / PDF` — planche A4 **paysage** vectorielle : élévation avec portes, élévation sans portes,
  coupe **A-A**, plan, avis, **nomenclature par panneau**, perspective, coupe **B-B** et cartouche.
  Chaque figure est signée de l’échelle où elle tombe vraiment sur le papier (1:25 pour l’élévation et
  les deux coupes, 1:15 au plan, 1:20 en perspective) ; chaque coupe a sa propre colonne étroite, sinon
  elle montait à 529 mm et découpait la planche en 12 pages.
- **Les coupes sont lettered où le caisson change** — `cutOffsets()` (dans `geometry.js`) place A-A au
  milieu de la colonne à penderie et B-B au milieu de la colonne à tiroirs ; une armoire d’une seule
  colonne n’a qu’une coupe, et la planche passe alors en ligne à deux colonnes. `hydrate()` appelle
  `cleanSections()` : une vieille sauvegarde avec une seule section garde la place que l’atelier lui
  avait donnée et gagne la seconde **dans une autre colonne** — deux traces dans la même colonne
  dessineraient la même coupe deux fois. `V.cutMarks(state.sections)` est la seule source des lettres.
- **« + » letter une troisième coupe sans gaspiller de papier** — les pastilles `مقطع A / B / C` règlent
  chaque trace au clavier, `cut-add` et `cut-del` ajoutent ou retirent une coupe, **une par colonne**
  jusqu'à quatre : `nextCut()` (`geometry.js`) répond `null` dès que toutes les colonnes sont tracées
  et le bouton se grise (sur un deux colonnes, il est mort d'emblée). `V.heroTracks()` décide du prix :
  la perspective retombe sur la largeur d'élévation — 112 mm, donc **1:25 comme les coupes** — et la
  ligne hero prend B-B **et** C-C, ce qui garde une planche à trois coupes sur **3 pages** ; une
  quatrième (D-D) tombe dans `.figrow.strips` et coûte la page suivante. Le pas de la ligne vient du
  même objet, donc `tests/units.test.js` vérifie la largeur imprimée et non une copie dans le CSS.
- **La coupe montre ce que la scie rencontre** — avec **Contenus** activé, `section()` dessine dans la
  bande étroite le vêtement que la trace coupe (le `rowProps()` le plus proche de l'offset, donc la
  **même graine que l'élévation** — une autre graine, un autre placard), les plis empilés sur le
  plateau, le rouleau du coffre et un profil de chaussure dans la casier. Chaque zone garde son
  étiquette, passée juste sous le plateau du haut : au centre, une manche l'aurait mangée. Le
  `viewBox` de la bande ne bouge pas — 38 mm, 1:25, toujours trois pages — vérifié sur le PDF imprimé.
- **Le plan signe ses coupes en symboles** — `traceMark()` trace le rail trait-pointillé, deux touches
  épaisses là où la scie entre et sort, un chevron qui dit de quel côté on regarde la section, et la
  lettre **une seule fois** dans un cercle au bout d'une tige : deux lettres nues répétaient le titre de
  la bande et se lisaient comme une cote. Quand le plan porte des traces, la cote totale `240,0` recule
  d'un cran (`off: 4`) — un cap posé sur son rail devient un simple tick. La pastille du plan porte la
  **profondeur** (`مسقط أفقي · 60,0 سم`, `fmt(g.P)`), la valeur que la bande CORTE cote déjà en `60,,0` :
  vérifié sur l'image de page du PDF, pas dans le DOM.
- **Largeurs en millimètres, pas en `fr`** — `sheetTab()` pose `--elev/--coupe/--plan/--axo` sur
  `.sheet`, `styles.css` en fait les colonnes des `.figrow`, et `fig()` signe la légende avec le même
  nombre. Un `1fr` ne promet aucune largeur : la légende aurait pu écrire 1:25 pendant que le dessin
  imprimait plus large. À 390 px la planche se fait défiler au lieu de se ré-agencer, sinon les
  légendes ne décriraient plus le papier.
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

## La semaine à l'atelier · قص الأسبوع

Onglet **القص والثمن** (Débit & Devis) → carte **قص الأسبوع (Coupe de la semaine)** : on coche les devis
enregistrés de la semaine et `weekPlan()` recale les mêmes matériaux **tous devis confondus**.

- **Le gain est réel, pas décoratif** : le pied de la table affiche `لوح` (plateaux achetés en lot) à
  côté de `لوحدان` (les mêmes devis découpés séparément) et la colonne `موفر` en MAD. Trois devis
  de test : **18 plateaux au lieu de 22, ≈ 3 014 MAD gardés**. Le format du plateau est choisi à la
  **majorité par matériau** ; si les devis ne sont pas d'accord, la ligne porte un `*` et le note.
- **Chaque pièce garde son devis** : les lignes de plateau portent `DEV-2026-003 · باب ب · 69,7×230,3`,
  donc la pièce se retrouve dans l'appartement qu'elle équipe. Les cotes s'écrivent **avec la virgule**,
  comme sur le dessin — `230.3` à l'atelier se lit dans la mauvaise unité.
- **لائحة الألواح** (bouton طباعة) sort un document de table : une fiche par plateau, deux colonnes de
  pièces numérotées, `89 %` de remplissage, et les chutes marquées `رفضة`. Le document est isolé au
  papier (`body.print-week`) : la maquette ne sort pas avec.
- **Les chutes ne se partagent pas** entre devis : un plateau entamé par le devis A ne finit pas en
  stock pour le devis B de la même semaine. C'est écrit en pied de document, et le compteur ne compte
  que les plateaux **neufs**.
- **Une pièce plus grande que le plateau** n'est pas coupée en silence : elle sort en `overflow`,
  annoncée dans la pastille et dans le flash (« 2 قطعة برّا القيس ») — à débiter ou à coller.
- **Étiquettes** (carte **أستيك القطع · رمز QR**) : `labelRows()` une étiquette par pièce de la planche,
  15 par A4 portrait en **62 × 40 mm**, QR de 22 mm sur 90 caractères maximum —
  `DLW1 | devis | nature | L×l×épaisseur | code panneau | n°/total | plateau S3`.
  « طباعة الأستيك » n'imprime **que** la planche d'étiquettes ; « CSV » donne la même table pour une
  baliseuse. La ligne lisible porte le devis, la pièce, les cotes, le code matière et le plateau.
- **A3** : le sélecteur A4 / A3 de la planche change la **bande dessinée** (l'aire utile passe de
  ~278 mm à ~400 mm) et l'impression via `@page a3sheet { size: A3 landscape }` atteint par
  `page: a3sheet` sur `.sheet` quand `body.print-a3` est posé. Les figures gardent la même place,
  elles sont juste plus grandes — et l'échelle écrite sous chaque figure est recalculée.
- **PNG ↓** (carte de la planche) : la perspective part en `DEV-…-axo.png` (×2, ~500 × 560 px) —
  format que WhatsApp et les groupes clients acceptent, contrairement au SVG.



## وضع الورشة · L'écran au-dessus de la scie

La planche imprimée se lit au bureau ; à la scie on a la main dans la sciure. La carte **قص الأسبوع** porte
donc **🖥 وضع الورشة**, qui prend tout l'écran : **un plateau à la fois**, dessiné à l'échelle — le `viewBox`
est en centimètres, donc un 280 × 207 reste un 280 × 207 sur un mur de 55″ — et **sans ascenseur** (mesuré :
`0 px of scroll`).

- **Ce n'est pas un second calcul.** `src/core/bench.js` est une **vue** de `weekPlan()` et ne renestre rien :
  numéro de plateau, remplissage, pièces et provenance `رفضة` sont ceux de la feuille imprimée, comparés
  ligne à ligne dans le smoke (`1/7 · 280×207 cm in a 306×233 view · 2 pièces · 7 tuiles`).
- **Une cote qui déborde est une cote lue sur la mauvaise pièce.** `benchLabel()` pose la ligne à plat quand
  la pièce la tient, la **tourne le long du chant** quand seule la longueur suffit — une bande de 27,7 cm
  reçoit `4 · 27,7×118,5 ↻` vertical au lieu d'un texte sur sa voisine — et la **supprime** sous 1,6 cm au
  lieu d'écrire illisible. La taille est bornée par le panneau (2,2 → 6,4 cm), jamais par l'écran.
- **Les cotes sont celles du papier** : virgule, entiers secs, `↻` pour la pièce posée contre le fil.
- **Bidi** : « 280×207 » dans un paragraphe arabe est un piège — `×` est un neutre, Chrome rend donc
  « 207×280 », c'est-à-dire le panneau retourné lu comme un fait. Chaque groupe de cotes est isolé (`<bdi>`
  en HTML, `direction:ltr` en SVG) et le smoke le **mesure** aux positions de glyphes :
  `en-tête ltr · 2/2 labels laid left to right`.
- **Les coches meurent avec la semaine.** La progression est indexée sur une signature du plan
  (`fil|devis|plateaux`), pas sur une date : changer la règle du fil ou la sélection change la signature, les
  ✓ repartent à zéro et l'atelier est prévenu. Un ✓ posé sur un plateau qui ne contient plus les mêmes pièces
  est pire que pas de ✓.
- **Ça tient la nuit** : `dawaleeb:bench` en localStorage, repris à l'ouverture. Après un rechargement de
  page, le smoke retrouve **1 plateau coché et l'écran à 2/7** ; le fichier double-cliqué fait la même chose
  (`npm run offline` : `280 cm board · 4 pièces · 8 tuiles · 1 tick stored · 0 px`).
- **Mains libres** : `→` `←` suivent le sens de lecture de la bande (droite à gauche en arabe), `Entrée` ou
  `Espace` cochent, `F` passe en plein écran (si le navigateur refuse, l'atelier entend parler de `F11`),
  `Esc` sort **en gardant les coches**. L'heure est peinte **avec** l'écran et non par le seul minuteur : une
  coche redessine le mur, et une horloge qui repasse à `--:--` à chaque plateau est une horloge qui ment dix
  secondes.

## Cotes dans un texte arabe · الحاجز ثنائي الاتجاه

`×` (U+00D7) est un **neutre** bidi posé entre deux chiffres européens : dans un paragraphe arabe, N2 lui
donne la direction du paragraphe et « 280×207 » sort **« 207×280 »** — le panneau retourné, et l'atelier lit
ça comme un fait. Le piège ne concerne pas que l'écran : il était sur le papier, sur les 34 lignes de la
feuille de coupe et sur la puce « ⌀35×13 » du perçage.

- **Un seul point d'entrée** : `V.guardBidi(html)` (`src/core/views.js`) est appelé aux trois frontières où
  du HTML peint arrive dans le DOM — `render()` pour `#app`, `printDoc()` pour les feuilles, l'éditeur de
  pièce. Pas cinquante sites à oublier, et un `grep guardBidi` suffit à savoir si un nouveau panneau est
  couvert.
- **`<bdi>` et pas U+200E** : le balisage change la mise en page et **aucun caractère**. `textContent`,
  le copier-coller, le CSV et les assertions restent ce que l'app a écrit. Un LRM dans la donnée aurait cassé
  `/3840×2160/` sur une puce et pollué les `dims` comparés par `tests/autosave.test.js`.
- **Les SVG se défendent seuls** : `guardBidi` saute les blocs `<svg>…</svg>` (on ne peut pas y injecter du
  balisage), et les libellés du mur portent `direction:ltr;unicode-bidi:isolate`.
- **Un `<bdi>` écrit à la main isole le groupe qu'on lui donne** : posé sur « القطعة الجاية · الظهر 228×185 ·
  1/1 · لوح1 », il rend le groupe RTL (première lettre forte arabe) et retourne la cote qu'il croyait
  protéger. Il n'isole donc que le groupe de cotes, jamais la ligne.
- **Vérifié à la mesure, pas à l'œil** : `npm run e2e` promène un `Range` sur chaque chiffre de chaque course
  `×` peinte — 43 sur la page devis, 7 sur la nomenclature — et exige qu'elles aillent vers la droite :
  `43 run(s) on the devis page · 7 on the nomenclature · 0 turned`.
- **Contrôle avant de re-semer les captures** : guard désactivé, les 11 cadres tombent à 0 px de la
  référence d'avant (sauf le mur, dont la référence avait déjà le correctif) — donc les six cadres qui
  bougent bougent **uniquement** de l'ordre des chiffres, pas d'un CSS emporté avec.

## Compter les pièces par l'étiquette · مسح الأستيك

Onglet **الإنتاج** → carte **مسح أستيك القطع (Scanner les étiquettes)**. L'objectif est le plus bête du
monde : à la bandeuse et au monteur, « شحال راها معّدات ؟ » doit se répondre sans retourner au bureau.
La planche d'étiquettes est déjà imprimée, chaque pièce porte donc son QR — il ne restait qu'à le lire.

- **Trois chemins, même journal.** La **caméra** (bouton reddish, `getUserMedia` en facing arrière),
  la **photo** (`<input type=file capture="environment">` — la même porte que la mesure de chute), et le
  **champ de code**, qui accepte la boudette : une douchette sans fil est un clavier, elle tape le payload
  et termine par Entrée. Un sticker déchiré, une imprimante qui a mangé une ligne ou un téléphone dont une
  autre app tient la caméra finissent tous dans la même case.
- **Deux lecteurs, une promesse.** Si le moteur connaît `BarcodeDetector` (Chrome mobile et bureau), c'est
  lui qui lit : meilleure correction d'erreurs, symboles plus denses, coût nul pour le fil principal. Sinon
  — Safari, Firefox, la WebView d'un téléphone de caisse — c'est **`src/core/qrread.js`**, écrit ici :
  binarisation par moyenne locale sur image intégrale, motifs de repérage cherchés en signature de runs
  `1:1:3:1:1` confirmée à la verticale, tri des trois coins par angle droit et produit vectoriel, homographie
  DLT **repris de `photo.js`**, vote de 5 points par module, puis Reed–Solomon sur GF(256)
  (Berlekamp–Massey + Chien + Forney). La pastille de la carte dit lequel des deux a lu.
- **Le bandeau de format sert d'oracle.** Les 15 bits du format ne forment que 32 mots valides : la distance
  de Hamming au mot le plus proche se calcule sur une grille hypothétique **sans la décoder**, donc elle sert
  deux fois — une porte d'entrée bon marché sur 10 versions, et la fonction à faire descendre quand il faut
  chercher le quatrième coin (descente grossière → fine, une passe par coin). Les versions sont classées par
  cette distance et seules les **trois meilleures** ont droit à la recherche de coins ; un symbole mal
  éclairé tombe sur la bonne grille avant d'user le budget. La porte accepte jusqu'à **5 bits faux** :
  c'est Reed–Solomon qui juge vraiment, une mauvaise lecture ne peut pas aligner 26 syndromes nuls.
- **Des budgets, pas d'espoir.** 140 ms par frame en direct (une passe bon marché sans recherche de coins,
  la passe fine une frame sur douze), 1 400 ms pour une photo. Mesuré : **2 à 17 ms** sur une étiquette nette,
  **≤ 70 ms** avec rotation. Le budget porte maintenant sur **la détection aussi**, pas seulement sur le
  décodage : une frame de 900 × 900 sans symbole passait 77 % de son temps dans `findFinders`/`cluster` —
  un `runSlices` complet par ligne *et* une colonne par candidat — avant la première case d'une seule grille,
  donc `budget: 300` rendait **4 s** et le téléphone se figeait pendant que l'atelier attendait. Le plafond
  est vérifié par le test, chiffre en main : **314 ms pour 300 demandés** (`qrread.test.js`,
  « a photograph costs milliseconds, and a hopeless one costs a budget »). Le sol de résolution est à
  **~3 px par module** en voisinage immédiat : en dessous, deux modules fusionnent et la signature disparaît.
- **Le journal, c'est `meta.scans`.** La clé est canonique —
  `schema|devis|nature|L|l|épaisseur|code panneau|n/total|plateau` — donc un même code lu trois fois reste
  **une** pièce : le compteur affiche `n` et garde la **première** heure, mais ne marque jamais deux points
  (deux portes identiques ont `3/10` et `4/10`, pas la même ligne). Un refus (`foreign`, payload tronqué,
  `S` absent) **n'écrit rien** : on ne peut pas faire baisser le comptage en photographiant le sticker du
  voisin. Un code qui se lit mais n'appartient pas à ce devis est compté à part et signalé `⚠` dans la pastille.
  `meta` voyageant avec le projet, le comptage survit à l'enregistrement, à l'export JSON et au lien `#p=`.
- **Et le reste de la carte** : barre de progression `done/total`, pastille **القطعة الجاية** (la prochaine
  pièce du plan, avec son plateau) pour scanner dans l'ordre de passage, bouton **+ يدوي** pour la pièce dont
  l'étiquette est illisible, ligne des 5 derniers scans avec **suppression** unitaire,
  **صفّر العدّاد** pour recommencer, et **CSV ↓** (`scanCsv()` : même table, plus `Scanne / Par / Heure /
  Etat` = `OK` / `MANQUE` / `CODE ETRANGER`, point-virgule + BOM comme les autres sorties).

Ce que la lecture ne tient pas, et c'est écrit dans le code : une **forte perspective** (l'étiquette vue à
plat, penchée de 40°) ne donne plus assez de signatures `1:1:3:1:1` — c'est le travail du lecteur natif, et
`scanner.js` commence toujours par le lecteur natif quand le moteur en propose un. Un flou lourd (< 3 px/module) et une étiquette **tournée dans sa
propre marge** — la rotation recoupe les motifs de repérage — sortent `null` : `tests/qrread.test.js` le
mesure et le dit, plutôt que de relâcher la tolérance de la signature. Mesuré justement : l'ouvrir pour les
étiquettes penchées fait passer la série de 19/25 à 3/25 — les faux motifs de chronométrage enterrent les
vrais repères.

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
- **Les trois offres montent et descendent d'un seul cran par épaisseur** : A/C donnent le panneau le
  moins cher et le plus cher **à la cote d'épaisseur déjà choisie**, jamais une gamme voisine (un 18 mm
  ne devient pas 15 mm pour faire baisser le devis). Le classement est fait sur le **prix**, donc une
  offre « économique » peut changer de **couleur** — c'est au magasinier de valider l'aspect avant de
  donner la feuille au client, et « اعتمد » écrit ce panneau dans le projet pour que l'onglet التصيير
  le montre avant l'impression.
- **La caisse n'est pas une sauvegarde** : IndexedDB est **un magasin d'origine et d'appareil**. Vider les
  données de navigation, changer de PC ou passer du poste de l'atelier à la tablette remet l'échelle à zéro
  — seul le **ZIP** (`نسخة احتياطية ZIP ↓`) traverse les machines. Huit rangées sur quatorze jours ne sont
  pas un historique : un devis supprimé de la liste ne revient que par le ZIP. La caisse ne porte pas non
  plus les ferrures, le carnet ni les chutes — `live` est **le projet ouvert**, pas l'atelier.
- Le stock de ferrures vit dans `localStorage['dawaleeb:kit']`, **par navigateur** : il ne voyage ni dans
  le JSON du projet ni dans le lien de partage (ce sont des articles d'atelier, pas une donnée de devis),
  et il n'y a ni historique d'achat ni multi-dépôt.
- **Le carnet non plus ne sort que par le ZIP** : `dawaleeb:clients` est un magasin d'appareil, pas une
  colonne du JSON de projet. Un homonyme réel (deux « محمد » différents) reste **une seule ligne** — la
  clé est le nom, et l'application refuse de deviner ; il faut les distinguer à la saisie
  (« محمد ب. » / « محمد ف. »). Pas d'adresse, de relance ni d'historique de prix par client.
- **Un versement n'est pas rattaché à une facture émise** : le tableau est la caisse du jour (date, mode,
  montant, référence), pas une comptabilité. Il n'y a pas de reçu numéroté, pas de TVA collectée, pas de
  relance à échéance, et un devis supprimé emporte ses montants avec lui (le ZIP reste la seule trace).
- Le ZIP est **méthod 0 (sans compression)** et écrit à la main : ~9 ko pour un atelier de 10 projets,
  lisible par n'importe quel décompresseur, mais il n'est ni chiffré ni signé — il contient les
  téléphones des clients. Il n'y a pas de sauvegarde automatique ni de versioning : un restore remplace
  tout, sans fusion.
- **La mesure en photo vaut ce que vaut un doigt** : le tap est quantifié au pixel de l'image *affichée*
  (le smoke en fait l'épreuve : 59,5 × 44,5 pour une planche vraie de 60 × 45), la correction de lentille
  ne joue que sur 1–2 px, et une chute posée **dans le même plan que la feuille** se lit bien mieux qu'une
  pièce penchée ou relevée — le bombé de perspective d'une pièce couchée n'est pas la lentille, et le
  mode `face` le dit sans le prouver. Aucun chiffre ne part au stock ou au projet sans que les deux cases
  restent modifiables : la photo donne l'ordre de grandeur, l'atelier engage le devis.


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
- **Un paquet scellé ne se rappelle pas** : il n'y a ni révocation, ni expiration, ni trace de lecture —
  personne ne tient la liste de qui détient le lien, parce que personne ne le stocke. La seule défense après
  l'envoi est le mot lui-même, et le fichier comme l'URL se copient : un `.dlws` joint à un e-mail est aussi
  lisible dans dix ans qu'aujourd'hui, si le mot tombe. Le sel et l'IV sont **dans** l'enveloppe (ils doivent
  y être pour que l'ouverture soit possible sans serveur) : ils empêchent deux liens identiques, pas une
  attaque hors ligne sur un mot court.
- Le plan de la semaine reste **un décompte de plateaux, pas un ordre de passage** : il ne regroupe pas
  les coupes identiques (une pièce = un passage de scie, comme au débit d'un seul devis), il ne partage
  **pas les chutes** entre devis, et il choisit le format du plateau à la **majorité par matériau** —
  un devis qui travaille sur un autre format est marqué `*` et ses pièces peuvent sortir hors-format.
  Le nombre est une estimation d'achat, la table se vérifie avant la première coupe.
- Les étiquettes sont dessinées sur **A4 ordinaire au pas de 62 × 40 mm** : sans planche adhésive
  pré-découpée à ce pas, le massicot décale et le QR de 22 mm devient dur à lire. Le payload `DLW1` reste
  **maison** : n'importe quelle application de lecture de QR en montre le texte — champs séparés par `|`,
  ASCII, sans secret — mais seule دواليب s'en sert pour comptabiliser les pièces. La lecture inverse est
  décrite plus haut (Compter les pièces par l'étiquette) et le format peut changer : un ancien stock
  d'étiquettes imprimées y ressort **refusé** (`foreign`), jamais en faux comptage.
- **La caméra est une permission, pas un droit** : `getUserMedia` refuse hors contexte sûr — sur une IP de
  réseau en `http://`, le bouton الكاميرا n'apparaît même pas (`scannerSupport()`). La photographie de
  l'étiquette et la boudette font le même travail sans rien demander, et c'est pour ça qu'ils sont toujours
  là. Le décodeur maison ne lit que les **versions 1–10**, ce qui couvre les 90 caractères des étiquettes
  imprimées, et refuse une frame trop faible plutôt que de deviner un numéro de pièce.
- **A3 et PNG ne remplacent pas le PDF** : le PNG est rasterisé ×2 par le canvas du navigateur, il est
  fait pour WhatsApp, pas pour être agrandi sur papier ; l'A3 ne change que la bande dessinée (il ne
  réorganise pas les figures), et un A3 imprimé sur une A4 sortira rogné.
- Le rendu « واقعي » de la **planche** reste de la SVG procédurale (pas de three.js, pas de textures
  externes) : le veinage est un bruit fractif apparié par face, pas une photographie de panneau.
  La carte التصيير واقعي est un autre chemin (tracé de lumière sur canvas) et ne remplace pas la planche.
- Le tracer tourne **sur le CPU du poste** : une صورة نهائية 960 × 640 × 48 prend quelques minutes, et
  l'image est perdue au rechargement de l'onglet (elle n'est pas mise en cache, seule la PNG exportée reste).
  Les matériaux sont des lois simples (bois diffus + veinage, laqué brillant, chant PVC, tissu mat,
  plaque **miroir** conductrice qui réfléchit la pièce par rebond GGX) :
  pas de réfraction — le vitrage traversant n'y est pas encore — assez pour juger une porte, pas pour un rendu marketing.
- Le linge est cosmétique : il ne réduit pas le volume utile ni ne change le devis.
- **Deux lignes du §3 sont abandonnées, et voici pourquoi elles ne sont pas des oublis.**
  - *« cartes 1K/2K compressées (Basis/KTX2 ou lazy PNG) avec gestion mémoire GPU »* : il n'y a **aucune
    carte à compresser**. Aucune texture n'est chargée ni stockée — le bois, le tissu, la pierre et le
    miroir sont évalués par `surfaceColor()`/`bumpNormal()` au pixel, à partir de la graine du panneau.
    Basis/KTX2 est un format de *transport* pour des bitmaps : l'introduire signifierait télécharger des
    fichiers (donc casser `npm run offline` et le HTML double-cliquable, qui est la contrainte n° 1 du
    projet) pour remplacer un calcul qui coûte ~40 µs/pixel et 0 octet de dépôt. La vraie pression
    mémoire du tracer est les pools (`rgbPool`/`rdPool`), pas des textures.
  - *« AO : SSAO léger en prévisualisation + AO cuit dans la finale »* : le chemin final **résout déjà
    l'occlusion par les rebonds** — chaque surface tire une lampe par `nextEgg` plus un rebond GGX
    récursif, donc l'angle fermé d'une caisse pleine est sombre parce que la lumière n'y revient pas,
    pas parce qu'un écran l'a assombri. Un SSAO ajouterait un buffer de profondeur et un flou
    *d'écran* : sur ce projet il peindrait exactement les artefacts de bord que §2.3 demande de faire
    disparaître (les chants de 18 mm et les cloisons) et noircirait le joint legitimately dark d'une
    traverse encastrée. Ce qui manque vraiment — et qui est en cours — c'est la **lobe diélectrique**
    (verre traversant), pas une approximation d'occlusion.
