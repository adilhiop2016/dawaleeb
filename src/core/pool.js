import { cleanStock } from './model.js';

// One workshop pool per browser, independent of the project: opening another
// wardrobe or starting a new one keeps the offcuts that were declared here.
export const POOL_KEY = 'dawaleeb:pool';

export function readPool(store = globalThis.localStorage) {
  try {
    const raw = store && store.getItem(POOL_KEY);
    return raw ? cleanStock(JSON.parse(raw)) : [];
  } catch (e) {
    void e;
    return [];
  }
}

export function writePool(list, store = globalThis.localStorage) {
  const clean = cleanStock(list);
  try {
    if (store) store.setItem(POOL_KEY, JSON.stringify(clean));
  } catch (e) {
    void e;
  }
  return clean;
}

// Same material and same width × height add up; everything else keeps its line.
export function mergeStock(a, b) {
  const byKey = new Map();
  [...cleanStock(a), ...cleanStock(b)].forEach((s) => {
    const k = `${s.mat}|${s.w}|${s.h}`;
    const cur = byKey.get(k);
    if (cur) cur.qty = Math.min(99, cur.qty + s.qty);
    else byKey.set(k, { ...s });
  });
  return cleanStock([...byKey.values()]);
}
