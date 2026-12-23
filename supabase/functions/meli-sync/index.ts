// Edge Function: sincronización con Mercado Libre.
// Se invoca con POST { kind: "incremental" | "daily" | "full_ops_backfill" | "payments_refresh" | "items" | "stock" | "orders" | "backfill" | "shipments" | "payments" | "visits" | "ads" | "ads_backfill" | "billing" | "token" | "full" }
// y el header x-sync-key (clave guardada en private.sync_secrets).
import { createClient } from "npm:@supabase/supabase-js@2.49.0";

type Json = Record<string, unknown>;
type Creds = {
  app_id: string;
  client_secret: string;
  meli_user_id: number;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
};

const API = "https://api.mercadolibre.com";
const DEADLINE_MS = 120_000;
const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

let startedAt = Date.now();
const timeLeft = () => DEADLINE_MS - (Date.now() - startedAt);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Fecha (YYYY-MM-DD) en hora de Ciudad de México (UTC-6, sin horario de verano). */
const cdmxDate = (d = new Date()) => new Date(d.getTime() - 6 * 3600_000).toISOString().slice(0, 10);
const isoMeli = (d: Date) => d.toISOString().replace("Z", "-00:00");

// ---------------------------------------------------------------- credenciales
let creds: Creds | null = null;

async function loadCreds(): Promise<Creds> {
  const { data, error } = await sb.rpc("meli_get_credentials");
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) throw new Error("Sin credenciales de MELI: " + (error?.message ?? "tabla vacía"));
  creds = row as Creds;
  return creds;
}

async function refreshToken(): Promise<string> {
  // Otra corrida pudo renovar el token hace un momento: releer antes de gastar el refresh_token (es de un solo uso).
  const c = await loadCreds();
  if (c.access_token && c.expires_at && new Date(c.expires_at).getTime() - Date.now() > 30 * 60_000) {
    return c.access_token;
  }
  const res = await fetch(API + "/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: c.app_id,
      client_secret: c.client_secret,
      refresh_token: c.refresh_token ?? "",
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error("No se pudo renovar el token de MELI: " + JSON.stringify(body));
  const expires = new Date(Date.now() + (body.expires_in ?? 21600) * 1000).toISOString();
  const { error } = await sb.rpc("meli_save_tokens", {
    p_access: body.access_token,
    p_refresh: body.refresh_token,
    p_expires: expires,
  });
  if (error) throw new Error("No se pudieron guardar los tokens: " + error.message);
  creds = { ...c, access_token: body.access_token, refresh_token: body.refresh_token, expires_at: expires };
  return body.access_token;
}

async function getToken(): Promise<string> {
  const c = creds ?? (await loadCreds());
  if (c.access_token && c.expires_at && new Date(c.expires_at).getTime() - Date.now() > 5 * 60_000) {
    return c.access_token;
  }
  // refreshOnce: con 5-6 consultas en paralelo, cada una leía las credenciales de la base y podía gastar dos veces
  // el refresh_token (es de un solo uso).
  return await refreshOnce();
}

let refreshing: Promise<string> | null = null;
function refreshOnce() {
  if (!refreshing) refreshing = refreshToken().finally(() => (refreshing = null));
  return refreshing;
}

// deno-lint-ignore no-explicit-any
async function meli(path: string, attempt = 0, extraHeaders: Record<string, string> = {}, strict = false): Promise<any> {
  const token = await getToken();
  const url = path.startsWith("http") ? path : API + path;
  const res = await fetch(url, {
    headers: { Authorization: "Bearer " + token, Accept: "application/json", ...extraHeaders },
  });
  if (res.status === 401 && attempt === 0) {
    await refreshOnce();
    return meli(path, 1, extraHeaders, strict);
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await sleep(800 * (attempt + 1));
    return meli(path, attempt + 1, extraHeaders, strict);
  }
  if ((res.status === 404 || res.status === 403) && !strict) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`MELI ${res.status} ${path}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function pool<T>(items: T[], size: number, fn: (t: T) => Promise<void>, errors: string[]) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length && timeLeft() > 5_000) {
      const it = items[i++];
      try {
        await fn(it);
      } catch (e) {
        errors.push(String(e).slice(0, 300));
      }
    }
  });
  await Promise.all(workers);
}

async function upsert(table: string, rows: Json[], onConflict?: string) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from(table).upsert(rows.slice(i, i + 500), onConflict ? { onConflict } : undefined);
    if (error) throw new Error(`upsert ${table}: ${error.message}`);
  }
}

// ---------------------------------------------------------------- helpers de mapeo
// deno-lint-ignore no-explicit-any
function attrValue(attrs: any[] | undefined, id: string): string | null {
  const a = (attrs ?? []).find((x) => x?.id === id);
  return a?.value_name ?? (a?.values?.[0]?.name ?? null);
}
// deno-lint-ignore no-explicit-any
function colorTalla(combos: any[] | undefined): { color: string | null; talla: string | null } {
  let color: string | null = null;
  let talla: string | null = null;
  for (const c of combos ?? []) {
    const name = String(c?.name ?? c?.id ?? "").toLowerCase();
    const val = c?.value_name ?? c?.values?.[0]?.name ?? null;
    if (!val) continue;
    if (name.includes("color")) color = val;
    else if (/talla|talle|tamaño|size|largo|medida|longitud/.test(name)) talla = String(val).replace(/^talla\s*/i, "");
  }
  return { color, talla };
}

// ---------------------------------------------------------------- publicaciones
async function syncItems(stats: Json, errors: string[]) {
  const uid = creds!.meli_user_id;
  const ids = new Set<string>();
  for (const status of ["active", "paused", "closed", "under_review", "inactive"]) {
    let offset = 0;
    while (timeLeft() > 5_000) {
      const r = await meli(`/users/${uid}/items/search?status=${status}&limit=100&offset=${offset}`);
      for (const id of r?.results ?? []) ids.add(id);
      offset += 100;
      if (!r || offset >= Math.min(r.paging?.total ?? 0, 1000)) break;
    }
  }
  const all = [...ids];
  // ML dejó de aceptar /items?ids=... (410 desde el 21-dic-2026): se lee cada publicación con /items/{id},
  // pocas a la vez, y se guarda por lotes de 50 (el raw de cada publicación pesa).
  const itemRows: Json[] = [];
  const varRows: Json[] = [];
  let items = 0;
  let variations = 0;
  let fallidos = 0;
  let omitidos = 0; // ML respondió 404/403: antes el multiget las saltaba sin avisar
  const guardar = async () => {
    const its = itemRows.splice(0);
    const vs = varRows.splice(0);
    for (let i = 0; i < its.length; i += 50) await upsert("meli_items", its.slice(i, i + 50));
    await upsert("meli_variations", vs);
    items += its.length;
    variations += vs.length;
  };
  await pool(all, 4, async (id) => {
    let b;
    try {
      b = await itemGet(`/items/${id}?include_attributes=all`);
    } catch (e) {
      if (!(e instanceof QuotaError)) throw e;
      fallidos++;
      return;
    }
    if (!b?.id) { omitidos++; return; }
    itemRows.push({
      item_id: b.id,
      title: b.title,
      status: b.status,
      sub_status: b.sub_status ?? [],
      permalink: b.permalink,
      thumbnail: b.thumbnail,
      category_id: b.category_id,
      listing_type: b.listing_type_id,
      logistic_type: b.shipping?.logistic_type ?? null,
      price: b.price,
      currency: b.currency_id,
      available_quantity: b.available_quantity,
      sold_quantity: b.sold_quantity,
      seller_sku: attrValue(b.attributes, "SELLER_SKU") ?? b.seller_custom_field ?? null,
      has_variations: (b.variations ?? []).length > 0,
      inventory_id: b.inventory_id ?? null,
      date_created: b.date_created,
      last_updated: b.last_updated,
      raw: b,
      synced_at: new Date().toISOString(),
    });
    for (const v of b.variations ?? []) {
      const ct = colorTalla(v.attribute_combinations);
      varRows.push({
        variation_id: v.id,
        item_id: b.id,
        color: ct.color,
        talla: ct.talla,
        seller_sku: attrValue(v.attributes, "SELLER_SKU") ?? v.seller_custom_field ?? null,
        price: v.price,
        available_quantity: v.available_quantity,
        sold_quantity: v.sold_quantity,
        inventory_id: v.inventory_id ?? null,
        attributes: v.attribute_combinations ?? [],
        synced_at: new Date().toISOString(),
      });
    }
    if (itemRows.length >= 50) await guardar();
  }, errors);
  await guardar();
  stats.items = items;
  stats.variations = variations;
  if (omitidos) stats.items_omitidos = omitidos;
  if (fallidos) {
    stats.items_fallidos = fallidos;
    errors.push(`publicaciones: ${fallidos} no se pudieron leer (ML responde límite de consultas); se reintentan mañana`);
  }
}

// 429 de ML al leer publicaciones: esperar y reintentar (2 s, 5 s, 12 s) en vez de fallar.
const ITEM_BACKOFF_MS = [2_000, 5_000, 12_000];
// deno-lint-ignore no-explicit-any
async function itemGet(path: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await meli(path, 3); // attempt=3: sin los reintentos cortos genéricos; el 429 se maneja aquí
    } catch (e) {
      const msg = String(e);
      if (!(msg.includes("MELI 429") || /MELI 5\d\d/.test(msg))) throw e;
      const backoff = ITEM_BACKOFF_MS[attempt];
      if (backoff === undefined || timeLeft() < backoff + 15_000) throw new QuotaError(msg.slice(0, 200));
      await sleep(backoff + Math.floor(Math.random() * 500));
    }
  }
}

// ---------------------------------------------------------------- stock Full
async function syncStock(stats: Json, errors: string[]) {
  const { data: vars, error: e1 } = await sb.from("meli_variations")
    .select("inventory_id,item_id,variation_id").not("inventory_id", "is", null);
  if (e1) throw new Error(e1.message);
  const { data: its, error: e2 } = await sb.from("meli_items")
    .select("inventory_id,item_id").not("inventory_id", "is", null);
  if (e2) throw new Error(e2.message);
  const targets = new Map<string, { item_id: string; variation_id: number | null }>();
  for (const v of vars ?? []) targets.set(v.inventory_id, { item_id: v.item_id, variation_id: v.variation_id });
  for (const it of its ?? []) if (!targets.has(it.inventory_id)) targets.set(it.inventory_id, { item_id: it.item_id, variation_id: null });
  const today = cdmxDate();
  const rows: Json[] = [];
  await pool([...targets.entries()], 6, async ([inv, t]) => {
    const s = await meli(`/inventories/${inv}/stock/fulfillment`);
    if (!s) return;
    // deno-lint-ignore no-explicit-any
    const detail: any[] = s.not_available_detail ?? [];
    const sum = (st: string) => detail.filter((d) => d.status === st).reduce((a, d) => a + (d.quantity ?? 0), 0);
    rows.push({
      snapshot_date: today,
      inventory_id: inv,
      item_id: t.item_id,
      variation_id: t.variation_id,
      available: s.available_quantity ?? 0,
      not_available: s.not_available_quantity ?? 0,
      reserved: sum("internal_process") + sum("reserved"),
      in_transit: sum("transfer"),
      detail: s,
    });
  }, errors);
  await upsert("meli_stock_snapshots", rows);
  stats.stock = rows.length;
}


// ---------------------------------------------------------------- operaciones de stock Full (entregas de transferencias) y descuento de bodega
// ML limita mucho /stock/fulfillment/operations/search (429 "over_quota" de forma intermitente, por llamada).
// Por eso: una llamada a la vez, espera entre llamadas, reintentos con espera creciente, y los inventarios que no
// se pudieron consultar quedan "pendientes" (settings.full_ops_pendientes) con su fecha desde, para la próxima corrida.
const OPS_GAP_MS = 1_500;
const OPS_BACKOFF_MS = [3_000, 8_000, 20_000];
let lastOpsCall = 0;

class QuotaError extends Error {}

// deno-lint-ignore no-explicit-any
async function opsGet(path: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const wait = lastOpsCall + OPS_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastOpsCall = Date.now();
    try {
      return await meli(path, 3); // attempt=3: sin los reintentos cortos genéricos; el 429 se maneja aquí
    } catch (e) {
      const msg = String(e);
      const retriable = msg.includes("MELI 429") || /MELI 5\d\d/.test(msg);
      const backoff = OPS_BACKOFF_MS[attempt];
      if (!retriable) throw e;
      if (backoff === undefined || timeLeft() < backoff + 15_000) throw new QuotaError(msg.slice(0, 200));
      await sleep(backoff + Math.floor(Math.random() * 1000));
    }
  }
}

type Pendientes = Record<string, string>; // inventory_id -> fecha desde (YYYY-MM-DD)

async function leerPendientes(): Promise<Pendientes> {
  const { data } = await sb.from("settings").select("value").eq("key", "full_ops_pendientes").maybeSingle();
  return (data?.value as Pendientes) ?? {};
}
/**
 * Guarda los pendientes sin pisar lo que otra corrida (horaria, diaria o backfill) haya escrito mientras tanto:
 * se vuelve a leer, se quitan solo los inventarios que esta corrida consultó desde una fecha igual o anterior,
 * y se agregan los suyos con la fecha más antigua.
 */
async function guardarPendientes(mios: Pendientes, hechos: Map<string, string>) {
  const actual = await leerPendientes();
  for (const [inv, desde] of hechos) if (actual[inv] && actual[inv] >= desde) delete actual[inv];
  for (const [inv, d] of Object.entries(mios)) actual[inv] = minFecha(actual[inv], d);
  await sb.from("settings").upsert({ key: "full_ops_pendientes", value: actual, updated_at: new Date().toISOString() });
  return actual;
}
/** Inventarios que no se consultan (p. ej. piezas atoradas en tránsito que el dueño debe reclamar a ML). */
async function leerExcluidos(): Promise<Set<string>> {
  const { data } = await sb.from("settings").select("value").eq("key", "full_ops_excluidos").maybeSingle();
  const v = data?.value as unknown;
  return new Set(Array.isArray(v) ? v.map((x) => String(typeof x === "object" && x ? (x as Json).inventory_id : x)) : []);
}
const minFecha = (a: string | undefined, b: string) => (a && a < b ? a : b);

/** Inventarios con señal de envío a Full entre `desde` y hoy: algo en tránsito, o que subió lo disponible + en tránsito. */
async function inventariosConMovimiento(desde: string, hasta?: string): Promise<Map<string, string>> {
  // PostgREST entrega máx. 1,000 filas por consulta: se pagina hasta traer todas.
  const data: { snapshot_date: string; inventory_id: string; available: number; in_transit: number }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: page, error } = await sb.from("meli_stock_snapshots")
      .select("snapshot_date,inventory_id,available,in_transit")
      .gte("snapshot_date", addDays(desde, -1))
      .lte("snapshot_date", hasta ?? "9999-12-31")
      .order("snapshot_date", { ascending: true }).order("inventory_id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    data.push(...(page ?? []));
    if (!page || page.length < 1000) break;
  }
  const prev = new Map<string, number>();
  const out = new Map<string, string>(); // inventory_id -> primera fecha con movimiento
  for (const r of data) {
    const inv = r.inventory_id as string;
    const d = r.snapshot_date as string;
    const t = Number(r.available) + Number(r.in_transit);
    const p = prev.get(inv);
    if (d >= desde && (Number(r.in_transit) > 0 || (p !== undefined && t > p))) {
      if (!out.has(inv)) out.set(inv, addDays(d, -1));
    }
    prev.set(inv, t);
  }
  return out;
}
function addDays(d: string, n: number) {
  const x = new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

/**
 * Consulta las operaciones de los inventarios con movimiento reciente más los pendientes de corridas anteriores.
 * `budgetMs`: tiempo máximo para esta parte (para no quitarle tiempo a órdenes y pagos en la corrida de cada hora).
 * `backfillDesde`: además, todos los inventarios con movimiento desde esa fecha (recuperar huecos).
 */
async function syncOperations(stats: Json, errors: string[], budgetMs: number, backfillDesde?: string, backfillHasta?: string) {
  const today = cdmxDate();
  const opsStart = Date.now();
  const pend = await leerPendientes();
  const excluidos = await leerExcluidos();
  const reciente = await inventariosConMovimiento(addDays(today, -1));
  for (const [inv, d] of reciente) pend[inv] = minFecha(pend[inv], minFecha(d, addDays(today, -3)));
  if (backfillDesde) {
    // Por tramos: solo las fotos de ese periodo (una corrida desde octubre leía todo hasta hoy y se quedaba sin tiempo).
    for (const [inv, d] of await inventariosConMovimiento(backfillDesde, backfillHasta)) pend[inv] = minFecha(pend[inv], d);
  }
  const hechos = new Map<string, string>();
  // Los excluidos se quitan también de la lista guardada ("0000" = quitar sin importar la fecha).
  for (const inv of excluidos) { delete pend[inv]; hechos.set(inv, "0000"); }
  if (excluidos.size) stats.operations_excluidos = excluidos.size;
  // Primero los más atrasados.
  const cola = Object.entries(pend).sort((a, b) => a[1].localeCompare(b[1]));
  const uid = creds!.meli_user_id;
  const to = addDays(today, 2);
  const rows: Json[] = [];
  let ok = 0, fallidos = 0;
  for (const [inv, from] of cola) {
    if (Date.now() - opsStart > budgetMs || timeLeft() < 20_000) break;
    try {
      // deno-lint-ignore no-explicit-any
      const res: any[] = [];
      // ML no acepta rangos de más de 60 días: se consulta en ventanas de 59 días hasta llegar a hoy.
      for (let ini = from; ini <= to; ini = addDays(ini, 60)) {
        const fin = addDays(ini, 59) < to ? addDays(ini, 59) : to;
        let scroll: string | null = null;
        let n = 0;
        for (let page = 0; page < 20; page++) {
          const r = await opsGet(`/stock/fulfillment/operations/search?seller_id=${uid}&inventory_id=${inv}&date_from=${ini}&date_to=${fin}${scroll ? "&scroll=" + encodeURIComponent(scroll) : ""}`);
          const got = r?.results ?? [];
          res.push(...got);
          n += got.length;
          scroll = r?.paging?.scroll ?? null;
          if (!scroll || !got.length || n >= Number(r?.paging?.total ?? 0)) break;
        }
      }
      for (const op of res) {
        const refs: { type: string; value: string }[] = op.external_references ?? [];
        rows.push({
          id: op.id, inventory_id: inv, type: op.type, date_created: op.date_created,
          fecha: cdmxDate(new Date(op.date_created)),
          qty_available: op.detail?.available_quantity ?? 0,
          inbound_id: refs.find((x) => x.type === "inbound_id")?.value ?? null,
          shipment_id: refs.find((x) => x.type === "shipment_id")?.value ?? null,
          raw: op, synced_at: new Date().toISOString(),
        });
      }
      delete pend[inv];
      hechos.set(inv, from);
      ok++;
    } catch (e) {
      fallidos++;
      if (!(e instanceof QuotaError)) errors.push("operaciones Full " + inv + ": " + String(e).slice(0, 200));
    }
  }
  await upsert("meli_stock_operations", rows);
  const quedan = await guardarPendientes(pend, hechos);
  for (const inv of excluidos) delete quedan[inv];
  stats.operations = rows.length;
  stats.operations_inventarios = ok;
  stats.operations_pendientes = Object.keys(quedan).length;
  if (fallidos) stats.operations_reintentar = fallidos;
  // Solo es "error" si hay pendientes con más de 2 días de atraso: un 429 suelto se recupera en la siguiente corrida.
  const atrasados = Object.values(quedan).filter((d) => d < addDays(today, -5)).length;
  if (atrasados) errors.push(`operaciones Full: ${atrasados} inventarios con más de 2 días sin poder consultarse (ML responde límite de consultas)`);
  const { data: resB, error } = await sb.rpc("bodega_aplicar_envios_full", { p_fecha: today });
  if (error) errors.push("bodega_aplicar_envios_full: " + error.message);
  else stats.bodega = resB;
}

// ---------------------------------------------------------------- órdenes
// deno-lint-ignore no-explicit-any
async function upsertOrders(results: any[]) {
  const orders: Json[] = [];
  const items: Json[] = [];
  for (const o of results) {
    orders.push({
      order_id: o.id,
      pack_id: o.pack_id ?? null,
      date_created: o.date_created,
      date_closed: o.date_closed ?? null,
      last_updated: o.last_updated ?? null,
      status: o.status,
      status_detail: o.status_detail ?? null,
      buyer_id: o.buyer?.id ?? null,
      buyer_nickname: o.buyer?.nickname ?? null,
      total_amount: o.total_amount ?? null,
      paid_amount: o.paid_amount ?? null,
      currency: o.currency_id ?? null,
      shipping_id: o.shipping?.id ?? null,
      tags: o.tags ?? [],
      raw: o,
      synced_at: new Date().toISOString(),
    });
    for (const oi of o.order_items ?? []) {
      const ct = colorTalla(oi.item?.variation_attributes);
      items.push({
        order_id: o.id,
        item_id: oi.item?.id,
        variation_id: oi.item?.variation_id ?? 0,
        seller_sku: oi.item?.seller_sku ?? null,
        title: oi.item?.title ?? null,
        quantity: oi.quantity ?? 0,
        unit_price: oi.unit_price ?? null,
        full_unit_price: oi.full_unit_price ?? null,
        sale_fee: oi.sale_fee ?? null,
        listing_type: oi.listing_type_id ?? null,
        color: ct.color,
        talla: ct.talla,
      });
    }
  }
  await upsert("meli_orders", orders);
  await upsert("meli_order_items", items);
  return orders.length;
}

/** Recorre una ventana de fechas. Devuelve true si la terminó completa. */
async function fetchOrdersWindow(from: Date, to: Date, stats: Json, campo = "date_created"): Promise<boolean> {
  const uid = creds!.meli_user_id;
  let offset = 0;
  while (true) {
    const r = await meli(
      `/orders/search?seller=${uid}&order.${campo}.from=${isoMeli(from)}&order.${campo}.to=${isoMeli(to)}&sort=date_asc&limit=50&offset=${offset}`,
    );
    const results = r?.results ?? [];
    stats.orders = ((stats.orders as number) ?? 0) + (await upsertOrders(results));
    offset += 50;
    if (results.length < 50 || offset >= (r?.paging?.total ?? 0)) return true;
    if (timeLeft() < 15_000) return false;
  }
}

async function syncOrdersIncremental(stats: Json, days: number) {
  const to = new Date(Date.now() + 3600_000);
  const from = new Date(Date.now() - days * 86400_000);
  await fetchOrdersWindow(from, to, stats);
}

/**
 * Cada hora: solo las órdenes que cambiaron (order.date_last_updated) desde la última corrida que sí las trajo,
 * con 1 h de traslape. Nunca menos de 2 h ni más de `maxDias` hacia atrás.
 */
async function syncOrdersCambiadas(stats: Json, maxDias: number) {
  const { data } = await sb.from("sync_runs").select("started_at").eq("kind", "incremental").in("status", ["ok", "partial"])
    .not("stats->orders", "is", null).order("id", { ascending: false }).limit(1).maybeSingle();
  const ultima = data?.started_at ? new Date(data.started_at).getTime() - 3600_000 : 0;
  const desde = Math.min(Date.now() - 2 * 3600_000, Math.max(ultima, Date.now() - maxDias * 86400_000));
  stats.orders_desde = new Date(desde).toISOString();
  await fetchOrdersWindow(new Date(desde), new Date(Date.now() + 3600_000), stats, "date_last_updated");
}

async function syncOrdersBackfill(stats: Json, fromOverride?: string) {
  const { data } = await sb.from("settings").select("value").eq("key", "orders_backfill").maybeSingle();
  const cur = (data?.value as { from: string; next: string; done: boolean }) ??
    { from: "2025-01-01", next: "2025-01-01", done: false };
  if (fromOverride) { cur.from = fromOverride; cur.next = fromOverride; cur.done = false; }
  let next = new Date(cur.next + "T00:00:00Z");
  const end = new Date();
  const step = 15 * 86400_000;
  while (next < end && timeLeft() > 20_000) {
    const to = new Date(Math.min(next.getTime() + step, end.getTime() + 3600_000));
    const complete = await fetchOrdersWindow(next, to, stats);
    if (!complete) break;
    next = to;
    cur.next = next.toISOString().slice(0, 10);
    cur.done = next >= end;
    await sb.from("settings").upsert({ key: "orders_backfill", value: cur, updated_at: new Date().toISOString() });
  }
  stats.backfill_next = cur.next;
  stats.backfill_done = cur.done;
}

// ---------------------------------------------------------------- envíos
async function syncShipments(stats: Json, errors: string[], limit: number) {
  const { data: pending, error } = await sb.rpc("pending_shipments", { p_limit: limit });
  if (error) throw new Error(error.message);
  const rows: Json[] = [];
  // deno-lint-ignore no-explicit-any
  await pool((pending ?? []) as any[], 5, async (p) => {
    const s = await meli(`/shipments/${p.shipping_id}`);
    if (!s) return;
    const c = await meli(`/shipments/${p.shipping_id}/costs`);
    rows.push({
      shipment_id: p.shipping_id,
      order_id: p.order_id,
      status: s.status ?? null,
      substatus: s.substatus ?? null,
      logistic_type: s.logistic_type ?? s.logistic?.type ?? null,
      seller_cost: c?.senders?.[0]?.cost ?? null,
      buyer_cost: c?.receiver?.cost ?? null,
      date_created: s.date_created ?? null,
      date_shipped: s.status_history?.date_shipped ?? null,
      date_delivered: s.status_history?.date_delivered ?? null,
      raw: { shipment: s, costs: c },
      synced_at: new Date().toISOString(),
    });
  }, errors);
  await upsert("meli_shipments", rows);
  stats.shipments = rows.length;
  stats.shipments_pending = (pending?.length ?? 0) - rows.length;
}

// ---------------------------------------------------------------- pagos (Mercado Pago)
// Estados que todavía pueden cambiar (un reclamo o una mediación los mueve a approved / refunded / cancelled).
const PAGO_NO_FINAL = ["pending", "in_process", "in_mediation", "authorized"];

/**
 * Pagos nuevos de órdenes pagadas (pending_payments) y, además, los `refresh` pagos sin estado final más
 * antiguos, aunque su orden esté cancelada (antes se quedaban "in_mediation" para siempre).
 */
async function syncPayments(stats: Json, errors: string[], limit: number, refresh = 0) {
  const { data: nuevos, error } = await sb.rpc("pending_payments", { p_limit: limit });
  if (error) throw new Error(error.message);
  // deno-lint-ignore no-explicit-any
  const lista = new Map<string, any>(((nuevos ?? []) as any[]).map((p) => [String(p.payment_id), p]));
  let porRefrescar = 0;
  if (refresh > 0) {
    const { data: viejos, error: e2 } = await sb.from("meli_payments").select("payment_id,order_id")
      .in("status", PAGO_NO_FINAL).order("synced_at", { ascending: true }).limit(refresh);
    if (e2) errors.push("pagos por refrescar: " + e2.message);
    for (const p of viejos ?? []) if (!lista.has(String(p.payment_id))) { lista.set(String(p.payment_id), p); porRefrescar++; }
  }
  const pending = [...lista.values()];
  const rows: Json[] = [];
  // deno-lint-ignore no-explicit-any
  await pool(pending as any[], 5, async (p) => {
    if (timeLeft() < 15_000) return;
    const pay = await meli(`https://api.mercadopago.com/v1/payments/${p.payment_id}`, 0, {}, true);
    if (!pay) return;
    rows.push({
      payment_id: p.payment_id,
      order_id: p.order_id,
      status: pay.status ?? null,
      status_detail: pay.status_detail ?? null,
      date_approved: pay.date_approved ?? null,
      transaction_amount: pay.transaction_amount ?? null,
      total_paid_amount: pay.transaction_details?.total_paid_amount ?? null,
      net_received_amount: pay.transaction_details?.net_received_amount ?? null,
      shipping_amount: pay.shipping_amount ?? null,
      coupon_amount: pay.coupon_amount ?? null,
      charges: pay.charges_details ?? [],
      fee_details: pay.fee_details ?? [],
      raw: pay,
      synced_at: new Date().toISOString(),
    });
  }, errors);
  await upsert("meli_payments", rows);
  stats.payments = rows.length;
  stats.payments_pending = pending.length - rows.length;
  if (refresh > 0) stats.payments_refrescados = porRefrescar;
}

// ---------------------------------------------------------------- visitas
async function syncVisits(stats: Json, errors: string[]) {
  const { data: its } = await sb.from("meli_items").select("item_id").in("status", ["active", "paused"]);
  const rows: Json[] = [];
  await pool((its ?? []).map((i) => i.item_id as string), 5, async (id) => {
    const r = await meli(`/items/${id}/visits/time_window?last=30&unit=day`);
    for (const d of r?.results ?? []) {
      rows.push({ visit_date: String(d.date).slice(0, 10), item_id: id, visits: d.total ?? 0 });
    }
  }, errors);
  await upsert("meli_visits", rows);
  stats.visits = rows.length;
}


// ---------------------------------------------------------------- publicidad (Product Ads)
const ADS_HEADERS = { "api-version": "2" };
let advertiser: { id: number; site: string } | null = null;

async function getAdvertiser() {
  if (advertiser) return advertiser;
  const r = await meli("/advertising/advertisers?product_id=PADS", 0, { "api-version": "1" });
  const a = r?.advertisers?.[0];
  if (!a) throw new Error("Sin cuenta de Product Ads");
  advertiser = { id: a.advertiser_id, site: a.site_id ?? "MLM" };
  return advertiser;
}

const ADS_METRICS = "clicks,prints,cost,units_quantity,direct_amount,indirect_amount,total_amount";

/** Métricas de un día: por campaña y por publicación. La API solo agrega por rango, así que se consulta día por día. */
async function syncAdsDay(day: string, stats: Json) {
  const adv = await getAdvertiser();
  const base = `/marketplace/advertising/${adv.site}/advertisers/${adv.id}/product_ads`;
  const q = `date_from=${day}&date_to=${day}&metrics=${ADS_METRICS}`;
  const camp: Json[] = [];
  for (let offset = 0; offset < 500; offset += 50) {
    const r = await meli(`${base}/campaigns/search?limit=50&offset=${offset}&${q}`, 0, ADS_HEADERS, true);
    for (const c of r?.results ?? []) {
      const m = c.metrics ?? {};
      camp.push({
        fecha: day, campaign_id: c.id, campaign_name: c.name ?? null, status: c.status ?? null,
        cost: m.cost ?? 0, clicks: m.clicks ?? 0, prints: m.prints ?? 0, units: m.units_quantity ?? 0,
        direct_amount: m.direct_amount ?? 0, indirect_amount: m.indirect_amount ?? 0, total_amount: m.total_amount ?? 0,
        daily_budget: c.daily_budget ?? null, acos_target: c.acos_target ?? null, synced_at: new Date().toISOString(),
      });
    }
    if ((r?.results ?? []).length < 50) break;
  }
  const ads: Json[] = [];
  // Estado actual de cada anuncio (active / hold / paused), aunque no tenga métricas: solo con el día de hoy.
  const estado: Json[] = [];
  const esHoy = day === cdmxDate();
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await meli(`${base}/ads/search?limit=100&offset=${offset}&${q}`, 0, ADS_HEADERS, true);
    for (const a of r?.results ?? []) {
      if (esHoy && a.item_id) {
        estado.push({
          item_id: a.item_id, campaign_id: a.campaign_id ?? null, ad_group_id: a.ad_group_id ?? null,
          status: a.status ?? null, status_raw: a.status_raw ?? null, title: a.title ?? null,
          logistic_type: a.logistic_type ?? null, synced_at: new Date().toISOString(),
        });
      }
      const m = a.metrics ?? {};
      if (!(m.cost > 0 || m.clicks > 0 || m.prints > 0 || m.units_quantity > 0)) continue;
      ads.push({
        fecha: day, item_id: a.item_id, campaign_id: a.campaign_id ?? null, title: a.title ?? null,
        cost: m.cost ?? 0, clicks: m.clicks ?? 0, prints: m.prints ?? 0, units: m.units_quantity ?? 0,
        direct_amount: m.direct_amount ?? 0, indirect_amount: m.indirect_amount ?? 0, total_amount: m.total_amount ?? 0,
        synced_at: new Date().toISOString(),
      });
    }
    if ((r?.results ?? []).length < 100) break;
  }
  await upsert("meli_ads_daily", camp, "fecha,campaign_id");
  await upsert("meli_ads_items_daily", ads, "fecha,item_id");
  await upsert("meli_ads_items", estado, "item_id");
  stats.ads_days = ((stats.ads_days as number) ?? 0) + 1;
  stats.ads_rows = ((stats.ads_rows as number) ?? 0) + camp.length + ads.length;
}

/** Últimos `days` días (las métricas de ayer se consolidan a las 10:00 GMT-3, por eso se repasan varios días). */
async function syncAds(stats: Json, errors: string[], days: number) {
  const today = cdmxDate();
  for (let i = 0; i < days && timeLeft() > 15_000; i++) {
    const d = new Date(today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - i);
    try {
      await syncAdsDay(d.toISOString().slice(0, 10), stats);
    } catch (e) {
      errors.push("ads " + String(e).slice(0, 200));
    }
  }
}

/** Historial: hasta 90 días hacia atrás (límite de la API), desde el día más antiguo que aún no tenemos. */
async function syncAdsBackfill(stats: Json, errors: string[]) {
  const today = cdmxDate();
  const { data } = await sb.from("meli_ads_daily").select("fecha").order("fecha", { ascending: true }).limit(1).maybeSingle();
  const oldest = data?.fecha ? new Date(data.fecha + "T12:00:00Z") : new Date(today + "T12:00:00Z");
  const limit = new Date(today + "T12:00:00Z");
  limit.setUTCDate(limit.getUTCDate() - 89);
  let d = new Date(oldest);
  if (!data?.fecha) d.setUTCDate(d.getUTCDate() + 1); // sin datos: empezar por hoy
  while (timeLeft() > 15_000) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (d < limit) { stats.ads_backfill_done = true; break; }
    try {
      await syncAdsDay(d.toISOString().slice(0, 10), stats);
    } catch (e) {
      errors.push("ads " + String(e).slice(0, 200));
      break;
    }
  }
  stats.ads_backfill_oldest = d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- facturación de Mercado Libre (cargos que no se descuentan de la venta)
// La API de facturación admite 5 consultas por minuto: se espacian las llamadas y se sincroniza en su propia corrida.
let lastBillingCall = 0;
async function billingGet(path: string) {
  const wait = lastBillingCall + 13_000 - Date.now();
  if (timeLeft() < wait + 15_000) throw new Error("billing: sin tiempo, se reintenta en la próxima corrida");
  if (wait > 0) await sleep(wait);
  lastBillingCall = Date.now();
  try {
    return await meli(path, 3, {}, true); // attempt=3: sin reintentos internos, el 429 se maneja aquí
  } catch (e) {
    if (String(e).includes("429")) {
      if (timeLeft() < 61_000 + 15_000) throw new Error("billing: ML pidió esperar (429) y ya no hay tiempo; se reintenta en la próxima corrida");
      await sleep(61_000);
      lastBillingCall = Date.now();
      return await meli(path, 3, {}, true);
    }
    throw e;
  }
}

/** Sincroniza los periodos indicados (keys) o los últimos `periods`. Guarda el detalle de cargos y el resumen del periodo. */
type ProgresoBilling = { fecha: string; lista?: string[]; periodos: Record<string, { from_id: number; detalles: boolean; listo: boolean }> };

/**
 * Facturación por pasos: la API permite ~5 consultas por minuto, así que una corrida no alcanza para todo.
 * El avance de cada periodo (último from_id, detalle completo, resumen guardado) se guarda en settings.billing_progreso
 * y la siguiente corrida del mismo día sigue donde se quedó. Cada día empieza de nuevo.
 */
async function syncBilling(stats: Json, errors: string[], periods: number, keys?: string[]) {
  const hoyB = cdmxDate();
  const { data: pg } = await sb.from("settings").select("value").eq("key", "billing_progreso").maybeSingle();
  let prog = (pg?.value as ProgresoBilling | null) ?? { fecha: hoyB, periodos: {} };
  if (prog.fecha !== hoyB || keys?.length) prog = { fecha: hoyB, periodos: {} };
  const guardar = () => sb.from("settings").upsert({ key: "billing_progreso", value: prog, updated_at: new Date().toISOString() });
  let list: string[] = keys ?? prog.lista ?? [];
  if (!list.length) {
    const r = await billingGet(`/billing/integration/monthly/periods?group=ML&document_type=BILL&offset=0&limit=${periods}`);
    list = (r?.results ?? []).map((p: Json) => String(p.key));
    // Primeros 10 días del mes: el mes anterior todavía se está cerrando (cargos tardíos, factura sin pagar).
    // Va primero para que no se quede sin tiempo detrás del mes en curso; se repite hasta que la factura quede pagada.
    const hoy = cdmxDate();
    const anterior = addDays(hoy.slice(0, 8) + "01", -1).slice(0, 8) + "01";
    if (Number(hoy.slice(8, 10)) <= 10) {
      const { data: per } = await sb.from("meli_billing_periods").select("unpaid_amount,synced_at").eq("period_key", anterior).maybeSingle();
      const cerrado = per && Number(per.unpaid_amount) === 0 && String(per.synced_at).slice(0, 10) > hoy.slice(0, 8) + "05";
      list = list.filter((k) => k !== anterior);
      if (!cerrado) list.unshift(anterior);
      stats.billing_mes_anterior = cerrado ? "cerrado" : "pendiente";
    }
    prog.lista = list;
    await guardar();
  }
  let total = 0;
  for (const key of list) {
    const st = prog.periodos[key] ?? { from_id: 0, detalles: false, listo: false };
    prog.periodos[key] = st;
    if (st.listo) continue;
    if (timeLeft() < 30_000) { errors.push(`billing: sin tiempo para el periodo ${key}, sigue en la próxima corrida`); break; }
    let fromId = st.from_id;
    while (!st.detalles && timeLeft() > 20_000) {
      const r = await billingGet(`/billing/integration/periods/key/${key}/group/ML/details?document_type=BILL&limit=1000&from_id=${fromId}`);
      const rows: Json[] = [];
      for (const d of r?.results ?? []) {
        const ci = d.charge_info ?? {};
        rows.push({
          detail_id: ci.detail_id,
          period_key: key,
          creation_date: ci.creation_date_time ?? null,
          detail_type: ci.detail_type ?? null,
          detail_sub_type: ci.detail_sub_type ?? null,
          transaction_detail: ci.transaction_detail ?? null,
          amount: ci.detail_amount ?? 0,
          debited_from_operation: ci.debited_from_operation === "YES" || ci.debited_from_operation === "SI",
          order_id: d.sales_info?.order_id ?? d.sales_info?.[0]?.order_id ?? null,
          document_id: d.document_info?.document_id ?? null,
          raw: d,
          synced_at: new Date().toISOString(),
        });
      }
      await upsert("meli_billing_details", rows);
      total += rows.length;
      const results = r?.results ?? [];
      if (results.length < 1000 || !r?.last_id || r.last_id === fromId) { st.detalles = true; await guardar(); break; }
      fromId = r.last_id;
      st.from_id = fromId;
      await guardar();
    }
    if (!st.detalles || timeLeft() < 20_000) { errors.push(`billing: el periodo ${key} quedó a medias, sigue en la próxima corrida`); break; }
    const s = await billingGet(`/billing/integration/periods/key/${key}/summary/details?group=ML&document_type=BILL`);
    if (s?.bill_includes) {
      await upsert("meli_billing_periods", [{
        period_key: key, date_from: s.period?.date_from ?? null, date_to: s.period?.date_to ?? null,
        total_amount: s.bill_includes.total_amount ?? 0, unpaid_amount: s.payment_collected?.total_debt ?? 0,
        charges: s.bill_includes.charges ?? [], bonuses: s.bill_includes.bonuses ?? [], raw: s, synced_at: new Date().toISOString(),
      }], "period_key");
    }
    st.listo = true;
    await guardar();
    stats.billing_periods = ((stats.billing_periods as number) ?? 0) + 1;
  }
  stats.billing_details = total;
  stats.billing_pendientes = list.filter((k) => !prog.periodos[k]?.listo).length;
}

// ---------------------------------------------------------------- handler
Deno.serve(async (req: Request) => {
  startedAt = Date.now();
  const { data: secret } = await sb.rpc("sync_get_secret");
  if (!secret || req.headers.get("x-sync-key") !== secret) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const kind: string = body.kind ?? "incremental";
  const stats: Json = {};
  const errors: string[] = [];

  // Corridas que se quedaron "running" (la función se cortó por tiempo): se marcan como expiradas.
  await sb.from("sync_runs").update({
    status: "expired", finished_at: new Date().toISOString(),
    error: "La corrida no terminó (se agotó el tiempo de la función). Se marcó como expirada automáticamente.",
  }).eq("status", "running").lt("started_at", new Date(Date.now() - 15 * 60_000).toISOString());

  const { data: run } = await sb.from("sync_runs").insert({ kind }).select("id").single();
  let finished = false;
  const finish = async (status: string, err?: string) => {
    if (finished) return;
    finished = true;
    clearTimeout(guard);
    await sb.from("sync_runs").update({
      finished_at: new Date().toISOString(),
      status,
      stats,
      error: err ?? (errors.length ? errors.slice(0, 20).join("\n") : null),
    }).eq("id", run?.id);
  };

  // Seguro: si algo se alarga más de la cuenta, la corrida se cierra antes de que la plataforma corte la función.
  const guard = setTimeout(() => {
    errors.push("Tiempo agotado: la corrida se cerró antes de terminar; lo pendiente sigue en la próxima.");
    finish("partial").catch(() => {});
  }, DEADLINE_MS + 20_000);

  try {
    await loadCreds();
    const has = (...k: string[]) => k.includes(kind);
    if (has("items", "daily", "full")) await syncItems(stats, errors);
    if (has("stock", "incremental", "daily", "full")) await syncStock(stats, errors);
    // Recuperar huecos de operaciones de Full por tramos: { kind: "full_ops_backfill", from: "2026-10-01", to: "2026-10-07" }.
    // Lo que no alcance queda en pendientes y sigue en las corridas de cada hora.
    if (has("full_ops_backfill")) {
      await syncOperations(stats, errors, 80_000, String(body.from ?? addDays(cdmxDate(), -7)), body.to ? String(body.to) : undefined);
    }
    // Cada hora: solo las órdenes que cambiaron (máx. 7 días atrás). Una vez al día, la corrida "orders" repasa 60 días.
    if (has("incremental")) await syncOrdersCambiadas(stats, Number(body.days ?? 7));
    if (has("orders", "full")) await syncOrdersIncremental(stats, Number(body.days ?? 60));
    if (has("backfill")) await syncOrdersBackfill(stats, body.from);
    if (has("shipments", "incremental", "backfill", "full")) await syncShipments(stats, errors, Number(body.limit ?? 150));
    if (has("payments", "incremental", "full", "payments_refresh")) {
      const refresh = kind === "payments_refresh" ? 2000 : kind === "incremental" ? 40 : 300;
      await syncPayments(stats, errors, Number(body.limit ?? 150), refresh);
    }
    if (has("visits", "daily", "full")) await syncVisits(stats, errors);
    if (has("ads", "daily", "full")) await syncAds(stats, errors, Number(body.days ?? 3));
    // Cada hora: gasto de hoy y estado de los anuncios (para el aviso de publicidad sin stock en Full).
    if (has("incremental")) await syncAds(stats, errors, 1);
    if (has("ads_backfill")) await syncAdsBackfill(stats, errors);
    // Operaciones de Full al final: ML las limita mucho y no deben quitarle tiempo a órdenes y pagos.
    if (has("stock", "incremental", "daily", "full")) {
      // "stock" lo lanza el botón "Revisar ahora", que espera el resultado: corto.
      const tope = kind === "incremental" ? 35_000 : kind === "stock" ? 20_000 : 60_000;
      const budget = Math.max(0, Math.min(tope, timeLeft() - 20_000));
      if (budget > 5_000) await syncOperations(stats, errors, budget);
      else errors.push("operaciones Full: sin tiempo en esta corrida, se consultan en la siguiente");
    }
    if (has("billing")) {
      try {
        await syncBilling(stats, errors, Number(body.periods ?? 2), Array.isArray(body.keys) ? body.keys.map(String) : undefined);
      } catch (e) {
        errors.push(String(e).slice(0, 300));
      }
    }
    if (has("token")) { await refreshToken(); stats.token = "renovado"; }
    await finish(errors.length ? "partial" : "ok");
    return json({ ok: true, run: run?.id, kind, stats, errors: errors.slice(0, 20) });
  } catch (e) {
    await finish("error", String(e));
    return json({ ok: false, run: run?.id, kind, error: String(e), stats, errors }, 500);
  }
});
