# PENDIENTE (no aplicado): meli-sync liga cada inventario de Full a la publicación activa

Va junto con `full_liga_publicacion_activa.sql`. Cambio en `supabase/functions/meli-sync/index.ts`, función `syncStock`:
reemplazar el armado de `targets` (las dos lecturas y los dos `for`) por esto, que elige la publicación por estado.

```ts
  // Inventario → publicación preferida (activa > pausada > en revisión > inactiva > cerrada)
  const rango: Record<string, number> = { active: 0, paused: 1, under_review: 2, inactive: 3 };
  const { data: est } = await sb.from("meli_items").select("item_id,status").range(0, 9999);
  const status = new Map((est ?? []).map((r) => [r.item_id as string, rango[r.status as string] ?? 4]));
  const targets = new Map<string, { item_id: string; variation_id: number | null; r: number }>();
  const poner = (inv: string, item_id: string, variation_id: number | null) => {
    const r = status.get(item_id) ?? 4;
    const cur = targets.get(inv);
    if (!cur || r < cur.r || (r === cur.r && cur.variation_id == null && variation_id != null)) targets.set(inv, { item_id, variation_id, r });
  };
  for (const v of vars ?? []) poner(v.inventory_id, v.item_id, v.variation_id);
  for (const it of its ?? []) poner(it.inventory_id, it.item_id, null);
```
(las lecturas de `meli_variations` y `meli_items` con inventario también deben paginarse con `.range()`).
