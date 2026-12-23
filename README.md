# دواليب · Dawaleeb

محرّر بارامتري للدواليب: رسم + لوحة تقنية + لائحة قص + تحسين الألواح + تقدير ثمن بالدرهم.
Concepteur paramétrique d'armoires : modèle 3D, planche technique, débit, optimisation et devis.

**0 dépendance à l'exécution** — tout est en SVG vectoriel, imprimable et utilisable hors ligne (PWA).

## Lancer / تشغيل

```bash
npm install
npm run dev      # http://127.0.0.1:5178/
npm test         # 17 tests du moteur
npm run build    # dist/ (statique, hébergeable partout)
npm run preview
```

## Hors atelier · خارج الورشة

`npm run build` produit un dossier autonome : copier `dist/` (ou une archive ZIP de son contenu)
sur une clé USB, puis double-cliquer `index.html`. Chrome autorise l'ouverture du module
enregistré en `file://`, donc l'éditeur, la nomenclature, le devis et l'impression PDF fonctionnent
sans serveur ni internet ; les projets restent dans le `localStorage` du poste, et un dossier
`START-HERE.txt` (contenu en arabe) explique les étapes à l'atelier.

## Organisation

| Fichier | Rôle |
| --- | --- |
| `src/core/model.js` | arborescence du projet + catalogue matériaux (MAD) |
| `src/core/geometry.js` | normalisation, implantation, **nomenclature/débit**, ferrures |
| `src/core/views.js` | isométrique, vue de face, coupe A-A, plan (SVG) |
| `src/core/rules.js` | moteur d'avis (tiroir > 90 cm, plateau > 80 cm, porte > 240 cm…) |
| `src/core/nest.js` | placement guillotine 280×207 cm, remplissage et perte |
| `src/core/cnc.js` | perçages 32 mm et fraisages ⌀35, export XML + points |
| `src/core/price.js` | coût matière, marge, prix client |
| `src/core/storage.js` | projets multiples (localStorage), import/export JSON |

## Hypothèses de calcul (à ajuster par atelier)

- Unités de saisie **cm**, export CNC en **mm**, origine = angle avant-gauche de la face recto.
- Chant de fond : **10 mm** ; profondeur des plateaux = `P − 10`.
- Portes à recouvrement : jeu de **3 mm**, dépassement de **3 mm** en hauteur.
- Charnières : 2 (≤ 160 cm), 3 (≤ 240 cm), 4 (> 240 cm) · fraisage ⌀35 à **22,5 mm** du bord de porte,
  **12 mm** du bord de caisse, à **100 mm** des extrémités.
- Chevilles ⌀5 : rangs tous les **32 mm**, premier à **64 mm**, à **37 mm** des bords.
- Guillotine : coupe **3 mm**, marge **2 cm** sur plateau **280 × 207 cm**.
- Prix par défaut (MAD) : 195/m² 18 mm · 165/m² 15 mm · 95/m² 3 mm · 9/ml chant PVC ·
  19 charnière · 130 glisse · 28 poignée · 70/m² main d'œuvre · marge 25 %.

Tout est modifiable dans l'onglet **القص والثمن / Débit & Devis**, ou dans `src/core/model.js`.

## Sorties

- `CSV` — nomenclature complète (L × l × épaisseur × quantité × m² × ml × perçages).
- `CNC XML` — pièces + chants + perçages, lisible par un post-processeur.
- `CSV points` — une ligne par perçage (repère, X, Y, outil).
- `JSON` — sauvegarde du projet, transférable entre machines.
- **Devis client** — fiche imprimable isolée à l’atelier : en-tête (nom, téléphone, ville), n° et date, validité, TVA %, acompte %, reste dû, conditions et deux cadres de signature.
- `Imprimer / PDF` — planche A4 vectorielle (laissé tel quel par le navigateur).

## Modèles intégrés · النماذج الجاهزة

Armoire 2 / 3 / 4 portes, coulissant 300, angle 260, armoire enfant 160, cuisine basse 240 (socle 15), cuisine haute 180×90×35, bureau 140 sans porte, meuble TV 180×55×42. Chaque bouton reconstruit un projet paramétrique complet ; les cotes restent modifiables ensuite.

Les projets enregistrés par une version antérieure sont complétés automatiquement au chargement (`hydrate()`), donc les nouveaux champs du devis apparaissent sans perdre le dessin.

## Limites connues

- Le glouton guillotine n'est pas optimal ; l'ordre de tri est surface décroissante.
- Les ferrures de porte coulissante et les fonds de tiroir personnalisés ne sont pas chiffrés.
- Pas de rendu 3D texturé (three.js), seulement l'isométrique vectorielle.
