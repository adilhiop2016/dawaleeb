const IDX = 'dawaleeb:index';

const read = (k, fb) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? fb;
  } catch {
    return fb;
  }
};
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function listProjects() {
  return read(IDX, []);
}

export function saveProject(id, data) {
  const list = read(IDX, []);
  const rec = { id: id || uid(), name: data.meta.name || 'Sans nom', at: new Date().toISOString(), data };
  const i = list.findIndex((x) => x.id === rec.id);
  if (i >= 0) list[i] = rec;
  else list.unshift(rec);
  write(IDX, list);
  return rec.id;
}

export function loadProject(id) {
  return read(IDX, []).find((x) => x.id === id)?.data || null;
}

export function duplicateProject(id) {
  const list = read(IDX, []);
  const src = list.find((x) => x.id === id);
  if (!src) return null;
  const copy = { ...src, id: uid(), name: src.name + ' (copie)', at: new Date().toISOString(), data: JSON.parse(JSON.stringify(src.data)) };
  copy.data.meta = { ...copy.data.meta, name: copy.name };
  list.unshift(copy);
  write(IDX, list);
  return copy.id;
}

export function deleteProject(id) {
  write(IDX, read(IDX, []).filter((x) => x.id !== id));
}

export function renameProject(id, name) {
  const list = read(IDX, []);
  const rec = list.find((x) => x.id === id);
  if (rec) {
    rec.name = name;
    rec.data.meta.name = name;
    write(IDX, list);
  }
}

export function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function downloadText(text, filename, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function pickJson() {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = 'application/json,.json';
    i.onchange = () => {
      const f = i.files?.[0];
      if (!f) return resolve(null);
      const r = new FileReader();
      r.onload = () => {
        try {
          resolve(JSON.parse(r.result));
        } catch {
          resolve(null);
        }
      };
      r.readAsText(f);
    };
    i.click();
  });
}

/* A sealed project file is text, not JSON: reading it as JSON would throw away the one thing that makes it
 * safe to hand over. The caller picks the token out of whatever the file contains. */
export function pickText(accept) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept || 'text/plain,.txt,.dlws';
    i.onchange = () => {
      const f = i.files?.[0];
      if (!f) return resolve(null);
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => resolve(null);
      r.readAsText(f);
    };
    i.click();
  });
}
