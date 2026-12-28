// Excel only reads a semicolon file as UTF-8 when the first three bytes are EF BB BF, and an
// invisible literal is a trap — it has already been eaten once by an edit. Say the code point.
export const BOM = String.fromCharCode(0xFEFF);
export const csvBody = (rows) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [rows[0].map(esc).join(';'), ...rows.slice(1).map((r) => r.map(esc).join(';'))].join('\r\n');
};

export function downloadCsv(rows, filename) {
  const blob = new Blob([BOM + csvBody(rows)], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// A4 landscape is the default @page. Chrome only lets the page pick another size through a NAMED
// @page rule reached by a class on an element that uses `page:`, so A3 is a body class, not a style.
function withBodyClass(cls, run) {
  const done = () => {
    document.body.classList.remove(cls);
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  document.body.classList.add(cls);
  run();
}

export function printPage(opts = {}) {
  if (opts.paper === 'a3') withBodyClass('print-a3', () => window.print());
  else window.print();
}

export function printDevis() {
  withBodyClass('print-devis', () => window.print());
}

// The QR label sheet is its own page: the sticker grid prints, the workshop does not.
export function printLabels() {
  withBodyClass('print-labels', () => window.print());
}

// The weekly plan is a bench document — it goes out landscape on whatever paper the shop runs.
export function printWeek(opts = {}) {
  withBodyClass('print-week', () => printPage(opts));
}

// The A/B/C sheet is given to the client, not nailed to the wall: portrait, one page, no workshop.
export function printScenario() {
  withBodyClass('print-scen', () => window.print());
}
