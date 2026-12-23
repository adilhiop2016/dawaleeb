import { buildLayout } from './geometry.js';

export function advisories(p) {
  const { g, mods } = buildLayout(p);
  const out = [];
  const push = (level, ar, fr) => out.push({ level, ar, fr });

  mods.forEach((m, i) => {
    const n = i + 1;
    m.rows.forEach((r) => {
      if (r.type === 'drawer' && m.w > 90)
        push('warn', `عرض الدرج فالوحدة ${n} هو ${m.w} سم. فوق 90 سم السكة تنحني: زيد عمود ولا قلّص العرض.`,
          `Tiroir du module ${n} : ${m.w} cm. Au-delà de 90 cm la glisse fléchit : prévoir un montant.`);
      if (r.type === 'shelf' && m.w > 80)
        push('warn', `الرفّ فالوحدة ${n} عرضه ${m.w} سم. فوق 80 سم يهبط مع الوقت: استعمل ميلامين 18mm ولا زيد دعامة.`,
          `Plateau du module ${n} : ${m.w} cm. Au-delà de 80 cm, flèche — utiliser 19 mm ou une traverse.`);
      if (r.type === 'hanging' && r.h < 100)
        push('info', `المعلّقة فالوحدة ${n} ارتفاعها ${r.h} سم — قليل على المعاطف (الحد المريح 130 سم).`,
          `Penderie du module ${n} : ${r.h} cm — court pour manteaux (130 cm conseillé).`);
      if (r.type === 'drawer' && r.h < 14)
        push('info', `ارتفاع الدرج ${r.h} سم صغير: السكة تحتاج 12 سم على الأقل.`,
          `Tiroir de ${r.h} cm : minimum 12 cm pour la glisse.`);
    });
    if (m.w > 120)
      push('warn', `الوحدة ${n} عرضها ${m.w} سم: القاع (3mm) غادي يتقلّع. قسّمها بوحدتين.`,
        `Colonne de ${m.w} cm : le fond de 3 mm travaillera — diviser en deux.`);
  });

  if (g.doorType === 'hinged') {
    const dh = g.H - g.plinth;
    mods.forEach((m, i) => {
      const n = Math.max(1, m.doors || 1);
      const dw = (m.outerW + 6 - 3 * (n - 1)) / n;
      if (dw > 60) push('warn', `باب الوحدة ${i + 1} عرضه ${Math.round(dw)} سم: غادي يضرّب الجار. خليه ما يفوتش 50 سم.`,
        `Porte de ${Math.round(dw)} cm : butée dans la voisine, limiter à 50 cm.`);
      if (dh > 240) push('warn', `ارتفاع الباب ${Math.round(dh)} سم: 4 مفصلات على الأقل ولا قسّمو.`,
        `Porte de ${Math.round(dh)} cm : prévoir 4 charnières.`);
    });
  }
  if (g.doorType === 'sliding' && g.P < 60)
    push('warn', `الباب الجارّ يحتاج عمق ${60} سم على الأقل (10 سم للسكة). العمق الحالي ${g.P} سم.`,
      `Coulissant : Profondeur mini 60 cm (10 cm pour la rail). Actuel : ${g.P} cm.`);
  if (g.doorType !== 'none' && g.P < 55)
    push('warn', `العمق ${g.P} سم قليل: الثياب تخرج من الباب و تتكلّص.`,
      `Profondeur ${g.P} cm insuffisante : le linge gêne la porte.`);
  if (g.H > 275) push('info', `الارتفاع ${g.H} سم: غادي تحتاج تركيب فالمكان وتثبيت فالحيطة.`,
      `Hauteur ${g.H} cm : montage sur place et fixation murale obligatoires.`);
  if (g.L > 320) push('info', `العرض الجملي ${g.L} سم: قسّمو على كتلتين للنقل.`,
      `Largeur ${g.L} cm : prévoir deux blocs pour le transport.`);
  if (g.plinth > 0 && g.plinth < 8)
    push('info', `القاعدة ${g.plinth} سم منخفضة على الكفّة (10 سم مريح).`,
      `Socle de ${g.plinth} cm : bas pour le plinthe murale (10 cm conseillé).`);

  const uniq = [];
  const seen = new Set();
  out.forEach((o) => {
    const k = o.fr.slice(0, 40);
    if (!seen.has(k)) {
      seen.add(k);
      uniq.push(o);
    }
  });
  return uniq;
}
