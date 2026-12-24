import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPayments, defaultProject, hydrate, PAY_MODES } from '../src/core/model.js';
import { invoice, quote } from '../src/core/price.js';

test('a payment is only a payment when it has an amount', () => {
  const rows = cleanPayments([
    { id: 'b', at: '2026-03-02', amount: '1500,5', mode: 'cheque' },
    { id: 'a', at: '2026-01-10', amount: 2000, mode: 'paypal' },
    { id: 'c', at: 'pas une date', amount: 0 },
    { id: 'd', amount: -500, note: 'x'.repeat(300) },
    null,
    'nope',
  ]);
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'd'], 'the ledger stays in date order');
  assert.equal(rows[0].amount, 2000);
  assert.equal(rows[0].mode, 'especes', 'an unknown payment method falls back to cash');
  assert.equal(rows[1].amount, 1501, 'the amount is rounded to the dirham');
  assert.equal(rows[1].mode, 'cheque');
  assert.match(rows[2].at, /^\d{4}-\d{2}-\d{2}$/, 'a payment with no date is dated today');
  assert.equal(rows[2].amount, -500, 'a refund stays visible as a negative line');
  assert.equal(rows[2].note.length, 120);
  assert.ok(PAY_MODES.length === 4);
});

test('a draft saved before payments existed hydrates with an empty ledger', () => {
  const old = { ...defaultProject(), meta: { name: 'x' } };
  assert.deepEqual(hydrate(old).meta.payments, []);
  const broken = hydrate({ ...defaultProject(), meta: { payments: [{ amount: 500 }, { amount: 'abc' }] } });
  assert.deepEqual(broken.meta.payments.map((p) => p.amount), [500]);
});

// The devis card binds meta.clientPhone / meta.clientCity directly into inputs, so a draft from an
// older build must come back with empty strings rather than undefined written into the field.
test('the client contact fields exist on every hydrated draft', () => {
  const old = { ...defaultProject(), meta: { name: 'x', client: 'سمير', phone: '0522', city: 'Casa' } };
  const h = hydrate(old);
  assert.equal(h.meta.clientPhone, '');
  assert.equal(h.meta.clientCity, '');
  assert.equal(h.meta.phone, '0522', 'the atelier phone stays the atelier phone');
  assert.equal(defaultProject().meta.clientPhone, '');
});

test('with nothing recorded the balance still follows the deposit percentage', () => {
  const q = quote(defaultProject(), 25);
  const iv = invoice(q, { tvaPct: 20, acomptePct: 30 });
  assert.equal(iv.recorded, false);
  assert.equal(iv.paid, 0);
  assert.equal(iv.acompte, Math.round((iv.ttc * 30) / 100));
  assert.equal(iv.reste, iv.ttc - iv.acompte, 'the pre-existing behaviour must not move');
});

test('once the client pays, the balance follows the money', () => {
  const q = quote(defaultProject(), 25);
  const iv = invoice(q, { tvaPct: 20, acomptePct: 30, payments: [{ amount: 1000 }, { amount: 2500 }] });
  assert.equal(iv.paid, 3500);
  assert.equal(iv.recorded, true);
  assert.equal(iv.due, 3500);
  assert.equal(iv.reste, iv.ttc - 3500);
});

test('a fully paid job shows zero, and an overpayment shows the credit instead of hiding it', () => {
  const q = quote(defaultProject(), 25);
  const full = invoice(q, { tvaPct: 0, acomptePct: 30, payments: [{ amount: q.price }] });
  assert.equal(full.reste, 0);
  const over = invoice(q, { tvaPct: 0, payments: [{ amount: q.price + 400 }] });
  assert.equal(over.reste, -400);
});
