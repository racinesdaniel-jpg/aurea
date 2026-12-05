/* Pruebas de los códigos promocionales y la oferta de pago (node --test). */
const test = require("node:test");
const assert = require("node:assert");
const { normalizar, valido, estadoCodigo, calcularOferta } = require("../promos")._test;
const DIA = 864e5, AHORA = 1e13;
const S = { priceM: 10.99, priceA: 96.99, trialDays: 30, trialCard: true };

test("Códigos: se escriben sin importar mayúsculas, espacios ni tildes", () => {
  assert.strictEqual(normalizar(" Almeida&Consultores "), "ALMEIDA&CONSULTORES");
  assert.strictEqual(normalizar("Áurea 2027"), "AUREA2027");
  assert.ok(valido("ALMEIDA&CONSULTORES"));
  assert.ok(!valido("AB"));
  assert.ok(!valido("A/B/C"));
});

test("Códigos: vencidos, agotados o apagados no valen", () => {
  assert.strictEqual(estadoCodigo({ tipo: "prueba", dias: 60 }, AHORA), "");
  assert.strictEqual(estadoCodigo({ tipo: "prueba", dias: 60, activo: false }, AHORA), "no-existe");
  assert.strictEqual(estadoCodigo({ tipo: "prueba", dias: 60, vence: AHORA - 1 }, AHORA), "vencido");
  assert.strictEqual(estadoCodigo({ tipo: "descuento", pct: 20, maxUsos: 5, usos: 5 }, AHORA), "agotado");
  assert.strictEqual(estadoCodigo({ tipo: "descuento", pct: 100 }, AHORA), "no-existe");
  assert.strictEqual(estadoCodigo(undefined, AHORA), "no-existe");
});

test("Oferta: cuenta nueva con tarjeta obligatoria recibe los días de prueba de Configuración", () => {
  assert.deepStrictEqual(calcularOferta("mensual", S, {}, AHORA), { plan: "mensual", precio: 10.99, dias: 30, desc: null, ciclos: 0 });
  assert.strictEqual(calcularOferta("mensual", { ...S, trialCard: false }, {}, AHORA).dias, 0);
});

test("Oferta: el código Almeida&Consultores da 60 días antes del primer cobro, una sola vez", () => {
  const sub = { promo: { codigo: "ALMEIDA&CONSULTORES", tipo: "prueba", dias: 60 } };
  assert.strictEqual(calcularOferta("anual", S, sub, AHORA).dias, 60);
  assert.strictEqual(calcularOferta("anual", S, { ...sub, pruebaUsada: true, promoPruebaUsada: true }, AHORA).dias, 0);
  // Ya usada con PayPal antes de existir promoPruebaUsada
  const viejo = { promo: { ...sub.promo, at: AHORA - 90 * DIA }, pruebaUsada: true, paypalSub: "I-1", trialEnd: AHORA - 20 * DIA };
  assert.strictEqual(calcularOferta("anual", S, viejo, AHORA).dias, 0);
});

test("Oferta: con una prueba vigente, el primer cobro espera a que termine", () => {
  assert.strictEqual(calcularOferta("mensual", S, { trialEnd: AHORA + 10.2 * DIA }, AHORA).dias, 11);
  assert.strictEqual(calcularOferta("mensual", S, { trialEnd: AHORA - DIA }, AHORA).dias, 0);
});

test("Oferta: descuento en los primeros cobros o en todos", () => {
  const o = calcularOferta("mensual", S, { promo: { tipo: "descuento", pct: 50, ciclos: 3 }, promoCobros: 1 }, AHORA);
  assert.strictEqual(o.desc, 5.5);
  assert.strictEqual(o.ciclos, 2);
  assert.strictEqual(calcularOferta("mensual", S, { promo: { tipo: "descuento", pct: 50, ciclos: 3 }, promoCobros: 3 }, AHORA).desc, null);
  const t = calcularOferta("anual", S, { promo: { tipo: "descuento", pct: 20, ciclos: 0 }, promoCobros: 9 }, AHORA);
  assert.strictEqual(t.desc, 77.59);
  assert.strictEqual(t.ciclos, 0);
});

test("Oferta: con 0 días de prueba en Configuración no hay prueba (se cobra desde el inicio)", () => {
  const o = calcularOferta("mensual", Object.assign({}, S, { trialDays: 0 }), {}, AHORA);
  assert.strictEqual(o.dias, 0);
  assert.strictEqual(calcularOferta("mensual", Object.assign({}, S, { trialDays: undefined }), {}, AHORA).dias, 30);
});

test("Oferta: un código de prueba vale aunque Configuración tenga 0 días o la cuenta ya haya pagado o probado antes", () => {
  const promo = { codigo: "AUREAMENTOR-DICIEMBRE2025", tipo: "prueba", dias: 30, at: AHORA - DIA };
  assert.strictEqual(calcularOferta("mensual", { ...S, trialDays: 0 }, { promo }, AHORA).dias, 30);
  assert.strictEqual(calcularOferta("mensual", { ...S, trialDays: 0 }, { promo, pruebaUsada: true, trialEnd: AHORA - 5 * DIA }, AHORA).dias, 30);
});
