import { buildLayout, doorCount, doorLeafW, doorLeaves, doorSwing, drawerBox, drawerFrontH, fmt } from './geometry.js';
import { board, resolveMat } from './materials.js';

export function advisories(p, opts = {}) {
  const { g, mods } = buildLayout(p);
  const out = [];
  const push = (level, ar, fr) => out.push({ level, ar, fr });

  mods.forEach((m, i) => {
    const n = i + 1;
    m.rows.forEach((r) => {
      if (r.type === 'drawer' && m.w > 90)
        push('warn', `عرض الدرج فالوحدة ${n} هو ${fmt(m.w)} سم. فوق 90 سم السكة تنحني: زيد عمود ولا قلّص العرض.`,
          `Tiroir du module ${n} : ${fmt(m.w)} cm. Au-delà de 90 cm la glisse fléchit : prévoir un montant.`);
      if (r.type === 'shelf' && m.w > 80)
        push('warn', `الرفّ فالوحدة ${n} عرضه ${fmt(m.w)} سم. فوق 80 سم يهبط مع الوقت: استعمل ميلامين 18mm ولا زيد دعامة.`,
          `Plateau du module ${n} : ${fmt(m.w)} cm. Au-delà de 80 cm, flèche — utiliser 19 mm ou une traverse.`);
      if (r.type === 'hanging' && r.h < 100)
        push('info', `المعلّقة فالوحدة ${n} ارتفاعها ${fmt(r.h)} سم — قليل على المعاطف (الحد المريح 130 سم).`,
          `Penderie du module ${n} : ${fmt(r.h)} cm — court pour manteaux (130 cm conseillé).`);
      if (r.type === 'drawer' && drawerFrontH(r) < 12)
        push('info', `كل درج فالوحدة ${n} غادي يبقى ${fmt(drawerFrontH(r))} سم: السكة تحتاج 12 سم على الأقل. قلّص العدد ولا زيد ارتفاع الرفّ.`,
          `Façade de ${fmt(drawerFrontH(r))} cm dans le module ${n} : minimum 12 cm pour la glisse — réduire la quantité ou augmenter la hauteur.`);
      if (r.type === 'drawer') {
        const box = drawerBox(g, m, r, { sideT: board(resolveMat(p, null, 'drawer')).t });
        const want = Number(r.depth);
        if (want && Math.abs(want - box.depth) > 0.6)
          push('warn', `عمق الدرج اللي دخلتي ${fmt(want)} سم ما كيديروش الدولاب (${fmt(g.P)} سم): غادي يتقصّص لـ ${fmt(box.depth)} سم.`,
            `Profondeur de tiroir demandée ${fmt(want)} cm impossible dans ${fmt(g.P)} cm de caisse : ramenée à ${fmt(box.depth)} cm.`);
        if (!box.solid && box.sideH < 10)
          push('info', `جوانب درج الوحدة ${n} غادي يبقاو ${fmt(box.sideH)} سم مع ظهر 3mm: قليل على السكة القصيرة. زيد ارتفاع الواجهة ولا نقص العدد.`,
            `Côtés de tiroir de ${fmt(box.sideH)} cm avec fond de 3 mm : trop court pour une glisse — monter la façade ou réduire la quantité.`);
        if (box.depth < 35)
          push('warn', `عمق الدرج ${fmt(box.depth)} سم: السكّات المعيارية كيبداو من 35 سم. غادي تحتاج سكة قصيرة ولا تقصّها.`,
            `Tiroir de ${fmt(box.depth)} cm : les glisses standard commencent à 35 cm — prévoir une glisse courte.`);
      }
    });
    if (m.w > 120)
      push('warn', `الوحدة ${n} عرضها ${fmt(m.w)} سم: القاع (3mm) غادي يتقلّع. قسّمها بوحدتين.`,
        `Colonne de ${fmt(m.w)} cm : le fond de 3 mm travaillera — diviser en deux.`);
  });

  if (g.doorType === 'hinged') {
    const dh = g.H - g.plinth;
    mods.forEach((m, i) => {
      const n = doorCount(g, m);
      const dw = doorLeafW(g, m, n);
      if (dw > 60) push('warn', `باب الوحدة ${i + 1} عرضه ${Math.round(dw)} سم: غادي يضرّب الجار. خليه ما يفوتش 50 سم.`,
        `Porte de ${Math.round(dw)} cm : butée dans la voisine, limiter à 50 cm.`);
      if (dh > 240) push('warn', `ارتفاع الباب ${Math.round(dh)} سم: 4 مفصلات على الأقل ولا قسّمو.`,
        `Porte de ${Math.round(dh)} cm : prévoir 4 charnières.`);
      const doorMat = board(resolveMat(p, (p.modules || []).find((x) => x.id === m.id), 'door'));
      if (doorMat.t < 16 && dh > 180)
        push('warn', `باب ${doorMat.fr} سمك ${doorMat.t} mm على ارتفاع ${Math.round(dh)} سم: غادي يتعوّج. استعمل 18mm.`,
          `Porte ${doorMat.fr} en ${doorMat.t} mm sur ${Math.round(dh)} cm : risque de voilage, passer en 18 mm.`);

      const mod = (p.modules || []).find((x) => x.id === m.id) || {};
      const th = Math.min(125, Math.max(0, Number(mod.open) || 0));
      if (th < 1) return;
      const leaves = doorLeaves(g, m);
      const reach = Math.max(...leaves.map((lf) => doorSwing(lf, th).reach));
      if (reach > 55)
        push('info', `الباب مفتوح على ${Math.round(th)}° يحتاج ${Math.round(reach)} سم خلاص قدام الوحدة ${i + 1}.`,
          `Porte ouverte à ${Math.round(th)}° : ${Math.round(reach)} cm de débattement devant la colonne ${i + 1}.`);
      leaves.forEach((lf) => {
        const sw = doorSwing(lf, th);
        if (sw.fx < -0.5 || sw.fx > g.L + 0.5)
          push('warn', `باب الوحدة ${i + 1} فالزاوية ${Math.round(th)}° خارج الدولاب (x=${Math.round(sw.fx)} سم) — غادي يصطدم بالجار ولا الحيط.`,
            `Porte de la colonne ${i + 1} à ${Math.round(th)}° hors emprise (x = ${Math.round(sw.fx)} cm) : collision avec la colonne voisine.`);
      });
      if (th > 45 && leaves.some((lf, k) => k && lf.hingeLeft === leaves[k - 1].hingeLeft))
        push('warn', `بابين مجاورين فالوحدة ${i + 1} مفصلتهم فنفس الجهة: فوق 45° كيقعوا فبعضيات. عكس جهة المفصلة.`,
          `Deux portes adjacentes de la colonne ${i + 1} charnées du même côté : au-delà de 45° elles se heurtent.`);
    });
  }
  if (g.doorType === 'sliding') {
    mods.forEach((m, i) => {
      const n = doorCount(g, m);
      const dw = doorLeafW(g, m, n);
      if (dw > 110)
        push('warn', `باب جرار فالوحدة ${i + 1} عرضه ${Math.round(dw)} سم: تقيل على السكة و غادي يهرّب. خليه ما يفوتش 110 سم ولا زيد وحدة.`,
          `Coulissant de ${Math.round(dw)} cm (colonne ${i + 1}) : trop lourd pour deux rails — limiter à 110 cm ou ajouter une colonne.`);
      if (n > 3)
        push('info', `${n} أبواب جرّارة فالوحدة ${i + 1} فوق سكتين: الباب الثالث غادي يبان منقّص. فضّل 2 ولا 3 أبواب كحدّ أقصى.`,
          `${n} portes sur 2 rails (colonne ${i + 1}) : prévoir 2 à 3 portes maximum par colonne.`);
      const doorMat = board(resolveMat(p, (p.modules || []).find((x) => x.id === m.id), 'door'));
      if (doorMat.t < 16)
        push('warn', `باب جرار سميك ${doorMat.t} mm: غادي يتعرّج و يعلّق فالسكة. استعمل 18mm للجرار.`,
          `Porte coulissante en ${doorMat.t} mm : voilage et frottement sur le rail — utiliser du 18 mm.`);
    });
  }
  if (g.doorType === 'sliding' && g.P < 60)
    push('warn', `الباب الجارّ يحتاج عمق ${60} سم على الأقل (10 سم للسكة). العمق الحالي ${fmt(g.P)} سم.`,
      `Coulissant : Profondeur mini 60 cm (10 cm pour la rail). Actuel : ${fmt(g.P)} cm.`);
  if (g.doorType !== 'none' && g.P < 55)
    push('warn', `العمق ${fmt(g.P)} سم قليل: الثياب تخرج من الباب و تتكلّص.`,
      `Profondeur ${fmt(g.P)} cm insuffisante : le linge gêne la porte.`);
  if (g.H > 275) push('info', `الارتفاع ${fmt(g.H)} سم: غادي تحتاج تركيب فالمكان وتثبيت فالحيطة.`,
      `Hauteur ${fmt(g.H)} cm : montage sur place et fixation murale obligatoires.`);
  if (g.L > 320) push('info', `العرض الجملي ${fmt(g.L)} سم: قسّمو على كتلتين للنقل.`,
      `Largeur ${fmt(g.L)} cm : prévoir deux blocs pour le transport.`);
  if (g.plinth > 0 && g.plinth < 8)
    push('info', `القاعدة ${fmt(g.plinth)} سم منخفضة على الكفّة (10 سم مريح).`,
      `Socle de ${fmt(g.plinth)} cm : bas pour le plinthe murale (10 cm conseillé).`);

  const bodyMat = board(resolveMat(p, null, 'body'));
  if (bodyMat.code.startsWith('AGG') && g.H > 250)
    push('warn', `اللوح الحبيبات ما يمسكش المسامير مزيان على ${fmt(g.H)} سم: فضّل ميلامين 18mm ولا استعمل مسامير خاصة.`,
      `Le panneau aggloméré tient mal les tourillons au-delà de 250 cm : préférer un mélaminé 18 mm.`);
  if (bodyMat.t < 18 && g.H > 220)
    push('warn', `سماكة ${bodyMat.t} mm لارتفاع ${fmt(g.H)} سم ضعيفة: الرفوف غادي تهبط.`,
      `Épaisseur ${bodyMat.t} mm pour ${fmt(g.H)} cm de haut : les plateaux fléchiront.`);
  if (board(resolveMat(p, null, 'back')).t > 8)
    push('info', `الظهر سميك (${board(resolveMat(p, null, 'back')).t} mm): غادي يبنج العلات. استعمل 3-5mm.`,
      `Fond de ${board(resolveMat(p, null, 'back')).t} mm : rigide, l'assemblage en rainure devient difficile.`);

  // What the cutting plan itself says: a piece turned against the fil, or one bigger than the
  // board, is decided on the sheet, not in the workshop. Reported here so the prancha warns first.
  const plan = opts.plan;
  if (plan) {
    const mats = Object.values(plan);
    const turned = mats.reduce((s, v) => s + (v.turns || 0), 0);
    const formats = [...new Set(mats.map((v) => `${v.sheetW} × ${v.sheetH} cm`))].join(' / ');
    const over = mats.reduce((s, v) => s + (v.overflow ? v.overflow.length : 0), 0);
    if (turned && g.grain !== false)
      push('warn', `${turned} قطعة ما لقاتش بلاصتها والعرق موازي للوح، فغاتير تتحوّل 90° فالقص. بدّل مقاس اللوح ديال الخامة، ولا فضّل خشب بلا عرق واضح للأبواب الطويلة.`,
        `${turned} pièce(s) posée(s) contre le sens du fil par manque de place : changer le format de plateau, ou prendre un panneau sans veinage apparent pour les portes hautes.`);
    if (over)
      push('warn', `${over} قطعة أكبر من اللوح المخلّاي (${formats}): خاصك تقصّصها ولا تطلب لوح كبير. المساحة كيتحسابو كاملة فالغسّال.`,
        `${over} pièce(s) hors-format par rapport aux plateaux retenus (${formats}): débit en deux ou format supérieur — la surface reste facturée.`);
  }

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
