export const T = {
  app: { ar: 'دواليب', fr: 'Dawaleeb' },
  tab_editor: { ar: 'المحرّر', fr: 'Modèle 3D' },
  tab_sheet: { ar: 'اللوحة', fr: 'Planche' },
  tab_prod: { ar: 'القص والثمن', fr: 'Débit & Devis' },

  width: { ar: 'العرض', fr: 'Largeur' },
  height: { ar: 'الارتفاع', fr: 'Hauteur' },
  depth: { ar: 'العمق', fr: 'Profondeur' },
  panel: { ar: 'سماكة اللوح', fr: 'Épaisseur' },
  back: { ar: 'سماكة الظهر', fr: 'Fond' },
  plinth: { ar: 'القاعدة', fr: 'Socle' },
  modules: { ar: 'الوحدات', fr: 'Colonnes' },
  doors: { ar: 'الأبواب', fr: 'Portes' },
  hinged: { ar: 'مفصلي', fr: 'À charnières' },
  sliding: { ar: 'جارّ', fr: 'Coulissant' },
  none: { ar: 'بلا أبواب', fr: 'Sans portes' },

  shelf: { ar: 'رفّ', fr: 'Plateau' },
  hanging: { ar: 'معلّقة', fr: 'Penderie' },
  drawer: { ar: 'درج', fr: 'Tiroir' },
  shoe: { ar: 'رفّ أحذية', fr: 'Casier à chaussures' },
  reserve: { ar: 'فوقاني', fr: 'Réserve' },

  base: { ar: 'القاعدة', fr: 'Socle' },
  shade: { ar: 'مادة خشب', fr: 'Matière' },
  show_doors: { ar: 'الأبواب', fr: 'Portes' },
  dims: { ar: 'القياسات', fr: 'Cotes' },
  labels: { ar: 'التسميات', fr: 'Textes' },

  front_view: { ar: 'الواجهة', fr: 'Vue de face' },
  section: { ar: 'قطع A', fr: 'Coupe A-A' },
  plan: { ar: 'مسقط أفقي', fr: 'Plan' },
  axo: { ar: 'منظور', fr: 'Perspective isométrique' },
  warnings: { ar: 'تنبيهات', fr: 'Avis' },
  with_doors: { ar: 'بالأبواب', fr: 'Avec portes' },
  without_doors: { ar: 'بلا أبواب', fr: 'Sans portes' },

  cutlist: { ar: 'لائحة القص', fr: 'Nomenclature / Débit' },
  nesting: { ar: 'توزيع على الألواح', fr: 'Optimisation de débit' },
  quote: { ar: 'تقدير الثمن', fr: 'Devis' },
  sheet: { ar: 'لوح', fr: 'Plateau' },
  waste: { ar: 'الهدر', fr: 'Perte' },
  edge: { ar: 'الحافة PVC', fr: 'Chants PVC' },
  hardware: { ar: 'العتاد', fr: 'Ferrures' },
  labor: { ar: 'يد العمل', fr: 'Main d’œuvre' },
  total: { ar: 'المجموع', fr: 'Total' },
  print: { ar: 'طباعة / PDF', fr: 'Imprimer / PDF' },
  csv: { ar: 'تصدير Excel', fr: 'Export CSV' },

  materials: { ar: 'الخامات', fr: 'Matériaux' },
  mat_body: { ar: 'الهيكل', fr: 'Caisse' },
  mat_door: { ar: 'الأبواب', fr: 'Portes' },
  mat_back: { ar: 'الظهر', fr: 'Fonds' },
  mat_drawer: { ar: 'جوانب الدرج', fr: 'Côtés de tiroir' },
  quality: { ar: 'الجودة', fr: 'Rendu' },
  q_line: { ar: 'تقني', fr: 'Trait' },
  q_shaded: { ar: 'مظلّل', fr: 'Ombré' },
  q_real: { ar: 'واقعي', fr: 'Réaliste' },
  contents: { ar: 'الثياب', fr: 'Linge' },
  open_all: { ar: 'افتح الأبواب', fr: 'Ouvrir' },
  close_all: { ar: 'سدّ الأبواب', fr: 'Fermer' },
  animate: { ar: 'تحريك', fr: 'Animer' },
  seed: { ar: 'خلط الثياب', fr: 'Mélanger' },
  door_open: { ar: 'فتح الباب', fr: 'Ouverture' },
  hinge_side: { ar: 'جهة المفصلة', fr: 'Côté charnière' },
  fill: { ar: 'الملء', fr: 'Remplissage' },
  left: { ar: 'يسار', fr: 'Gauche' },
  right: { ar: 'يمين', fr: 'Droite' },
  derived: { ar: 'السماكات جاية من الخامات', fr: 'Épaisseurs issues des matériaux' },
};

export const t = (key, lang = 'ar') => (T[key] ? T[key][lang] ?? T[key].ar : key);
export const term = (key, lang = 'ar') => {
  const v = T[key];
  if (!v) return key;
  return lang === 'ar' ? `${v.ar} (${v.fr})` : v.fr;
};
