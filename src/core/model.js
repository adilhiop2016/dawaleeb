export const COMPARTMENTS = ['shelf', 'hanging', 'drawer', 'shoe', 'reserve'];

export const DEFAULT_MATERIALS = {
  panel18: { ar: 'ميلامين 18mm', fr: 'Mélaminé 18mm', mad_m2: 195 },
  panel15: { ar: 'ميلامين 15mm', fr: 'Mélaminé 15mm', mad_m2: 165 },
  panel3: { ar: 'MDF ظهر 3mm', fr: 'MDF fond 3mm', mad_m2: 95 },
  edge: { ar: 'حافة PVC 2mm', fr: 'Chant PVC 2mm', mad_ml: 9 },
  hinge: { ar: 'مفصلة 35mm', fr: 'Charnière 35mm', mad: 19 },
  slide: { ar: 'سكة درج (زوج)', fr: 'Glisse (paire)', mad: 130 },
  handle: { ar: 'مقبض', fr: 'Poignée', mad: 28 },
  rail: { ar: 'أنبوب معلّقة + مساندات', fr: 'Tube penderie + supports', mad: 65 },
  foot: { ar: 'رجل قابل للضبط', fr: 'Pied réglable', mad: 11 },
  labor_m2: { ar: 'يد العمل (م² مصدوع)', fr: 'Main d’œuvre (m²)', mad: 70 },
};

export function hydrate(p) {
  if (!p || !Array.isArray(p.modules)) return defaultProject();
  const d = defaultProject();
  return {
    ...p,
    meta: { ...d.meta, ...(p.meta || {}) },
    global: { ...d.global, ...(p.global || {}) },
    view: { ...d.view, ...(p.view || {}) },
    materials: Object.fromEntries(Object.keys(d.materials).map((k) => [k, { ...d.materials[k], ...(p.materials || {})[k] }])),
  };
}

export function defaultProject() {
  return {
    meta: {
      name: 'دولاب غرفة النوم', client: '', ref: '', date: new Date().toISOString().slice(0, 10),
      shop: '', phone: '', city: '', tva: 0, acompte: 30, validity: 15, notes: '',
    },
    global: { L: 240, H: 240, P: 60, panel: 18, back: 3, plinth: 10, doorType: 'hinged' },
    modules: [
      {
        id: 'm1',
        w: 120,
        doors: 2,
        rows: [
          { id: 'r1', type: 'reserve', h: 45 },
          { id: 'r2', type: 'hanging', h: 150 },
          { id: 'r3', type: 'shelf', h: 30 },
        ],
      },
      {
        id: 'm2',
        w: 120,
        doors: 2,
        rows: [
          { id: 'r4', type: 'reserve', h: 45 },
          { id: 'r5', type: 'shelf', h: 34 },
          { id: 'r6', type: 'drawer', h: 20, qty: 3 },
          { id: 'r7', type: 'shoe', h: 18 },
        ],
      },
    ],
    view: { base: true, doors: true, dims: true, labels: true, shade: false },
    flexRow: 'r2',
    sections: [60],
    materials: { ...DEFAULT_MATERIALS },
  };
}

export function clone(o) {
  return JSON.parse(JSON.stringify(o));
}
