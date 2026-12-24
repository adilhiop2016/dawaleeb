import { zipStore, unzipStore } from './zip.js';
import { CLIENTS_KEY } from './clients.js';
import { KIT_KEY } from './kit.js';
import { POOL_KEY } from './pool.js';

// One file that holds the whole workshop: the projects, the offcut pool, the hardware shelf, the
// client book and the working settings. Everything lives in localStorage, so a browser reset — or a
// new machine — otherwise takes the atelier's history with it. No library, no server, no internet.
export const APP_TAG = 'dawaleeb';
export const BACKUP_VERSION = 1;
export const BACKUP_KEYS = ['dawaleeb:v1', 'dawaleeb:index', POOL_KEY, KIT_KEY, CLIENTS_KEY, 'dawaleeb:settings'];

export function collectBackup(keys = BACKUP_KEYS, store = globalThis.localStorage) {
  const data = {};
  keys.forEach((k) => {
    let raw = null;
    try {
      raw = store && store.getItem(k);
    } catch (e) { void e; }
    if (raw) data[k] = JSON.parse(raw);
  });
  const manifest = {
    app: APP_TAG,
    version: BACKUP_VERSION,
    at: new Date().toISOString(),
    keys: Object.keys(data),
    counts: {
      projects: Array.isArray(data['dawaleeb:index']) ? data['dawaleeb:index'].length : 0,
      offcuts: Array.isArray(data[POOL_KEY]) ? data[POOL_KEY].length : 0,
      clients: Array.isArray(data[CLIENTS_KEY]) ? data[CLIENTS_KEY].length : 0,
    },
  };
  const files = [{ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) }];
  Object.keys(data).forEach((k) => files.push({ name: `data/${k}.json`, data: JSON.stringify(data[k]) }));
  files.push({
    name: 'README.txt',
    data: [
      'دواليب · Dawaleeb — نسخة احتياطية / Sauvegarde',
      '',
      'هذا الملف zip فيه كل شيء محفوظ في متصفح هذا الجهاز:',
      'المشاريع (dawaleeb:index)، الرفوض (dawaleeb:pool)، مخزون العتاد (dawaleeb:kit)،',
      'الزبائن (dawaleeb:clients)، الإعدادات (dawaleeb:settings) والنسخة الجارية (dawaleeb:v1).',
      '',
      'للترجيع: افتح التطبيق واضغط «استعادة نسخة ZIP» واختر هذا الملف.',
      'كل ملف JSON يمكن قراءته يدويًا بمحرر نصوص — لا شيء مضغوط ولا مشفّر.',
      '',
      `Généré le ${manifest.at} · ${manifest.counts.projects} projet(s), ${manifest.counts.clients} client(s), ${manifest.counts.offcuts} chute(s).`,
      'Restauration: bouton «استعادة نسخة ZIP» dans la carte المشاريع المحفوظة.',
    ].join('\r\n'),
  });
  return { bytes: zipStore(files), manifest };
}

const keyFromName = (name) => {
  const m = /^data\/(.+)\.json$/.exec(name);
  return m ? m[1] : null;
};

// Restoring is deliberately all-or-nothing on the archive itself: a half-read zip must not leave the
// shop with yesterday's pool and today's projects. Existing keys are overwritten only after every
// entry parsed.
export function readBackup(bytes) {
  const entries = unzipStore(bytes);
  const man = entries.find((e) => e.name === 'manifest.json');
  if (!man) throw new Error('manifest.json manquant — ce n’est pas une sauvegarde دواليب');
  const manifest = JSON.parse(man.text());
  if (!manifest || manifest.app !== APP_TAG) throw new Error('ce zip n’est pas une sauvegarde دواليب');
  const data = {};
  entries.forEach((e) => {
    const k = keyFromName(e.name);
    if (!k) return;
    data[k] = JSON.parse(e.text());
  });
  if (!Object.keys(data).length) throw new Error('la sauvegarde est vide');
  return { manifest, data };
}

export function applyBackup(backup, store = globalThis.localStorage, keys = BACKUP_KEYS) {
  const allowed = new Set(keys);
  const written = [];
  Object.entries(backup.data || {}).forEach(([k, v]) => {
    if (!allowed.has(k)) return;
    store.setItem(k, JSON.stringify(v));
    written.push(k);
  });
  return { written, manifest: backup.manifest };
}

export function backupName(manifest) {
  const at = String((manifest && manifest.at) || new Date().toISOString()).slice(0, 10);
  return `dawaleeb-sauvegarde-${at}.zip`;
}

// The two browser doors of a backup: save the archive on disk, and read one back.
export function downloadBackup(bytes, name = backupName()) {
  const blob = new Blob([bytes], { type: 'application/zip' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function pickBackup() {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = 'application/zip,.zip';
    i.onchange = () => {
      const f = i.files && i.files[0];
      if (!f) return resolve(null);
      const r = new FileReader();
      r.onload = () => resolve({ name: f.name, bytes: new Uint8Array(r.result) });
      r.onerror = () => resolve(null);
      r.readAsArrayBuffer(f);
    };
    i.click();
  });
}
