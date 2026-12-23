export function downloadCsv(rows, filename) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [rows[0].map(esc).join(';'), ...rows.slice(1).map((r) => r.map(esc).join(';'))].join('\r\n');
  const blob = new Blob(['' + csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function printPage() {
  window.print();
}

export function printDevis() {
  const done = () => {
    document.body.classList.remove('print-devis');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  document.body.classList.add('print-devis');
  window.print();
}
