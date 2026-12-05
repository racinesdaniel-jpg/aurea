/* Códigos promocionales y oferta de pago de cada persona.
   - promos/{CODIGO}: los crea el administrador (Admin → Configuración). Tipos:
       «prueba»:    días de prueba (p. ej. 60 = dos meses). Con «sinTarjeta» la prueba empieza al canjearlo, sin registrar tarjeta.
       «descuento»: porcentaje de descuento en los primeros `ciclos` cobros (0 = en todos los cobros).
   - subs/{uid}.promo: el código que canjeó la persona (uno por cuenta). Solo lo escribe el servidor.
   - La oferta (días de prueba antes del primer cobro y precio con descuento) se calcula siempre aquí, nunca en el navegador. */
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore } = require("firebase-admin/firestore");

const DIA = 864e5;
const db = () => getFirestore();

/* «Almeida&Consultores » → «ALMEIDA&CONSULTORES» */
function normalizar(c) {
  return String(c == null ? "" : c).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, "");
}
const valido = (c) => /^[A-Z0-9&._-]{3,40}$/.test(c);

/* ¿El código está vigente? Devuelve el motivo si no lo está. */
function estadoCodigo(p, ahora) {
  if (!p || p.activo === false) return "no-existe";
  if (p.vence && +p.vence < ahora) return "vencido";
  if (+p.maxUsos > 0 && (+p.usos || 0) >= +p.maxUsos) return "agotado";
  if (p.tipo === "prueba" && !(+p.dias > 0)) return "no-existe";
  if (p.tipo === "descuento" && !(+p.pct > 0 && +p.pct < 100)) return "no-existe";
  if (p.tipo !== "prueba" && p.tipo !== "descuento") return "no-existe";
  return "";
}

/* Precio con descuento, redondeado a centavos. */
const conDescuento = (precio, pct) => Math.round(precio * (100 - pct)) / 100;

/* Oferta para una persona y un plan:
   dias  = días sin cobro antes del primer cobro (prueba con tarjeta)
   precio = precio normal del plan; desc = precio con descuento (o null); ciclos = cobros con descuento (0 = todos).
   Reglas de la prueba:
   - Si ya tiene una prueba vigente (de antes o de un código sin tarjeta), el primer cobro espera a que termine.
   - Si no, un código de prueba da sus días (una sola vez por cuenta: promoPruebaUsada), aunque la cuenta ya haya tenido otra prueba.
   - Si no, con «pedir tarjeta» activo, la cuenta que nunca tuvo prueba recibe los días de prueba de Configuración. */
function calcularOferta(plan, s, sub, ahora) {
  const precio = plan === "anual" ? +s.priceA : +s.priceM;
  const promo = sub.promo || null;
  let dias = 0;
  // Prueba de código ya usada (o usada con PayPal antes de existir promoPruebaUsada)
  const promoUsada = !!sub.promoPruebaUsada || !!(promo && sub.pruebaUsada && sub.paypalSub && typeof sub.trialEnd === "number" && sub.trialEnd > (+promo.at || 0));
  if (typeof sub.trialEnd === "number" && sub.trialEnd > ahora) dias = Math.ceil((sub.trialEnd - ahora) / DIA);
  else if (!promoUsada && promo && promo.tipo === "prueba" && !promo.sinTarjeta) dias = Math.round(+promo.dias);
  else if (!sub.pruebaUsada && s.trialCard && sub.trialEnd == null) dias = Math.round(s.trialDays != null ? +s.trialDays : 30);
  dias = Math.max(0, Math.min(365, dias || 0));
  let desc = null, ciclos = 0;
  if (promo && promo.tipo === "descuento" && +promo.pct > 0 && +promo.pct < 100) {
    const hechos = +sub.promoCobros || 0;
    ciclos = Math.max(0, Math.round(+promo.ciclos || 0));
    if (ciclos === 0 || hechos < ciclos) { desc = conDescuento(precio, +promo.pct); if (ciclos) ciclos -= hechos; }
    else ciclos = 0;
  }
  return { plan, precio, dias, desc, ciclos };
}

/* La persona canjea un código. */
exports.canjearCodigo = onCall({ region: "us-central1", maxInstances: 5, timeoutSeconds: 20, memory: "256MiB" }, async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const en = !!(req.data && req.data.lang === "en");
  const T = (es, ing) => (en ? ing : es);
  const codigo = normalizar(req.data && req.data.codigo);
  if (!valido(codigo)) throw new HttpsError("invalid-argument", T("Ese código no existe.", "That code does not exist."));
  const uid = req.auth.uid;
  const pRef = db().doc("promos/" + codigo), sRef = db().doc("subs/" + uid);
  const cfg = (await db().doc("settings/app").get()).data() || {};
  return db().runTransaction(async (t) => {
    const [pS, sS] = await Promise.all([t.get(pRef), t.get(sRef)]);
    const p = pS.data(), sub = sS.data() || {}, ahora = Date.now();
    if (sub.promo) {
      if (sub.promo.codigo === codigo) return { promo: sub.promo, trialEnd: sub.trialEnd || null };
      throw new HttpsError("failed-precondition", T("Ya usaste un código en tu cuenta.", "You already used a code on your account."));
    }
    const e = estadoCodigo(p, ahora);
    if (e) throw new HttpsError("failed-precondition", ({ vencido: T("Este código ya venció.", "This code has expired."), agotado: T("Este código ya no tiene cupos.", "This code has no uses left.") })[e] || T("Ese código no existe.", "That code does not exist."));
    const activa = sub.active === true && !sub.enPrueba && !(sub.currentPeriodEnd && sub.currentPeriodEnd < ahora);
    // Un código de prueba sirve a cualquier cuenta sin suscripción pagada activa (aunque ya haya tenido una prueba o la prueba de Configuración sea de 0 días).
    if (p.tipo === "prueba" && activa) throw new HttpsError("failed-precondition", T("Este código es para cuentas que aún no empiezan su suscripción.", "This code is for accounts that have not started their subscription yet."));
    const promo = { codigo, tipo: p.tipo, at: ahora };
    if (p.tipo === "prueba") { promo.dias = Math.round(+p.dias); promo.sinTarjeta = !!p.sinTarjeta || !cfg.trialCard; }
    else { promo.pct = +p.pct; promo.ciclos = Math.max(0, Math.round(+p.ciclos || 0)); }
    const upd = { promo, updatedAt: ahora };
    // Código de prueba sin tarjeta (o sin la opción de pedir tarjeta): la prueba empieza ya, o se alarga si estaba vigente
    if (p.tipo === "prueba" && promo.sinTarjeta) {
      const base = typeof sub.trialEnd === "number" && sub.trialEnd > ahora ? sub.trialEnd : ahora;
      upd.trialEnd = base + promo.dias * DIA;
    }
    t.set(sRef, upd, { merge: true });
    t.update(pRef, { usos: (+p.usos || 0) + 1, ultimoUso: ahora });
    t.set(db().doc("promos/" + codigo + "/usos/" + uid), { email: req.auth.token.email || "", at: ahora });
    return { promo, trialEnd: upd.trialEnd || sub.trialEnd || null };
  });
});

exports.calcularOferta = calcularOferta;
exports.normalizar = normalizar;
exports._test = { normalizar, valido, estadoCodigo, calcularOferta, conDescuento };
