// One ferrure shelf per browser, like the chute pool: the shop declares what it already
// bought once, and every project it quotes is checked against that shelf. Keys are the
// quote's own article keys, with the glisse length folded in ("slide:45") because a 45 cm
// pair never substitutes for a 50 cm one.
export const KIT_KEY = 'dawaleeb:kit';

export function hwKey(h) {
  return h.len == null ? h.key : `${h.key}:${h.len}`;
}

export function cleanKit(map) {
  const out = {};
  Object.entries(map && typeof map === 'object' ? map : {}).forEach(([k, v]) => {
    const n = Math.floor(Number(v));
    if (n > 0 && n <= 9999) out[k] = n;
  });
  return out;
}

export function readKit(store = globalThis.localStorage) {
  try {
    const raw = store && store.getItem(KIT_KEY);
    return cleanKit(raw ? JSON.parse(raw) : {});
  } catch (e) {
    void e;
    return {};
  }
}

export function writeKit(map, store = globalThis.localStorage) {
  const clean = cleanKit(map);
  try {
    if (store) store.setItem(KIT_KEY, JSON.stringify(clean));
  } catch (e) {
    void e;
  }
  return clean;
}

// What a quote needs, merged, in the shelf's own keys.
export function kitNeed(q) {
  const need = {};
  (q.hardware || []).forEach((h) => {
    const k = hwKey(h);
    const qty = Math.ceil(Number(h.qty) || 0);
    if (qty > 0) need[k] = (need[k] || 0) + qty;
  });
  return need;
}

// One line per article the quote consumes, with the shortage that must be bought.
export function kitGap(q, kit) {
  const have = cleanKit(kit);
  return Object.entries(kitNeed(q)).map(([k, need]) => {
    const hw = (q.hardware || []).find((h) => hwKey(h) === k);
    const stock = have[k] || 0;
    return {
      key: k, ar: hw ? hw.ar : k, fr: hw ? hw.fr : k,
      unit: hw && hw.unitLabel === 'ml' ? 'ml' : 'pc',
      need, have: stock, gap: Math.max(0, need - stock),
    };
  });
}

// After the purchase is delivered, the shelf goes down by what the job took.
export function kitDeduct(kit, q) {
  const out = { ...cleanKit(kit) };
  Object.entries(kitNeed(q)).forEach(([k, need]) => {
    const left = (out[k] || 0) - need;
    if (left > 0) out[k] = left;
    else delete out[k];
  });
  return out;
}
