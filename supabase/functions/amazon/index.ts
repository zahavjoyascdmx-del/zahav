// Edge Function: Amazon México (Selling Partner API).
// POST { accion: "probar" | "traer" | "esquemas" | "validar" | "publicar", skus?: string[], limite?: number }
// con el header x-sync-key (la misma clave de meli-sync, en private.sync_secrets).
//
//  probar    → renueva el token y lee las tiendas de la cuenta (confirma que las llaves sirven).
//  traer     → baja TODAS las publicaciones que ya tienes en Amazon a amazon_items y las liga al catálogo.
//  esquemas  → baja de Amazon qué datos pide cada tipo de producto (anillo, collar…) a amazon_esquemas.
//  validar   → manda cada SKU pendiente en modo de prueba (VALIDATION_PREVIEW): Amazon dice qué falta, no publica nada.
//  publicar  → publica de verdad los SKU validados (primero los padres, luego tallas/colores).
import { createClient } from "npm:@supabase/supabase-js@2.49.0";

type Json = Record<string, unknown>;
// deno-lint-ignore no-explicit-any
type Any = any;
type Creds = {
  seller_id: string; client_id: string; client_secret: string; refresh_token: string;
  marketplace_id: string; access_token: string | null; expires_at: string | null;
};
type Fila = {
  sku: string; parent_sku: string | null; es_padre: boolean; familia: string; orden: number; item_id: string | null;
  tipo: string | null; product_type: string | null; tema_variacion: string | null; titulo: string; color: string | null;
  talla: string | null; precio_ml: number | null; precio_amazon: number | null; stock_casa: number | null;
  fotos: string[] | null; descripcion: string | null; atributos: Record<string, string> | null; estado: string;
};

const API = "https://sellingpartnerapi-na.amazon.com";
const DEADLINE_MS = 120_000;
const LANG = "es_MX";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

let startedAt = Date.now();
const timeLeft = () => DEADLINE_MS - (Date.now() - startedAt);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// ---------------------------------------------------------------- credenciales y token (Login with Amazon)
let creds: Creds | null = null;

async function loadCreds(): Promise<Creds> {
  const { data, error } = await sb.rpc("amazon_get_credentials");
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) throw new Error("Amazon no está conectado: faltan las llaves (ERP → Amazon → Conexión).");
  creds = row as Creds;
  return creds;
}

async function token(force = false): Promise<string> {
  const c = creds ?? (await loadCreds());
  if (!force && c.access_token && c.expires_at && new Date(c.expires_at).getTime() - Date.now() > 5 * 60_000) return c.access_token;
  const res = await fetch("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: c.refresh_token, client_id: c.client_id, client_secret: c.client_secret }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`Amazon no aceptó las llaves (${res.status} ${body.error ?? ""}: ${body.error_description ?? ""}). Revisa Client ID, Client Secret y Refresh Token.`);
  }
  const expires = new Date(Date.now() + (Number(body.expires_in) || 3600) * 1000).toISOString();
  await sb.rpc("amazon_save_token", { p_access: body.access_token, p_expires: expires });
  creds = { ...c, access_token: body.access_token, expires_at: expires };
  return body.access_token;
}

async function sp(method: string, path: string, body?: unknown, attempt = 0, renovar = false): Promise<{ status: number; data: Any }> {
  const t = await token(renovar);
  const res = await fetch(path.startsWith("http") ? path : API + path, {
    method,
    headers: { "x-amz-access-token": t, "Content-Type": "application/json", Accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if ((res.status === 401 || res.status === 403) && attempt === 0) return sp(method, path, body, 1, true);
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    await sleep(1500 * (attempt + 1));
    return sp(method, path, body, attempt + 1);
  }
  const text = await res.text();
  let data: Any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

const mk = () => creds!.marketplace_id;
const enc = encodeURIComponent;

// ---------------------------------------------------------------- probar
async function probar(stats: Json) {
  const r = await sp("GET", "/sellers/v1/marketplaceParticipations");
  if (r.status !== 200) throw new Error(`Amazon respondió ${r.status}: ${JSON.stringify(r.data).slice(0, 400)}`);
  const lista = (r.data?.payload ?? []) as Any[];
  stats.tiendas = lista.map((p) => `${p.marketplace?.name ?? p.marketplace?.id} (${p.participation?.isParticipating ? "activa" : "inactiva"})`);
  stats.mexico = lista.some((p) => p.marketplace?.id === mk() && p.participation?.isParticipating);
  if (!stats.mexico) throw new Error("Las llaves sirven, pero la cuenta no aparece activa en Amazon México.");
}

// ---------------------------------------------------------------- traer lo que ya está en Amazon
async function traer(stats: Json, errors: string[]) {
  let pageToken: string | null = null;
  let n = 0;
  const vistos: string[] = [];
  do {
    const q = new URLSearchParams({ marketplaceIds: mk(), includedData: "summaries,attributes,offers,fulfillmentAvailability,issues", pageSize: "20" });
    if (pageToken) q.set("pageToken", pageToken);
    const r = await sp("GET", `/listings/2021-08-01/items/${enc(creds!.seller_id)}?${q}`);
    if (r.status !== 200) throw new Error(`No se pudieron leer tus publicaciones de Amazon (${r.status}): ${JSON.stringify(r.data).slice(0, 300)}`);
    const items = (r.data?.items ?? []) as Any[];
    const filas = items.map((it) => {
      const s = (it.summaries ?? []).find((x: Any) => x.marketplaceId === mk()) ?? it.summaries?.[0] ?? {};
      const of = (it.offers ?? []).find((x: Any) => x.marketplaceId === mk() && x.offerType === "B2C") ?? it.offers?.[0];
      const fa = (it.fulfillmentAvailability ?? [])[0];
      return {
        sku: it.sku, asin: s.asin ?? null, titulo: s.itemName ?? null, status: s.status ?? null, product_type: s.productType ?? null,
        precio: of?.price?.amount != null ? Number(of.price.amount) : null, cantidad: fa?.quantity ?? null,
        canal: fa?.fulfillmentChannelCode ?? null, creado: s.createdDate ?? null, actualizado: s.lastUpdatedDate ?? null,
        raw: it, synced_at: new Date().toISOString(),
      };
    });
    if (filas.length) {
      const { error } = await sb.from("amazon_items").upsert(filas, { onConflict: "sku" });
      if (error) errors.push("guardar amazon_items: " + error.message);
    }
    vistos.push(...filas.map((f) => f.sku));
    n += filas.length;
    pageToken = r.data?.pagination?.nextToken ?? null;
    if (pageToken) await sleep(250);
  } while (pageToken && timeLeft() > 15_000);
  if (pageToken) errors.push("No alcanzó el tiempo para traer todo; vuelve a tocar «Traer de Amazon».");
  else if (vistos.length) {
    // Lo que ya no existe en Amazon se borra de la copia local.
    const { data: viejos } = await sb.from("amazon_items").select("sku");
    const quitar = (viejos ?? []).map((v) => v.sku as string).filter((s) => !vistos.includes(s));
    if (quitar.length) await sb.from("amazon_items").delete().in("sku", quitar);
  }
  stats.en_amazon = n;
  const { data: armado, error } = await sb.rpc("amazon_armar_catalogo");
  if (error) errors.push("armar catálogo: " + error.message);
  stats.catalogo = armado;
}

// ---------------------------------------------------------------- tipos de producto y esquemas
const TIPO_AMAZON: Record<string, string> = { argolla: "RING", anillo: "RING", pulsera: "BRACELET", collar: "NECKLACE", aretes: "EARRING" };

async function esquemas(stats: Json, errors: string[], tipos?: string[]) {
  const lista = tipos?.length ? tipos : [...new Set(Object.values(TIPO_AMAZON))];
  const hechos: string[] = [];
  for (const pt of lista) {
    if (timeLeft() < 20_000) { errors.push("sin tiempo para " + pt); break; }
    const r = await sp("GET", `/definitions/2020-09-01/productTypes/${enc(pt)}?marketplaceIds=${mk()}&requirements=LISTING&locale=${LANG}`);
    if (r.status !== 200) { errors.push(`${pt}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); continue; }
    const link = r.data?.schema?.link?.resource;
    let schema: Any = null;
    if (link) {
      const s = await fetch(link);
      schema = s.ok ? await s.json() : null;
    }
    const temas = schema?.properties?.variation_theme?.items?.properties?.name?.enum ?? [];
    const { error } = await sb.from("amazon_esquemas").upsert({
      product_type: pt, requeridos: schema?.required ?? [], temas_variacion: temas, schema, synced_at: new Date().toISOString(),
    });
    if (error) errors.push(pt + ": " + error.message);
    else hechos.push(pt);
  }
  // Lo que no cae en un tipo conocido: Amazon sugiere el tipo por el título.
  const { data: otros } = await sb.from("amazon_catalogo").select("sku,titulo").eq("tipo", "otro").is("product_type", null);
  for (const o of otros ?? []) {
    const r = await sp("GET", `/definitions/2020-09-01/productTypes?marketplaceIds=${mk()}&itemName=${enc(o.titulo)}&locale=${LANG}`);
    const pt = r.data?.productTypes?.[0]?.name;
    if (pt) await sb.from("amazon_catalogo").update({ product_type: pt }).eq("sku", o.sku);
  }
  stats.esquemas = hechos;
}

// ---------------------------------------------------------------- armar lo que se manda a Amazon
const v = (value: unknown, extra: Json = {}) => [{ value, marketplace_id: mk(), ...extra }];
const txt = (value: string) => v(value, { language_tag: LANG });

function limpiarDescripcion(d: string | null) {
  return (d ?? "").replace(/\r/g, "").replace(/[<>]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2000);
}

/** 5 viñetas cortas a partir de los datos de ML. */
function vinetas(f: Fila): string[] {
  const a = f.atributos ?? {};
  const out: string[] = [];
  const pureza = a.METAL_PURITY ? `${a.METAL_PURITY}k` : (f.titulo.match(/\b(10|14|18)k\b/i)?.[0] ?? "");
  if (pureza) out.push(`ORO MACIZO ${pureza.toUpperCase()}: pieza de oro real, no chapa ni baño.`);
  else if (a.MATERIAL) out.push(`MATERIAL: ${a.MATERIAL}.`);
  if (a.GEMSTONE_TYPE || a.GEMSTONE_TYPES) out.push(`PIEDRA: ${a.GEMSTONE_TYPE ?? a.GEMSTONE_TYPES}.`);
  if (/certificad/i.test(f.titulo + " " + (f.descripcion ?? ""))) out.push("CON CERTIFICADO de autenticidad.");
  if (f.tipo === "argolla" || f.tipo === "anillo") out.push("TALLAS MEXICANAS: revisa la guía de tallas en las imágenes antes de comprar.");
  if (/caja|estuche/i.test(f.descripcion ?? "") || a.INCLUDES_BOX === "Sí") out.push("LISTA PARA REGALAR: incluye caja y bolsa de regalo.");
  out.push("ZAHAV JOYAS: joyería mexicana con atención directa del vendedor.");
  return out.slice(0, 5);
}

function atributosAmazon(f: Fila, padre: Fila | null, ajustes: Json): Json {
  const a = f.atributos ?? {};
  const fuente = padre ?? f;
  const fotos = (f.fotos?.length ? f.fotos : padre?.fotos ?? []).slice(0, 9);
  const at: Json = {
    item_name: txt(f.titulo.slice(0, 200)),
    brand: txt(a.BRAND && a.BRAND.length > 2 ? a.BRAND : "Zahav"),
    manufacturer: txt(a.MANUFACTURER ?? "Zahav"),
    supplier_declared_has_product_identifier_exemption: v(true),
    condition_type: v("new_new"),
    country_of_origin: v("MX"),
    product_description: txt(limpiarDescripcion(f.descripcion ?? fuente.descripcion) || f.titulo),
    bullet_point: vinetas({ ...f, descripcion: f.descripcion ?? fuente.descripcion }).map((b) => ({ value: b, language_tag: LANG, marketplace_id: mk() })),
    item_type_keyword: v(f.tipo === "argolla" ? "argollas de matrimonio" : f.tipo === "anillo" ? "anillos de compromiso" : f.tipo ?? "joyeria"),
    department: txt(a.FILTRABLE_GENDER === "Hombre" ? "Hombre" : a.FILTRABLE_GENDER === "Mujer" ? "Mujer" : "Unisex"),
  };
  if (fotos[0]) at.main_product_image_locator = [{ media_location: fotos[0], marketplace_id: mk() }];
  fotos.slice(1, 9).forEach((u, i) => { at[`other_product_image_locator_${i + 1}`] = [{ media_location: u, marketplace_id: mk() }]; });
  const pureza = a.METAL_PURITY ?? f.titulo.match(/\b(10|14|18)k\b/i)?.[1];
  if (pureza) {
    at.metal_type = txt(/blanco/i.test(f.color ?? "") ? "Oro blanco" : /rosa/i.test(f.color ?? "") ? "Oro rosa" : "Oro amarillo");
    at.metal_stamp = v(`${pureza}k`);
  } else if (/plata/i.test(f.titulo + (a.MATERIAL ?? ""))) {
    at.metal_type = txt("Plata");
  }
  if (a.GEMSTONE_TYPE || a.GEMSTONE_TYPES) at.gem_type = txt(String(a.GEMSTONE_TYPE ?? a.GEMSTONE_TYPES).split(",")[0]);
  if (f.color) at.color = txt(f.color);
  if (f.talla && (f.tipo === "anillo" || f.tipo === "argolla")) at.ring_size = txt(f.talla);
  else if (f.talla) at.size = txt(f.talla);

  // Variaciones (padre e hijos)
  const tema = f.tema_variacion ?? padre?.tema_variacion;
  const temaAmazon = (ajustes.temas as Record<string, string> | undefined)?.[`${f.product_type ?? ""}:${tema}`]
    ?? (tema === "talla" ? (f.tipo === "anillo" || f.tipo === "argolla" ? "RING_SIZE" : "SIZE") : tema === "color" ? "COLOR" : tema === "talla_color" ? (f.tipo === "anillo" || f.tipo === "argolla" ? "COLOR/RING_SIZE" : "SIZE/COLOR") : null);
  if (f.es_padre) {
    at.parentage_level = v("parent");
    if (temaAmazon) at.variation_theme = [{ name: temaAmazon }];
  } else if (f.parent_sku) {
    at.parentage_level = v("child");
    at.child_parent_sku_relationship = [{ child_relationship_type: "variation", parent_sku: f.parent_sku, marketplace_id: mk() }];
    if (temaAmazon) at.variation_theme = [{ name: temaAmazon }];
  }

  // Precio y cantidad (los padres no se venden)
  if (!f.es_padre) {
    const canal = String(ajustes.canal ?? "DEFAULT");
    at.purchasable_offer = [{ currency: "MXN", marketplace_id: mk(), our_price: [{ schedule: [{ value_with_tax: Number(f.precio_amazon) }] }] }];
    at.list_price = [{ currency: "MXN", value_with_tax: Number(f.precio_amazon), marketplace_id: mk() }];
    at.fulfillment_availability = canal === "DEFAULT"
      ? [{ fulfillment_channel_code: "DEFAULT", quantity: Math.max(0, Number(f.stock_casa ?? 0)) }]
      : [{ fulfillment_channel_code: canal }];
  }
  return at;
}

/** Junta los problemas que regresa Amazon en un formato corto. */
function problemas(data: Any) {
  return ((data?.issues ?? []) as Any[]).map((i) => ({
    nivel: i.severity, codigo: i.code, mensaje: i.message, campo: (i.attributeNames ?? []).join(", "),
  }));
}

async function enviar(stats: Json, errors: string[], modo: "validar" | "publicar", skus: string[] | undefined, limite: number) {
  const { data: aj } = await sb.from("settings").select("value").eq("key", "amazon").maybeSingle();
  const ajustes = (aj?.value ?? {}) as Json;
  if (!ajustes.precio_base) throw new Error("Falta elegir el precio base (lista o promoción de ML) en ERP → Amazon antes de mandar nada.");

  // Lo nunca revisado va primero, así una corrida que se corta por tiempo avanza en la siguiente.
  const estados = modo === "validar" ? ["pendiente", "con_errores"] : ["validado"];
  let q = sb.from("amazon_catalogo").select("*").in("estado", estados)
    .order("revisado_at", { ascending: true, nullsFirst: true }).order("orden").order("sku");
  if (skus?.length) q = q.in("sku", skus);
  const { data, error } = await q.limit(2000);
  if (error) throw new Error(error.message);
  const filas = (data ?? []) as Fila[];
  const padres = new Map<string, Fila>();
  const { data: ps } = await sb.from("amazon_catalogo").select("*").eq("es_padre", true);
  for (const p of (ps ?? []) as Fila[]) padres.set(p.sku, p);

  // Primero padres, luego hijos y sueltas (Amazon necesita el padre antes que sus tallas).
  const orden = [...filas.filter((f) => f.es_padre), ...filas.filter((f) => !f.es_padre)].slice(0, limite);
  let ok = 0, mal = 0, aceptados = 0;
  for (const f of orden) {
    if (timeLeft() < 10_000) { errors.push("Se acabó el tiempo de esta corrida; lo que faltó sigue en la próxima."); break; }
    if (!f.es_padre && (f.precio_amazon == null || !(Number(f.precio_amazon) > 0))) {
      await sb.from("amazon_catalogo").update({ estado: "con_errores", problemas: [{ nivel: "ERROR", mensaje: "Sin precio para Amazon" }], revisado_at: new Date().toISOString() }).eq("sku", f.sku);
      mal++; continue;
    }
    const padre = f.parent_sku ? padres.get(f.parent_sku) ?? null : null;
    const pt = f.product_type ?? padre?.product_type ?? TIPO_AMAZON[f.tipo ?? ""] ?? null;
    if (!pt) {
      await sb.from("amazon_catalogo").update({ estado: "con_errores", problemas: [{ nivel: "ERROR", mensaje: "Sin tipo de producto de Amazon (corre «Esquemas»)" }] }).eq("sku", f.sku);
      mal++; continue;
    }
    const body = { productType: pt, requirements: "LISTING", attributes: atributosAmazon({ ...f, product_type: pt }, padre, ajustes) };
    const modoQ = modo === "validar" ? "&mode=VALIDATION_PREVIEW" : "";
    const r = await sp("PUT", `/listings/2021-08-01/items/${enc(creds!.seller_id)}/${enc(f.sku)}?marketplaceIds=${mk()}&includedData=issues${modoQ}`, body);
    const probs = problemas(r.data);
    const errores = probs.filter((p) => p.nivel === "ERROR");
    const status = r.data?.status as string | undefined; // ACCEPTED | INVALID | VALID
    const bien = r.status === 200 && errores.length === 0 && status !== "INVALID";
    const nuevo = modo === "validar" ? (bien ? "validado" : "con_errores") : (bien ? "enviado" : "rechazado");
    if (bien) ok++; else mal++;
    if (modo === "publicar" && status === "ACCEPTED") aceptados++;
    await sb.from("amazon_catalogo").update({
      estado: nuevo, product_type: pt,
      problemas: probs.length ? probs : r.status !== 200 ? [{ nivel: "ERROR", mensaje: `${r.status}: ${JSON.stringify(r.data).slice(0, 400)}` }] : null,
      revisado_at: new Date().toISOString(), ...(modo === "publicar" && bien ? { enviado_at: new Date().toISOString() } : {}),
    }).eq("sku", f.sku);
    await sleep(220); // putListingsItem: 5 por segundo
  }
  stats[modo] = { revisados: ok + mal, bien: ok, con_problemas: mal, ...(modo === "publicar" ? { aceptados } : {}) };
}

// ---------------------------------------------------------------- entrada
Deno.serve(async (req: Request) => {
  startedAt = Date.now();
  const { data: secret } = await sb.rpc("sync_get_secret");
  if (!secret || req.headers.get("x-sync-key") !== secret) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const accion = String(body.accion ?? "probar");
  const stats: Json = {};
  const errors: string[] = [];

  await sb.from("amazon_corridas").update({ status: "expired", finished_at: new Date().toISOString(), error: "No terminó (tiempo agotado)." })
    .eq("status", "running").lt("started_at", new Date(Date.now() - 15 * 60_000).toISOString());
  const { data: run } = await sb.from("amazon_corridas").insert({ accion }).select("id").single();
  const finish = (status: string, err?: string) => sb.from("amazon_corridas").update({
    finished_at: new Date().toISOString(), status, stats, error: err ?? (errors.length ? errors.slice(0, 30).join("\n") : null),
  }).eq("id", run?.id);

  try {
    await loadCreds();
    const skus = Array.isArray(body.skus) ? body.skus.map(String) : undefined;
    if (accion === "probar") await probar(stats);
    else if (accion === "traer") await traer(stats, errors);
    else if (accion === "esquemas") await esquemas(stats, errors, Array.isArray(body.tipos) ? body.tipos.map(String) : undefined);
    else if (accion === "validar") await enviar(stats, errors, "validar", skus, Number(body.limite ?? 400));
    else if (accion === "publicar") await enviar(stats, errors, "publicar", skus, Number(body.limite ?? 400));
    else throw new Error("Acción no válida: " + accion);
    await finish(errors.length ? "partial" : "ok");
    return json({ ok: true, run: run?.id, accion, stats, errors: errors.slice(0, 30) });
  } catch (e) {
    await finish("error", String(e));
    return json({ ok: false, run: run?.id, accion, error: String(e), stats }, 500);
  }
});
