// deno-lint-ignore-file no-explicit-any
// Edge Function `tienda`: el servidor de la tienda en línea de ZAHAV Joyas.
//
// Quién la llama:
// - El servidor de la tienda (Next.js en Vercel), con el header x-tienda-llave: catálogo, cuentas, pedidos y pagos.
//   El navegador nunca ve la llave ni habla con esta función.
// - Mercado Pago, en ?accion=webhook (sin llave: cada aviso se confirma consultando el pago en la API de MP).
// - pg_cron y el ERP, con x-sync-key: corrida periódica (pagos, guías, correos), precios de ML y pruebas de conexión.
//
// Secretos (Access Token de MP, token de Envia, API key de Resend) viven en private.tienda_secretos y se pegan desde el ERP.
import { createClient } from "npm:@supabase/supabase-js@2.49.0";

type Json = Record<string, any>;
type Ctx = {
  cfg: Json;
  secretos: { mp_access_token?: string; envia_token?: string; resend_key?: string };
  llave: string;
  sync: string;
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const sb = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const FN_URL = `${SUPABASE_URL}/functions/v1/tienda`;
const MP = "https://api.mercadopago.com";
const ENVIA = "https://api.envia.com";
const ML = "https://api.mercadolibre.com";
const RESEND = "https://api.resend.com";

// ---------------------------------------------------------------- utilidades
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body ?? null), { status, headers: { "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : v == null ? "" : String(v).slice(0, max));
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const esUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const digitos = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const tel10 = (s: unknown) => digitos(s).slice(-10);
const msg = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 300);

/** Comparación en tiempo constante (llaves). */
function igual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function pesos(n: unknown) {
  const x = Number(n) || 0;
  const dec = Number.isInteger(x) ? 0 : 2;
  return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: dec, maximumFractionDigits: dec }).format(x);
}
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
/** Fecha con la zona de CDMX (UTC-6, sin horario de verano), como la pide Mercado Pago. */
const isoMx = (d: Date) => new Date(d.getTime() - 6 * 3600_000).toISOString().replace("Z", "-06:00");

type Resp = { ok: boolean; status: number; body: any; text: string };
async function pedir(url: string, init: RequestInit & { timeout?: number } = {}): Promise<Resp> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), init.timeout ?? 20_000);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body, text };
  } catch (e) {
    return { ok: false, status: 0, body: null, text: msg(e) };
  } finally {
    clearTimeout(t);
  }
}

async function rpc<T = any>(fn: string, args: Json = {}): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

async function pool<T>(items: T[], size: number, fn: (t: T) => Promise<void>, errores: string[], seguir = () => true) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length && seguir()) {
        const it = items[i++];
        try {
          await fn(it);
        } catch (e) {
          errores.push(msg(e));
        }
      }
    }),
  );
}

/** Trabajo que sigue después de responder (avisos de MP: hay que contestar rápido). */
function enSegundoPlano(p: Promise<unknown>) {
  const seguro = p.catch((e) => console.error("segundo plano:", e));
  (globalThis as any).EdgeRuntime?.waitUntil?.(seguro);
}

let ctxCache: { at: number; ctx: Ctx } | null = null;
async function contexto(fresco = false): Promise<Ctx> {
  if (!fresco && ctxCache && Date.now() - ctxCache.at < 60_000) return ctxCache.ctx;
  const ctx = await rpc<Ctx>("tienda_srv_contexto");
  if (!ctx?.llave || !ctx?.sync) throw new Error("tienda_srv_contexto incompleto");
  ctx.secretos = ctx.secretos ?? {};
  ctxCache = { at: Date.now(), ctx };
  return ctx;
}

const baseUrl = (ctx: Ctx) => String(ctx.cfg.url || "").replace(/\/+$/, "");
const dominioRemitente = (ctx: Ctx) => (String(ctx.cfg.remitente || "").match(/@([^>\s]+)/)?.[1] ?? "").toLowerCase();
const correosDueno = (ctx: Ctx) =>
  String(ctx.cfg.correo_avisos || ctx.cfg.origen?.email || "")
    .split(/[\s,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(x));

// ---------------------------------------------------------------- códigos postales (Envia geocodes, sin llave)
const ESTADOS: Record<string, string> = {
  AG: "Aguascalientes", BC: "Baja California", BS: "Baja California Sur", CM: "Campeche", CS: "Chiapas",
  CH: "Chihuahua", CX: "Ciudad de México", CO: "Coahuila", CL: "Colima", DG: "Durango", EM: "Estado de México",
  GT: "Guanajuato", GR: "Guerrero", HG: "Hidalgo", JA: "Jalisco", MI: "Michoacán", MO: "Morelos", NA: "Nayarit",
  NL: "Nuevo León", OA: "Oaxaca", PU: "Puebla", QT: "Querétaro", QR: "Quintana Roo", SL: "San Luis Potosí",
  SI: "Sinaloa", SO: "Sonora", TB: "Tabasco", TM: "Tamaulipas", TL: "Tlaxcala", VE: "Veracruz", YU: "Yucatán",
  ZA: "Zacatecas",
};
const cpCache = new Map<string, { at: number; v: Json }>();

async function buscarCP(cpIn: string): Promise<Json> {
  const cp = digitos(cpIn);
  if (!/^\d{5}$/.test(cp)) return { ok: false, error: "El código postal debe tener 5 dígitos." };
  const c = cpCache.get(cp);
  if (c && Date.now() - c.at < 86400_000) return c.v;
  const r = await pedir(`https://geocodes.envia.com/zipcode/MX/${cp}`, { timeout: 8_000 });
  if (!r.ok || !Array.isArray(r.body)) {
    return { ok: false, temporal: true, error: "No pudimos revisar el código postal. Escribe los datos a mano." };
  }
  let v: Json;
  if (!r.body.length) v = { ok: false, error: "Ese código postal no existe. Revísalo." };
  else {
    const f = r.body[0];
    const code = f?.state?.code?.["2digit"] ?? "";
    v = {
      ok: true,
      cp,
      estado: ESTADOS[code] ?? f?.state?.name ?? "",
      estado_codigo: code,
      municipio: f?.regions?.region_2 || f?.locality || "",
      ciudad: f?.locality || "",
      colonias: [...new Set(r.body.flatMap((x: Json) => (Array.isArray(x?.suburbs) ? x.suburbs : [])))].sort((a, b) =>
        String(a).localeCompare(String(b), "es")
      ),
    };
  }
  cpCache.set(cp, { at: Date.now(), v });
  return v;
}

// ---------------------------------------------------------------- correo (Resend)
async function enviarCorreo(ctx: Ctx, para: string[], asunto: string, html: string, texto: string, responderA?: string[]) {
  const key = ctx.secretos.resend_key;
  if (!key) return { ok: false, error: "Falta configurar el correo (API key de Resend) en el ERP → Tienda." };
  if (!para.length) return { ok: false, error: "Falta configurar el correo de avisos del dueño en el ERP → Tienda." };
  const r = await pedir(`${RESEND}/emails`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": "zahav-tienda/1.0" },
    body: JSON.stringify({
      from: ctx.cfg.remitente,
      to: para,
      subject: asunto,
      html,
      text: texto,
      reply_to: responderA?.length ? responderA : undefined,
    }),
  });
  if (!r.ok) return { ok: false, error: `Resend ${r.status}: ${str(r.body?.message ?? r.text, 300)}` };
  return { ok: true };
}

const DORADO = "#a8874f";

function plantilla(ctx: Ctx, titulo: string, cuerpo: string, previa = "") {
  const url = baseUrl(ctx);
  const n = ctx.cfg.negocio ?? {};
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title></head>
<body style="margin:0;padding:0;background:#f3f0ea;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1d1d1d">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(previa)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f0ea;padding:24px 10px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff">
<tr><td style="background:#111111;padding:24px 28px;text-align:center">
<a href="${esc(url)}" style="color:#e2cc9a;text-decoration:none;font-family:Georgia,'Times New Roman',serif;font-size:24px;letter-spacing:6px">ZAHAV</a>
<div style="color:#b59a68;font-size:10px;letter-spacing:6px;margin-top:4px">JOYAS</div></td></tr>
<tr><td style="padding:30px 28px 26px">${cuerpo}</td></tr>
<tr><td style="padding:18px 28px;background:#faf8f4;color:#7b7b7b;font-size:12px;line-height:1.6;text-align:center">
${esc(n.nombre || "ZAHAV Joyas")} · ${esc(n.ciudad || "Ciudad de México")}<br>
<a href="${esc(url)}" style="color:#7b7b7b">${esc(url.replace(/^https?:\/\//, ""))}</a></td></tr>
</table></td></tr></table></body></html>`;
}

const h1 = (t: string) =>
  `<h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:24px;line-height:1.3;margin:0 0 12px">${t}</h1>`;
const p = (t: string) => `<p style="font-size:15px;line-height:1.6;margin:0 0 14px">${t}</p>`;
const boton = (href: string, t: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0"><tr><td style="background:#111111;border-radius:2px">
<a href="${esc(href)}" style="display:inline-block;padding:13px 26px;color:#ffffff;text-decoration:none;font-size:14px;letter-spacing:1px">${t}</a></td></tr></table>`;
const subtitulo = (t: string) =>
  `<div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${DORADO};margin:24px 0 8px">${t}</div>`;

const detallePieza = (i: Json) => [i.color, i.talla ? `Talla ${i.talla}` : null].filter(Boolean).join(" · ");

function tiempoPieza(i: Json, ctx: Ctx, paraDueno = false) {
  const disp = i.disponibilidad ?? i.disp;
  if (paraDueno) {
    if (disp === "inmediata") return "Disponible: enviar en cuanto esté la guía";
    if (disp === "fabricacion") return `Fabricar (${i.dias ?? "?"} días hábiles)`;
    if (disp === "sobre_pedido") return "Sobre pedido: solo hay en Full, hay que fabricarla o surtirla";
    return String(disp ?? "");
  }
  if (disp === "inmediata") return `Lista para enviar · ${ctx.cfg.inmediata_dias ?? "1 a 2 días hábiles"}`;
  if (disp === "fabricacion") return `Se fabrica para ti · ${i.dias ?? ""} días hábiles`;
  if (disp === "sobre_pedido") return `Sobre pedido · ${ctx.cfg.sobre_pedido_dias ?? "5 a 8 días hábiles"}`;
  return "";
}

function tablaPiezas(ped: Json, ctx: Ctx, modo: "cliente" | "dueno" | "simple") {
  const filas = (ped.items as Json[]).map((i) => {
    const t = modo === "simple" ? "" : tiempoPieza(i, ctx, modo === "dueno");
    return `<tr>
<td width="70" style="padding:12px 0;border-bottom:1px solid #eeeeee;vertical-align:top">${
      i.imagen ? `<img src="${esc(i.imagen)}" width="60" height="60" alt="" style="display:block;width:60px;height:60px;object-fit:cover">` : ""
    }</td>
<td style="padding:12px 10px;border-bottom:1px solid #eeeeee;vertical-align:top;font-size:14px;line-height:1.45">${esc(i.titulo)}
<div style="color:#777777;font-size:12px">${esc(detallePieza(i))}</div>${t ? `<div style="color:${DORADO};font-size:12px">${esc(t)}</div>` : ""}</td>
<td style="padding:12px 0;border-bottom:1px solid #eeeeee;vertical-align:top;text-align:right;white-space:nowrap;font-size:14px">${
      Number(i.cantidad) > 1 ? `${i.cantidad} × ` : ""
    }${pesos(i.precio)}</td></tr>`;
  }).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${filas}</table>`;
}

function tablaTotales(ped: Json) {
  const fila = (a: string, b: string, fuerte = false) =>
    `<tr><td style="padding:4px 0;font-size:${fuerte ? 16 : 14}px;${fuerte ? "font-weight:bold" : "color:#555555"}">${a}</td>
<td style="padding:4px 0;text-align:right;font-size:${fuerte ? 16 : 14}px;${fuerte ? "font-weight:bold" : "color:#555555"}">${b}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px">
${fila("Subtotal", pesos(ped.subtotal))}${fila("Envío", Number(ped.envio) > 0 ? pesos(ped.envio) : "Gratis")}${fila("Total", pesos(ped.total), true)}
</table>${
    Number(ped.ahorro) > 0
      ? `<div style="margin-top:6px;font-size:13px;color:${DORADO}">Ahorraste ${pesos(ped.ahorro)} frente al precio en Mercado Libre.</div>`
      : ""
  }`;
}

function lineasDireccion(d: Json, conTelefono = true) {
  return [
    d.nombre,
    `${d.calle ?? ""} ${d.numero_ext ?? ""}${d.numero_int ? `, Int. ${d.numero_int}` : ""}`.trim(),
    d.colonia ? `Col. ${d.colonia}` : null,
    [d.municipio, d.estado].filter(Boolean).join(", "),
    d.cp ? `C.P. ${d.cp}` : null,
    d.referencias ? `Referencias: ${d.referencias}` : null,
    conTelefono && d.telefono ? `Tel. ${d.telefono}` : null,
  ].filter(Boolean) as string[];
}

function whatsapp(ctx: Ctx) {
  const n = digitos(ctx.cfg.negocio?.whatsapp);
  if (n.length < 10) return null;
  return `https://wa.me/${n.length === 10 ? "52" + n : n}`;
}

const metodoPago = (ped: Json) => {
  const tipos: Json = { credit_card: "tarjeta de crédito", debit_card: "tarjeta de débito", account_money: "saldo de Mercado Pago",
    digital_currency: "Mercado Crédito", digital_wallet: "billetera digital", prepaid_card: "tarjeta prepagada" };
  const t = tipos[ped.mp_tipo] ?? ped.mp_tipo ?? "";
  const metodo = ped.mp_metodo && !String(t).includes(ped.mp_metodo) ? ` (${ped.mp_metodo})` : "";
  const cuotas = Number(ped.mp_cuotas) > 1 ? `, ${ped.mp_cuotas} meses` : "";
  return `${t}${metodo}${cuotas}`.trim();
};

async function correoPedido(ctx: Ctx, ped: Json, tipo: "cliente" | "dueno" | "envio") {
  const url = baseUrl(ctx);
  const linkPedido = `${url}/pedido/${ped.token}`;
  const nombre = String(ped.nombre ?? "").trim().split(/\s+/)[0] ?? "";
  const d = ped.direccion ?? {};
  const wa = whatsapp(ctx);
  const dueno = correosDueno(ctx);
  let asunto = "", cuerpo = "", texto = "", para: string[] = [], responder: string[] = [];

  if (tipo === "cliente") {
    para = [ped.email];
    responder = dueno;
    asunto = `Confirmación de tu pedido ${ped.folio} · ZAHAV Joyas`;
    cuerpo = h1(`¡Gracias por tu compra${nombre ? `, ${esc(nombre)}` : ""}!`) +
      p(`Recibimos tu pago del pedido <b>${esc(ped.folio)}</b>. Ya estamos preparando tus piezas.`) +
      tablaPiezas(ped, ctx, "cliente") + tablaTotales(ped) +
      subtitulo("Envío a") +
      `<div style="font-size:14px;line-height:1.6;color:#333333">${lineasDireccion(d).map(esc).join("<br>")}</div>` +
      p(`<br>Te avisaremos por correo cuando salga tu pedido, con su número de guía para que lo rastrees.`) +
      boton(linkPedido, "VER MI PEDIDO") +
      (wa ? p(`¿Tienes dudas? <a href="${esc(wa)}" style="color:${DORADO}">Escríbenos por WhatsApp</a> o responde este correo.`) :
        p("¿Tienes dudas? Responde este correo."));
    texto = `¡Gracias por tu compra! Recibimos tu pago del pedido ${ped.folio}.\n\n` +
      (ped.items as Json[]).map((i) => `- ${i.titulo} ${detallePieza(i)} × ${i.cantidad}: ${pesos(i.precio)}`).join("\n") +
      `\n\nEnvío: ${Number(ped.envio) > 0 ? pesos(ped.envio) : "Gratis"}\nTotal: ${pesos(ped.total)}\n\nEnvío a:\n${lineasDireccion(d).join("\n")}\n\nVer tu pedido: ${linkPedido}`;
  } else if (tipo === "dueno") {
    para = dueno;
    responder = [ped.email];
    const guiaOk = ped.guia_estado === "generada" && ped.guia_pdf;
    asunto = `Nueva venta ${ped.folio} · ${pesos(ped.total)}${guiaOk ? "" : " · guía pendiente"}`;
    const guia = guiaOk
      ? subtitulo("Guía de envío") +
        `<div style="font-size:14px;line-height:1.7">${esc(ped.guia_paqueteria ?? "")} · ${esc(ped.guia_servicio ?? "")}<br>
Número de guía: <b>${esc(ped.guia_numero)}</b>${ped.guia_costo ? `<br>Costo: ${pesos(ped.guia_costo)}` : ""}</div>` +
        boton(ped.guia_pdf, "DESCARGAR GUÍA (PDF)")
      : `<div style="margin:18px 0;padding:14px 16px;background:#fff4f2;border-left:3px solid #c0392b;font-size:14px;line-height:1.6">
<b>No se pudo generar la guía automáticamente.</b><br>${esc(ped.guia_error ?? "Sin detalle")}<br>
Corrígelo y usa <b>Reintentar guía</b> en el ERP → Tienda, o genérala directo en Envia.</div>`;
    cuerpo = h1(`Nueva venta en la tienda · ${esc(ped.folio)}`) +
      p(`<b>${pesos(ped.total)}</b> pagados con Mercado Pago${metodoPago(ped) ? ` (${esc(metodoPago(ped))})` : ""}.` +
        (ped.mp_neto ? ` Te quedan ${pesos(ped.mp_neto)} después de comisiones.` : "")) +
      guia +
      subtitulo("Piezas") + tablaPiezas(ped, ctx, "dueno") + tablaTotales(ped) +
      subtitulo("Cliente") +
      `<div style="font-size:14px;line-height:1.7">${esc(ped.nombre)}<br>${esc(ped.email)}<br>Tel. ${esc(ped.telefono)}</div>` +
      subtitulo("Enviar a") +
      `<div style="font-size:14px;line-height:1.6">${lineasDireccion(d).map(esc).join("<br>")}</div>` +
      (ped.notas ? subtitulo("Notas del cliente") + `<div style="font-size:14px;line-height:1.6">${esc(ped.notas)}</div>` : "") +
      p(`<br><span style="color:#777777;font-size:13px">Quedó registrada en Ventas directas (canal tienda)${
        Array.isArray(ped.ventas_erp) && ped.ventas_erp.length ? `: ${ped.ventas_erp.map((x: number) => "#" + x).join(", ")}` : ""
      }. Pago de Mercado Pago ${esc(ped.mp_pago_id ?? "")}.</span>`);
    texto = `Nueva venta ${ped.folio}: ${pesos(ped.total)}\n` +
      (guiaOk ? `Guía ${ped.guia_paqueteria} ${ped.guia_numero}: ${ped.guia_pdf}\n` : `Guía pendiente: ${ped.guia_error ?? ""}\n`) +
      (ped.items as Json[]).map((i) => `- ${i.titulo} ${detallePieza(i)} × ${i.cantidad} (${tiempoPieza(i, ctx, true)})`).join("\n") +
      `\n\nCliente: ${ped.nombre}, ${ped.email}, ${ped.telefono}\nEnviar a:\n${lineasDireccion(d).join("\n")}` +
      (ped.notas ? `\n\nNotas: ${ped.notas}` : "");
  } else {
    para = [ped.email];
    responder = dueno;
    const rastreo = ped.guia_rastreo || (ped.guia_numero ? `https://envia.com/rastreo?label=${encodeURIComponent(ped.guia_numero)}` : linkPedido);
    asunto = `Tu pedido ${ped.folio} va en camino`;
    cuerpo = h1("Tu pedido va en camino") +
      p(`${nombre ? esc(nombre) + ", tu" : "Tu"} pedido <b>${esc(ped.folio)}</b> ya salió${ped.guia_paqueteria ? ` por <b>${esc(String(ped.guia_paqueteria).toUpperCase())}</b>` : ""}.`) +
      (ped.guia_numero ? p(`Número de guía: <b>${esc(ped.guia_numero)}</b>`) : "") +
      boton(rastreo, "RASTREAR MI ENVÍO") +
      tablaPiezas(ped, ctx, "simple") +
      subtitulo("Se entrega en") +
      `<div style="font-size:14px;line-height:1.6;color:#333333">${lineasDireccion(d, false).map(esc).join("<br>")}</div>` +
      (wa ? p(`<br>¿Tienes dudas? <a href="${esc(wa)}" style="color:${DORADO}">Escríbenos por WhatsApp</a>.`) : "");
    texto = `Tu pedido ${ped.folio} ya salió${ped.guia_paqueteria ? ` por ${ped.guia_paqueteria}` : ""}.\n` +
      (ped.guia_numero ? `Número de guía: ${ped.guia_numero}\n` : "") + `Rastrear: ${rastreo}\n`;
  }
  const html = plantilla(ctx, asunto, cuerpo, asunto);
  const r = await enviarCorreo(ctx, para, asunto, html, texto, responder);
  await rpc("tienda_srv_correo", { p_id: ped.id, p_tipo: tipo, p_ok: r.ok, p_error: r.ok ? null : r.error });
  return r;
}

async function mandarCodigo(ctx: Ctx, email: string, ip: string | null) {
  if (!ctx.secretos.resend_key) {
    return { ok: false, error: "Por ahora no podemos mandar códigos de acceso. Puedes comprar sin cuenta." };
  }
  const r = await rpc<Json>("tienda_srv_codigo", { p_email: email, p_ip: ip });
  if (!r?.ok) return r;
  const para = email.trim().toLowerCase();
  const asunto = `${r.codigo} es tu código para entrar a ZAHAV Joyas`;
  const html = plantilla(
    ctx,
    asunto,
    h1("Tu código para entrar") +
      p("Escribe este código en la tienda para entrar a tu cuenta:") +
      `<div style="font-family:Georgia,serif;font-size:36px;letter-spacing:12px;margin:18px 0 22px">${esc(r.codigo)}</div>` +
      p(`<span style="color:#777777;font-size:13px">Vence en 15 minutos. Si no lo pediste tú, ignora este correo.</span>`),
    `Tu código: ${r.codigo}`,
  );
  const env = await enviarCorreo(ctx, [para], asunto, html, `Tu código para entrar a ZAHAV Joyas: ${r.codigo}\nVence en 15 minutos.`);
  if (!env.ok) {
    console.error("codigo:", env.error);
    return { ok: false, error: "No pudimos mandar el código. Intenta de nuevo en unos minutos." };
  }
  return { ok: true };
}

// ---------------------------------------------------------------- Mercado Pago
async function crearPreferencia(ctx: Ctx, ref: string): Promise<{ url?: string; error?: string }> {
  const token = ctx.secretos.mp_access_token;
  if (!token) return { error: "Por el momento no podemos recibir pagos en línea." };
  const ped = await rpc<Json>("tienda_srv_pedido", { p_ref: ref });
  if (!ped) return { error: "No encontramos el pedido." };
  if (ped.estado !== "pendiente" || new Date(ped.expira).getTime() < Date.now() + 2 * 60_000) {
    return { error: "Este pedido ya no se puede pagar. Vuelve a armar tu carrito." };
  }
  const url = baseUrl(ctx);
  const items: Json[] = (ped.items as Json[]).map((i) => ({
    id: String(i.item_id),
    title: String(i.titulo).slice(0, 250),
    description: detallePieza(i) || undefined,
    picture_url: i.imagen || undefined,
    category_id: "fashion",
    quantity: Number(i.cantidad),
    currency_id: "MXN",
    unit_price: Number(i.precio),
  }));
  if (Number(ped.envio) > 0) {
    items.push({ id: "envio", title: "Envío", category_id: "services", quantity: 1, currency_id: "MXN", unit_price: Number(ped.envio) });
  }
  const [nombre, ...resto] = String(ped.nombre).trim().split(/\s+/);
  const d = ped.direccion ?? {};
  const excluir = Array.isArray(ctx.cfg.excluir_pagos) ? ctx.cfg.excluir_pagos : [];
  const body = {
    items,
    payer: {
      name: nombre,
      surname: resto.join(" ") || undefined,
      email: ped.email,
      phone: { number: tel10(ped.telefono) },
      address: { zip_code: d.cp, street_name: d.calle, street_number: d.numero_ext },
    },
    external_reference: ped.folio,
    notification_url: `${FN_URL}?accion=webhook`,
    back_urls: {
      success: `${url}/pedido/${ped.token}?pago=ok`,
      pending: `${url}/pedido/${ped.token}?pago=pendiente`,
      failure: `${url}/pedido/${ped.token}?pago=error`,
    },
    auto_return: "approved",
    payment_methods: {
      excluded_payment_types: excluir.map((id: string) => ({ id })),
      installments: Math.max(1, Math.min(24, Number(ctx.cfg.cuotas_max ?? 12) || 12)),
    },
    statement_descriptor: "ZAHAV JOYAS",
    expires: true,
    expiration_date_from: isoMx(new Date(Date.now() - 60_000)),
    expiration_date_to: isoMx(new Date(ped.expira)),
    metadata: { folio: ped.folio },
  };
  const r = await pedir(`${MP}/checkout/preferences`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok || !r.body?.id) {
    await rpc("tienda_srv_evento", { p_id: ped.id, p_tipo: "pago_error", p_detalle: { status: r.status, error: str(r.text, 600) } });
    return { error: "No pudimos abrir Mercado Pago. Intenta de nuevo en unos minutos." };
  }
  const link = token.startsWith("TEST-") ? (r.body.sandbox_init_point ?? r.body.init_point) : r.body.init_point;
  await rpc("tienda_srv_preferencia", { p_id: ped.id, p_pref: r.body.id, p_url: link });
  return { url: link };
}

type Conocido = { pago?: string | null; estado?: string | null };

/** Aplica el pago más relevante de un pedido: el último aprobado (o devuelto), si no, el último intento. */
async function conciliar(ctx: Ctx, folio: string, conocido?: Conocido): Promise<number[]> {
  const token = ctx.secretos.mp_access_token;
  if (!token) return [];
  const r = await pedir(
    `${MP}/v1/payments/search?external_reference=${encodeURIComponent(folio)}&sort=date_created&criteria=desc&limit=30`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!r.ok) throw new Error(`MP búsqueda ${folio}: ${r.status} ${str(r.text, 160)}`);
  const pagos = ((r.body?.results ?? []) as Json[]).filter((x) => x?.external_reference === folio);
  const elegido = pagos.find((x) => ["approved", "refunded", "charged_back"].includes(x.status)) ?? pagos[0];
  if (!elegido) return [];
  const res = await aplicarPago(elegido, conocido);
  return res?.nuevo && res.id ? [Number(res.id)] : [];
}

async function aplicarPago(pago: Json, conocido?: Conocido) {
  if (conocido && String(pago.id) === String(conocido.pago ?? "") && pago.status === conocido.estado) return null;
  return await rpc<Json>("tienda_srv_pago", { p_pago: pago });
}

async function webhook(url: URL, body: Json) {
  const ctx = await contexto();
  const token = ctx.secretos.mp_access_token;
  if (!token) return json({ ok: true });
  const tipo = String(url.searchParams.get("type") ?? url.searchParams.get("topic") ?? body?.type ?? body?.topic ?? "");
  let id = String(url.searchParams.get("data.id") ?? body?.data?.id ?? "");
  if (!id && url.searchParams.get("topic")) id = String(url.searchParams.get("id") ?? "");
  if (!id && typeof body?.resource === "string") id = body.resource.split("/").pop() ?? "";
  if (!/^\d{3,20}$/.test(id)) return json({ ok: true });
  const H = { Authorization: `Bearer ${token}` };
  const nuevos: number[] = [];
  if (tipo.startsWith("payment")) {
    const r = await pedir(`${MP}/v1/payments/${id}`, { headers: H });
    const folio = r.body?.external_reference;
    if (r.ok && typeof folio === "string" && folio.startsWith("ZJ-")) {
      const res = await aplicarPago(r.body);
      if (res?.nuevo && res.id) nuevos.push(Number(res.id));
    }
  } else if (tipo.startsWith("merchant_order")) {
    const r = await pedir(`${MP}/merchant_orders/${id}`, { headers: H });
    const folio = r.body?.external_reference;
    if (r.ok && typeof folio === "string" && folio.startsWith("ZJ-")) nuevos.push(...(await conciliar(ctx, folio)));
  }
  for (const n of nuevos) enSegundoPlano(procesar(ctx, n));
  return json({ ok: true });
}

// ---------------------------------------------------------------- guía de envío (Envia)
const errorEnvia = (r: Resp) =>
  str(r.body?.error?.description || r.body?.error?.message || r.body?.message || (r.status ? `HTTP ${r.status}` : r.text), 200);

async function generarGuia(ctx: Ctx, ped: Json) {
  const falla = (error: string, sinReintento = false) =>
    rpc("tienda_srv_guia", { p_id: ped.id, p_ok: false, p_datos: { error, sin_reintento: sinReintento } });
  const token = ctx.secretos.envia_token;
  if (!token) return await falla("Falta configurar Envia (token) en el ERP → Tienda.", true);
  const o = ctx.cfg.origen ?? {};
  const faltan = ["nombre", "telefono", "calle", "numero", "cp"].filter((k) => !String(o[k] ?? "").trim());
  if (faltan.length) return await falla(`Falta la dirección de origen (${faltan.join(", ")}) en el ERP → Tienda.`, true);
  const d = ped.direccion ?? {};
  const [geoO, geoD] = await Promise.all([buscarCP(String(o.cp)), buscarCP(String(d.cp))]);
  if (!geoO.ok) return await falla(`Código postal de origen ${o.cp}: ${geoO.error}`, !geoO.temporal);
  if (!geoD.ok) return await falla(`Código postal del cliente ${d.cp}: ${geoD.error} Revisa la dirección con el cliente.`, !geoD.temporal);

  const origen = {
    name: str(o.nombre, 60), company: str(o.empresa, 60) || undefined, email: str(o.email, 80) || undefined,
    phone: tel10(o.telefono), street: str(o.calle, 80), number: str(o.numero, 20), district: str(o.colonia, 60) || undefined,
    city: str(o.ciudad, 60) || geoO.municipio || geoO.ciudad, state: geoO.estado_codigo, country: "MX", postalCode: geoO.cp,
    reference: str(o.referencias, 80) || undefined,
  };
  const destino = {
    name: str(d.nombre, 60), email: ped.email, phone: tel10(d.telefono || ped.telefono), street: str(d.calle, 80),
    number: [d.numero_ext, d.numero_int ? `Int. ${d.numero_int}` : ""].filter(Boolean).join(" ").slice(0, 30),
    district: str(d.colonia, 60), city: str(d.municipio, 60) || geoD.municipio, state: geoD.estado_codigo, country: "MX",
    postalCode: geoD.cp, reference: str(d.referencias, 80) || undefined,
  };
  const pq = ctx.cfg.paquete ?? {};
  const paquete: Json = {
    type: "box", content: str(ctx.cfg.contenido || "Joyería", 40), amount: 1,
    weight: Number(pq.peso) || 0.5, weightUnit: "KG", lengthUnit: "CM",
    dimensions: { length: Number(pq.largo) || 15, width: Number(pq.ancho) || 12, height: Number(pq.alto) || 8 },
  };
  if (ctx.cfg.asegurar) {
    paquete.declaredValue = Number(ped.subtotal);
    paquete.additionalServices = [{ service: "envia_insurance", data: { amount: Number(ped.subtotal) } }];
  }
  const base = { origin: origen, destination: destino, packages: [paquete] };
  const H = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const paqueterias: string[] = (Array.isArray(ctx.cfg.paqueterias) && ctx.cfg.paqueterias.length
    ? ctx.cfg.paqueterias : ["estafeta", "fedex", "dhl"]).slice(0, 8);

  const cot = await Promise.all(paqueterias.map(async (c) => ({
    c,
    r: await pedir(`${ENVIA}/ship/rate/`, { method: "POST", headers: H, body: JSON.stringify({ ...base, shipment: { type: 1, carrier: c } }), timeout: 25_000 }),
  })));
  const opciones = cot
    .flatMap(({ r }) => (r.ok && Array.isArray(r.body?.data) ? r.body.data : []))
    .filter((x: Json) => x?.carrier && x?.service && Number(x.totalPrice) > 0)
    .sort((a: Json, b: Json) => Number(a.totalPrice) - Number(b.totalPrice));
  if (!opciones.length) {
    const sinAuth = cot.some(({ r }) => r.status === 401 || r.status === 403);
    return await falla(`Envia no dio cotizaciones. ${cot.map(({ c, r }) => `${c}: ${errorEnvia(r)}`).join(" | ")}`, sinAuth);
  }

  const intentos: string[] = [];
  for (const op of opciones.slice(0, 5)) {
    const r = await pedir(`${ENVIA}/ship/generate/`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        ...base,
        shipment: { type: 1, carrier: op.carrier, service: op.service },
        settings: { printFormat: "PDF", printSize: "STOCK_4X6", currency: "MXN", comments: ped.folio },
      }),
      timeout: 50_000,
    });
    const g = r.ok && r.body?.meta !== "error" ? r.body?.data?.[0] : null;
    if (g?.trackingNumber) {
      return await rpc("tienda_srv_guia", {
        p_id: ped.id,
        p_ok: true,
        p_datos: {
          numero: String(g.trackingNumber),
          paqueteria: g.carrier ?? op.carrier,
          servicio: op.serviceDescription ?? g.service ?? op.service,
          pdf: g.label ?? null,
          rastreo: g.trackUrl ?? `https://envia.com/rastreo?label=${encodeURIComponent(g.trackingNumber)}`,
          costo: g.totalPrice ?? op.totalPrice ?? null,
        },
      });
    }
    intentos.push(`${op.carrier}/${op.service}: ${errorEnvia(r)}`);
    if (r.body?.error?.code === 1172 || /QUOTE_ONLY/i.test(r.text)) continue; // solo cotiza: siguiente opción
    if (r.status === 0) {
      // Sin respuesta: la guía pudo haberse creado. No se reintenta para no pagar dos guías.
      return await falla(`Envia no respondió al generar la guía (${op.carrier}). Revisa en Envia si se creó antes de reintentar.`, true);
    }
    if (r.status === 401 || r.status === 403 || /saldo|balance|fondos|insufficient|crédito/i.test(r.text)) {
      return await falla(`Envia: ${errorEnvia(r)}`, true);
    }
  }
  return await falla(`No se pudo generar la guía. ${intentos.join(" | ")}`);
}

/** Lo que le falta a un pedido pagado: guía, correo al cliente, correo al dueño y aviso de envío. */
async function procesar(ctx: Ctx, id: number) {
  if (!(await rpc<boolean>("tienda_srv_tomar", { p_id: id }))) return;
  try {
    let ped = await rpc<Json>("tienda_srv_pedido", { p_ref: String(id) });
    if (!ped?.pagado_at || ped.estado === "reembolsado") return;
    if (ped.estado === "pagado" && ["pendiente", "error"].includes(ped.guia_estado) && Number(ped.guia_intentos) < 4) {
      try {
        await generarGuia(ctx, ped);
      } catch (e) {
        await rpc("tienda_srv_guia", { p_id: id, p_ok: false, p_datos: { error: "Error interno: " + msg(e) } });
      }
      ped = await rpc<Json>("tienda_srv_pedido", { p_ref: String(id) });
    }
    if (Number(ped.correo_intentos) >= 6) return;
    if (!ped.correo_cliente_at) await correoPedido(ctx, ped, "cliente");
    if (!ped.correo_dueno_at) await correoPedido(ctx, ped, "dueno");
    if (ped.estado === "enviado" && !ped.correo_envio_at) await correoPedido(ctx, ped, "envio");
  } finally {
    await rpc("tienda_srv_soltar", { p_id: id }).catch(() => {});
  }
}

// ---------------------------------------------------------------- precios y descripciones de Mercado Libre
async function tokenML(ctx: Ctx): Promise<string> {
  const leer = async () => {
    const d = await rpc<any>("meli_get_credentials");
    return (Array.isArray(d) ? d[0] : d) as Json;
  };
  let c = await leer();
  if (c?.access_token && c.expires_at && new Date(c.expires_at).getTime() - Date.now() > 10 * 60_000) return c.access_token;
  // meli-sync es quien renueva el token (el refresh_token es de un solo uso): se le pide y se vuelve a leer.
  await pedir(`${SUPABASE_URL}/functions/v1/meli-sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-sync-key": ctx.sync },
    body: JSON.stringify({ kind: "token" }),
    timeout: 30_000,
  });
  c = await leer();
  if (c?.access_token && c.expires_at && new Date(c.expires_at).getTime() - Date.now() > 60_000) return c.access_token;
  throw new Error("No hay token vigente de Mercado Libre");
}

async function mlGet(path: string, token: string): Promise<Resp> {
  for (let i = 0; ; i++) {
    const r = await pedir(`${ML}${path}`, { headers: { Authorization: `Bearer ${token}` }, timeout: 15_000 });
    if ((r.status === 429 || r.status >= 500 || r.status === 0) && i < 2) {
      await sleep(800 * (i + 1));
      continue;
    }
    return r;
  }
}

/** JSON con las llaves ordenadas (jsonb no guarda el orden), para comparar promociones. */
function canonico(x: unknown): string {
  if (Array.isArray(x)) return "[" + x.map(canonico).join(",") + "]";
  if (x && typeof x === "object") {
    return "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canonico((x as Json)[k])).join(",") + "}";
  }
  return JSON.stringify(x ?? null);
}
const numONulo = (x: unknown) => (x == null ? null : Number(x));
const fechaONula = (x: unknown) => (x == null ? null : Date.parse(String(x)));

/**
 * Precio de venta (con promoción) de cada publicación activa. Antes se escribía cada publicación en cada corrida
 * (~96 escrituras cada 30 min aunque nada cambiara); ahora solo se escribe la que cambió, y a las demás se les
 * renueva la marca de revisión en UNA sola escritura cuando ya tiene más de 12 h (la tienda deja de usar un
 * precio con más de 36 h sin revisar, ver tienda_catalogo).
 */
async function precios(ctx: Ctx) {
  const t0 = Date.now();
  const token = await tokenML(ctx);
  const { data: its, error } = await sb.from("meli_items")
    .select("item_id,sale_price,sale_regular,sale_promo,sale_hasta,sale_synced_at").eq("status", "active");
  if (error) throw new Error(error.message);
  const actual = new Map<string, Json>((its ?? []).map((i: Json) => [String(i.item_id), i]));
  const renovarAntesDe = Date.now() - 12 * 3600_000;
  const sinCambio: string[] = [];
  let n = 0, cambios = 0, promos = 0;
  const errores: string[] = [];
  await pool([...actual.keys()], 6, async (id) => {
    const r = await mlGet(`/items/${id}/sale_price?context=channel_marketplace`, token);
    if (r.status === 404) return;
    if (!r.ok) throw new Error(`${id}: ${r.status} ${str(r.text, 120)}`);
    const amount = Number(r.body?.amount ?? 0);
    const regular = r.body?.regular_amount != null ? Number(r.body.regular_amount) : null;
    const md = r.body?.metadata && typeof r.body.metadata === "object" ? r.body.metadata : null;
    const fin = r.body?.conditions?.end_time ?? md?.end_time ?? md?.promotion_end_date ?? null;
    const nuevo = {
      sale_price: amount > 0 ? amount : null,
      sale_regular: regular && regular > amount ? regular : null,
      sale_promo: md && Object.keys(md).length ? md : null,
      sale_hasta: fin && !isNaN(Date.parse(fin)) ? new Date(fin).toISOString() : null,
    };
    n++;
    if (regular && regular > amount) promos++;
    const a = actual.get(id) as Json;
    const igual = numONulo(a.sale_price) === nuevo.sale_price && numONulo(a.sale_regular) === nuevo.sale_regular &&
      fechaONula(a.sale_hasta) === fechaONula(nuevo.sale_hasta) && canonico(a.sale_promo) === canonico(nuevo.sale_promo);
    if (igual) {
      if (!a.sale_synced_at || Date.parse(a.sale_synced_at) < renovarAntesDe) sinCambio.push(id);
      return;
    }
    const { error: e } = await sb.from("meli_items").update({ ...nuevo, sale_synced_at: new Date().toISOString() }).eq("item_id", id);
    if (e) throw new Error(`${id}: ${e.message}`);
    cambios++;
  }, errores, () => Date.now() - t0 < 100_000);
  if (sinCambio.length) {
    const { error: e } = await sb.from("meli_items").update({ sale_synced_at: new Date().toISOString() }).in("item_id", sinCambio);
    if (e) errores.push(`marca de revisión: ${e.message}`);
  }
  const res = {
    at: new Date().toISOString(), publicaciones: n, actualizadas: cambios, renovadas: sinCambio.length,
    promociones: promos, errores: errores.slice(0, 5),
  };
  await rpc("tienda_srv_estado", { p_parche: { precios: res } });
  return { ok: true, ...res };
}

async function descripciones(ctx: Ctx) {
  const t0 = Date.now();
  const token = await tokenML(ctx);
  const limite = new Date(Date.now() - 6 * 86400_000).toISOString();
  const { data: its, error } = await sb.from("meli_items").select("item_id").eq("status", "active")
    .or(`descripcion_synced_at.is.null,descripcion_synced_at.lt.${limite}`).limit(150);
  if (error) throw new Error(error.message);
  let n = 0;
  const errores: string[] = [];
  await pool((its ?? []).map((i: Json) => String(i.item_id)), 5, async (id) => {
    const r = await mlGet(`/items/${id}/description`, token);
    if (!r.ok && r.status !== 404) throw new Error(`${id}: ${r.status} ${str(r.text, 120)}`);
    const texto = String(r.body?.plain_text ?? "").trim();
    const { error: e } = await sb.from("meli_items")
      .update({ descripcion: texto || null, descripcion_synced_at: new Date().toISOString() }).eq("item_id", id);
    if (e) throw new Error(`${id}: ${e.message}`);
    n++;
  }, errores, () => Date.now() - t0 < 100_000);
  return { ok: true, descripciones: n, errores: errores.slice(0, 10) };
}

// ---------------------------------------------------------------- pruebas de conexión y dominio de correo
async function probar(ctx: Ctx) {
  const est: Json = { probado_at: new Date().toISOString() };
  const mp = ctx.secretos.mp_access_token;
  if (mp) {
    const r = await pedir(`${MP}/users/me`, { headers: { Authorization: `Bearer ${mp}` } });
    est.mp = r.ok
      ? { ok: true, cuenta: r.body?.nickname ?? r.body?.email ?? String(r.body?.id ?? ""), sitio: r.body?.site_id ?? null, pruebas: mp.startsWith("TEST-") }
      : { ok: false, error: `Mercado Pago respondió ${r.status}: ${str(r.body?.message ?? r.text, 160)}` };
  } else est.mp = { ok: false, error: "Falta el Access Token de Mercado Pago." };

  const envia = ctx.secretos.envia_token;
  const o = ctx.cfg.origen ?? {};
  if (!envia) est.envia = { ok: false, error: "Falta el token de Envia." };
  else if (!o.cp) est.envia = { ok: false, error: "Falta la dirección de origen (código postal)." };
  else {
    const geo = await buscarCP(String(o.cp));
    if (!geo.ok) est.envia = { ok: false, error: `Código postal de origen: ${geo.error}` };
    else {
      const carrier = (Array.isArray(ctx.cfg.paqueterias) && ctx.cfg.paqueterias[0]) || "estafeta";
      const pq = ctx.cfg.paquete ?? {};
      const r = await pedir(`${ENVIA}/ship/rate/`, {
        method: "POST",
        headers: { Authorization: `Bearer ${envia}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: { name: o.nombre || "Prueba", phone: tel10(o.telefono) || "5500000000", street: o.calle || "Calle", number: String(o.numero || "1"),
            city: o.ciudad || geo.municipio, state: geo.estado_codigo, country: "MX", postalCode: geo.cp },
          destination: { name: "Prueba", phone: "5500000000", street: "Calle", number: "1", city: "Ciudad de México", state: "CX", country: "MX", postalCode: "06700" },
          packages: [{ type: "box", content: "Joyería", amount: 1, weight: Number(pq.peso) || 0.5, weightUnit: "KG", lengthUnit: "CM",
            dimensions: { length: Number(pq.largo) || 15, width: Number(pq.ancho) || 12, height: Number(pq.alto) || 8 } }],
          shipment: { type: 1, carrier },
        }),
        timeout: 25_000,
      });
      const ops = r.ok && Array.isArray(r.body?.data) ? r.body.data : [];
      est.envia = ops.length
        ? { ok: true, ejemplo: `${carrier} ${ops[0].serviceDescription ?? ops[0].service}: ${pesos(ops[0].totalPrice)} a CDMX` }
        : { ok: false, error: `Envia (${carrier}): ${errorEnvia(r)}` };
    }
  }

  const rk = ctx.secretos.resend_key;
  const dominio = dominioRemitente(ctx);
  if (!rk) est.correo = { ok: false, error: "Falta la API key de Resend." };
  else {
    const r = await pedir(`${RESEND}/domains`, { headers: { Authorization: `Bearer ${rk}`, "User-Agent": "zahav-tienda/1.0" } });
    if (r.status === 401 && /restricted/i.test(r.text)) {
      est.correo = { ok: null, dominio, aviso: "La API key solo permite enviar; no se puede revisar el dominio." };
    } else if (!r.ok) est.correo = { ok: false, error: `Resend respondió ${r.status}: ${str(r.body?.message ?? r.text, 160)}` };
    else {
      const d = ((r.body?.data ?? []) as Json[]).find((x) => String(x.name).toLowerCase() === dominio);
      est.correo = { ok: d?.status === "verified", dominio, estado: d?.status ?? "no agregado", id: d?.id ?? null };
    }
  }
  est.avisos = correosDueno(ctx).length ? { ok: true } : { ok: false, error: "Falta el correo donde te llegan los avisos de venta." };
  await rpc("tienda_srv_estado", { p_parche: est });
  return est;
}

async function dominioCorreo(ctx: Ctx) {
  const key = ctx.secretos.resend_key;
  if (!key) return { ok: false, error: "Falta la API key de Resend." };
  const dominio = dominioRemitente(ctx);
  if (!dominio) return { ok: false, error: "El remitente no tiene un dominio válido." };
  const H = { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": "zahav-tienda/1.0" };
  const lista = await pedir(`${RESEND}/domains`, { headers: H });
  if (!lista.ok) return { ok: false, error: `Resend respondió ${lista.status}: ${str(lista.body?.message ?? lista.text, 160)}` };
  let d = ((lista.body?.data ?? []) as Json[]).find((x) => String(x.name).toLowerCase() === dominio);
  if (!d) {
    const c = await pedir(`${RESEND}/domains`, { method: "POST", headers: H, body: JSON.stringify({ name: dominio }) });
    if (!c.ok) return { ok: false, error: `No se pudo agregar el dominio: ${str(c.body?.message ?? c.text, 160)}` };
    d = c.body;
  }
  const det = await pedir(`${RESEND}/domains/${d!.id}`, { headers: H });
  if (det.body?.status !== "verified") await pedir(`${RESEND}/domains/${d!.id}/verify`, { method: "POST", headers: H });
  const info = {
    id: d!.id,
    dominio,
    estado: det.body?.status ?? d!.status ?? null,
    registros: ((det.body?.records ?? d!.records ?? []) as Json[]).map((x) => ({
      registro: x.record, tipo: x.type, nombre: x.name, valor: x.value, prioridad: x.priority ?? null, ttl: x.ttl ?? null, estado: x.status ?? null,
    })),
    revisado_at: new Date().toISOString(),
  };
  await rpc("tienda_srv_estado", { p_parche: { correo_dominio: info } });
  return { ok: true, ...info };
}

// ---------------------------------------------------------------- corrida periódica
async function cron(ctx: Ctx) {
  const t0 = Date.now();
  const res = { conciliados: 0, procesados: 0, vencidos: 0, errores: [] as string[] };
  const pend = await rpc<Json>("tienda_srv_pendientes");
  for (const c of (pend?.conciliar ?? []) as Json[]) {
    if (Date.now() - t0 > 40_000) break;
    try {
      res.conciliados += (await conciliar(ctx, c.folio, { pago: c.pago, estado: c.estado })).length;
    } catch (e) {
      res.errores.push(msg(e));
    }
  }
  const pend2 = res.conciliados ? await rpc<Json>("tienda_srv_pendientes") : pend;
  for (const id of (pend2?.procesar ?? []) as number[]) {
    if (Date.now() - t0 > 95_000) break;
    try {
      await procesar(ctx, Number(id));
      res.procesados++;
    } catch (e) {
      res.errores.push(`pedido ${id}: ${msg(e)}`);
    }
  }
  res.vencidos = await rpc<number>("tienda_srv_vencer");
  if (res.errores.length) console.error("cron:", res.errores);
  return res;
}

// ---------------------------------------------------------------- acciones
const ipDe = (b: Json) => str(b.ip, 64) || null;

async function accionTienda(accion: string, b: Json, ctx: Ctx): Promise<unknown> {
  const L = ctx.llave;
  switch (accion) {
    case "catalogo": {
      const cat = await rpc<Json>("tienda_catalogo", { p_llave: L });
      cat.config = { ...(cat.config ?? {}), pagos: !!ctx.secretos.mp_access_token, cuentas: !!ctx.secretos.resend_key };
      return cat;
    }
    case "descripciones":
      return await rpc("tienda_descripciones", {
        p_llave: L,
        p_items: (Array.isArray(b.items) ? b.items : []).slice(0, 30).map((x: unknown) => str(x, 30)),
      });
    case "cp":
      return await buscarCP(str(b.cp, 10));
    case "codigo":
      return await mandarCodigo(ctx, str(b.email, 200), ipDe(b));
    case "entrar":
      return await rpc("tienda_entrar", { p_llave: L, p_email: str(b.email, 200), p_codigo: str(b.codigo, 12) });
    case "salir":
      await rpc("tienda_salir", { p_llave: L, p_sesion: str(b.sesion, 100) });
      return { ok: true };
    case "cuenta":
      return await rpc("tienda_cuenta", { p_llave: L, p_sesion: str(b.sesion, 100) });
    case "cuenta_guardar":
      return await rpc("tienda_cuenta_guardar", { p_llave: L, p_sesion: str(b.sesion, 100), p_datos: obj(b.datos) });
    case "direccion_guardar":
      return await rpc("tienda_direccion_guardar", { p_llave: L, p_sesion: str(b.sesion, 100), p_dir: obj(b.dir) });
    case "direccion_borrar":
      return await rpc("tienda_direccion_borrar", { p_llave: L, p_sesion: str(b.sesion, 100), p_id: str(b.id, 60) });
    case "pedido_crear": {
      if (!ctx.secretos.mp_access_token) {
        return { ok: false, error: "Por el momento no podemos recibir pagos en línea. Escríbenos por WhatsApp para apartar tu pieza." };
      }
      const r = await rpc<Json>("tienda_pedido_crear", {
        p_llave: L, p_sesion: str(b.sesion, 100) || null, p_datos: obj(b.datos), p_ip: ipDe(b),
      });
      if (!r?.ok) return r;
      const pago = await crearPreferencia(ctx, r.folio);
      return { ...r, pagar_url: pago.url ?? null, error_pago: pago.error ?? null };
    }
    case "pagar": {
      const token = str(b.token, 60);
      if (!esUuid(token)) return { ok: false, error: "No encontramos el pedido." };
      const ped = await rpc<Json>("tienda_srv_pedido", { p_ref: token });
      if (!ped || ped.token !== token) return { ok: false, error: "No encontramos el pedido." };
      if (ped.estado !== "pendiente" || new Date(ped.expira).getTime() < Date.now() + 2 * 60_000) {
        return { ok: false, error: "Este pedido ya no se puede pagar. Vuelve a armar tu carrito." };
      }
      if (ped.mp_url) return { ok: true, pagar_url: ped.mp_url };
      const r = await crearPreferencia(ctx, ped.folio);
      return r.url ? { ok: true, pagar_url: r.url } : { ok: false, error: r.error };
    }
    case "pedido": {
      const token = str(b.token, 60);
      if (!esUuid(token)) return null;
      if (b.verificar) {
        const ped = await rpc<Json>("tienda_srv_pedido", { p_ref: token });
        if (ped && ped.token === token && !ped.pagado_at && ped.mp_preferencia) {
          try {
            const nuevos = await conciliar(ctx, ped.folio, { pago: ped.mp_pago_id, estado: ped.mp_estado });
            for (const n of nuevos) enSegundoPlano(procesar(ctx, n));
          } catch (e) {
            console.error("verificar:", msg(e));
          }
        }
      }
      return await rpc("tienda_pedido", { p_llave: L, p_token: token });
    }
    default:
      return { ok: false, error: "acción desconocida" };
  }
}

async function accionInterna(accion: string, b: Json, ctx: Ctx): Promise<unknown> {
  switch (accion) {
    case "cron":
      return await cron(ctx);
    case "precios":
      return await precios(ctx);
    case "descripciones":
      return await descripciones(ctx);
    case "probar":
      return await probar(ctx);
    case "dominio_correo":
      return await dominioCorreo(ctx);
    case "verificar": {
      const folio = str(b.folio, 30);
      const ped = await rpc<Json>("tienda_srv_pedido", { p_ref: folio });
      if (!ped) return { ok: false, error: "Pedido no encontrado" };
      const nuevos = await conciliar(ctx, ped.folio);
      for (const n of nuevos) await procesar(ctx, n);
      return { ok: true, nuevos };
    }
    case "procesar":
      await procesar(ctx, Number(b.id));
      return { ok: true };
    case "cp":
      return await buscarCP(str(b.cp, 10));
    default:
      return { ok: false, error: "acción desconocida" };
  }
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  let body: Json = {};
  if (req.method === "POST") {
    try {
      body = obj(await req.json());
    } catch {
      body = {};
    }
  }
  const accion = str(url.searchParams.get("accion") ?? body.accion ?? "", 40);
  try {
    if (accion === "webhook") return await webhook(url, body);
    const llave = req.headers.get("x-tienda-llave") ?? "";
    const sync = req.headers.get("x-sync-key") ?? "";
    const ctx = await contexto();
    if (llave && igual(llave, ctx.llave)) return json(await accionTienda(accion, body, ctx));
    if (sync && igual(sync, ctx.sync)) return json(await accionInterna(accion, body, await contexto(true)));
    return json({ ok: false, error: "no autorizado" }, 401);
  } catch (e) {
    console.error(`tienda ${accion}:`, e);
    if (accion === "webhook") return json({ ok: false }, 500); // MP reintenta
    return json({ ok: false, error: "Ocurrió un error. Intenta de nuevo en un momento." }, 500);
  }
});
