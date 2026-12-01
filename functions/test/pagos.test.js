/* Pruebas de las reglas de pago (node --test). No llaman a PayPal, Payphone ni Firestore. */
const test = require("node:test");
const assert = require("node:assert");
const { montos, nuevoFin, planAceptado } = require("../pagos")._test;

const precios = { priceM: 14.45, priceA: 139.6 };

test("PayPal: acepta el plan nuevo con el precio vigente", () => {
  assert.ok(planAceptado("live_mensual_1445", "live", precios, false));
  assert.ok(planAceptado("live_anual_13960", "live", precios, false));
});

test("PayPal: rechaza un plan viejo (por ejemplo el de $1) en una suscripción nueva", () => {
  assert.ok(!planAceptado("live_mensual_100", "live", precios, false));
  assert.ok(!planAceptado("live_anual_7900", "live", precios, false));
});

test("PayPal: una renovación de una suscripción que ya era de la persona conserva su precio", () => {
  assert.ok(planAceptado("live_mensual_999", "live", precios, true));
});

test("PayPal: nunca acepta planes de otro entorno ni claves raras", () => {
  assert.ok(!planAceptado("sandbox_mensual_1445", "live", precios, false));
  assert.ok(!planAceptado("sandbox_mensual_1445", "live", precios, true));
  assert.ok(!planAceptado("product_live", "live", precios, true));
  assert.ok(!planAceptado("", "live", precios, true));
  assert.ok(!planAceptado("live_mensual_0", "live", { priceM: 0 }, false));
});

test("Payphone: montos con IVA incluido suman el total", () => {
  const m = montos(14.45, 15);
  assert.strictEqual(m.amount, 1445);
  assert.strictEqual(m.amountWithTax + m.tax, 1445);
  assert.strictEqual(montos(10, 0).amountWithoutTax, 1000);
});

test("Fin de período: un mes o un año desde hoy", () => {
  const ahora = Date.now();
  assert.ok(nuevoFin(0, "mensual") > ahora + 27 * 864e5);
  assert.ok(nuevoFin(0, "anual") > ahora + 364 * 864e5);
});

const { leerClave, claveOferta, ciclosPayPal } = require("../pagos")._test;

test("PayPal: la clave de una oferta con prueba y descuento se lee de vuelta", () => {
  const of = { plan: "mensual", precio: 10.99, dias: 60, desc: 5.5, ciclos: 3 };
  const k = claveOferta("live", of);
  assert.strictEqual(k, "live_mensual_1099_t60_d550x3");
  assert.deepStrictEqual(leerClave(k), { env: "live", plan: "mensual", cents: 1099, dias: 60, descCents: 550, ciclos: 3 });
  assert.strictEqual(claveOferta("live", { plan: "anual", precio: 96.99, dias: 0, desc: null, ciclos: 0 }), "live_anual_9699");
  // descuento en todos los cobros: el cobro normal ya es el precio con descuento
  assert.strictEqual(claveOferta("live", { plan: "mensual", precio: 10, dias: 30, desc: 8, ciclos: 0 }), "live_mensual_800_t30");
});

test("PayPal: una suscripción nueva con prueba solo se acepta con la oferta preparada para esa persona", () => {
  const p = { priceM: 10.99, priceA: 96.99 };
  assert.ok(planAceptado("live_mensual_1099_t30", "live", p, false, "live_mensual_1099_t30"));
  assert.ok(!planAceptado("live_mensual_1099_t90", "live", p, false, "live_mensual_1099_t30"));
  assert.ok(!planAceptado("live_mensual_1099_t30", "live", p, false, undefined));
  assert.ok(planAceptado("live_mensual_1099", "live", p, false, "live_mensual_1099_t30"));
  assert.ok(planAceptado("live_mensual_550_t60", "live", p, true));
});

test("PayPal: ciclos de cobro con prueba, descuento y cobro normal", () => {
  const c = ciclosPayPal({ plan: "mensual", precio: 10.99, dias: 30, desc: 5.5, ciclos: 2 });
  assert.strictEqual(c.length, 3);
  assert.deepStrictEqual(c.map((x) => [x.tenure_type, x.sequence, x.total_cycles]), [["TRIAL", 1, 1], ["TRIAL", 2, 2], ["REGULAR", 3, 0]]);
  assert.strictEqual(c[0].frequency.interval_count, 30);
  assert.ok(!c[0].pricing_scheme);
  assert.strictEqual(c[1].pricing_scheme.fixed_price.value, "5.50");
  assert.strictEqual(c[2].pricing_scheme.fixed_price.value, "10.99");
  assert.strictEqual(ciclosPayPal({ plan: "anual", precio: 96.99, dias: 0, desc: null, ciclos: 0 }).length, 1);
});
