# دواليب · Dawaleeb

محرّر بارامتري للدواليب: رسم + لوحة تقنية + لائحة قص + تحسين الألواح + تقدير ثمن بالدرهم.
Concepteur paramétrique d'armoires : modèle 3D, planche technique, débit, optimisation et devis.

**0 dépendance à l'exécution** — tout est en SVG vectoriel, imprimable et utilisable hors ligne (PWA).

## Lancer / تشغيل

```bash
npm install
npm run dev      # http://127.0.0.1:5178/
npm test         # 78 tests du moteur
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
| `src/core/rules.js` | moteur d'avis (tiroir > 90 cm, plateau > 80 cm, porte > 240 cm, profondeur de tiroir…) |
| `src/core/nest.js` | placement guillotine 280×207 cm, **par matériau**, **12 stratégies tri×insertion**, **stock de chutes**, remplissage et perte |
| `src/core/cnc.js` | perçages 32 mm et fraisages ⌀35, export XML + points |
| `src/core/price.js` | coût matière **en feuilles débitées** (ou surface nette), **plateaux évités par le stock**, marge, prix client |
| `src/core/storage.js` | projets multiples (localStorage), import/export JSON |
| `src/core/share.js` | **lien de partage** : le projet compressé (gzip) voyage dans le fragment `#p=…` de l'URL — le navigateur n'envoie jamais le fragment, aucun serveur |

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
  **12 mm** du bord de caisse, à **100 mm** des extrémités.
- Ferrure coulissante **chiffrée** : `2 × L` de **rail au mètre** (haut + bas) + **un jeu de roulettes
  et d'arrêtoirs par vantail** ; aucune charnière n'est facturée sur un coulissant.
- Chevilles ⌀5 : rangs tous les **32 mm**, premier à **64 mm**, à **37 mm** des bords.
- Guillotine : coupe **3 mm**, marge **2 cm** sur plateau **280 × 207 cm**.
- Prix par défaut (MAD) : 195/m² mélaminé blanc 18 · 245 chêne · 268 noyer · 250 béton · 145 aggloméré ·
  238 sonoma · 240 terracotta · 250 bleu nuit · 340 massif · 320 laqué · 335 laqué vert sauge ·
  165/m² 15 mm · 95/m² MDF 3 mm (gris 100) · 9/ml chant PVC ·
  19 charnière · 130 glisse · **95/ml rail coulissant · 140 roulettes+arrêtoirs par vantail** ·
  28 poignée · 65 tube penderie · 11 pied · 70/m² main d'œuvre · marge 25 %.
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

## Sorties

- `CSV` — nomenclature complète (L × l × épaisseur × **matière / code** × quantité × m² × ml × perçages).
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
rangs reçoivent `bottom: 'back'` — un `depth` absurde (< 10 cm) est jeté plutôt que cru.

## Limites connues

- Le guillotine cherche le meilleur plan sur **12 stratégies** (4 tris : surface / grand côté / petit
  côté / largeur × 3 insertions : best-area-fit / best-short-side-fit / bottom-left), compare les plans
  feuille achetée puis surface utilisée, et garde le moins de feuilles ; il reste **sans
  preuve d'optimalité** et ne coupe pas en batch (une pièce = un passage de scie).
- Le stock de chutes vit **dans le projet** (localStorage et le JSON exporté) : ce n'est pas une
  bibliothèque d'atelier partagée entre les machines, et une chute n'est pas géolocalisée ni datée.
- Le kit coulissant est facturé **au forfait** (rail au ml + roulettes par vantail) : joints,
  brosses, grillottes et serrures ne sont pas chiffrés. La glisse est facturée **à la paire**, sans
  longueur : `drawerBox()` donne la profondeur à acheter (50 cm par défaut sur une caisse de 60),
  mais le catalogue ne contient pas encore les variantes 35 / 40 / 45 / 55 cm.
- Le rendu « واقعي » reste de la SVG procédurale (pas de three.js, pas de textures externes) :
  le veinage est un bruit fractif apparié par face, pas une photographie de panneau.
- Le linge est cosmétique : il ne réduit pas le volume utile ni ne change le devis.
