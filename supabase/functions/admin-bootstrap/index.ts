// Alta de usuarios del ERP. Protegida con la clave interna (x-sync-key).
// (Copia de la versión desplegada, v1. Pendiente de borrar cuando el dueño lo indique.)
// Qué hace: recibe { email, password }; si el correo está en allowed_users crea el usuario en Supabase Auth
// (o le cambia la contraseña si ya existe), con el correo confirmado.
import { createClient } from "npm:@supabase/supabase-js@2.49.0";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  const { data: secret } = await sb.rpc("sync_get_secret");
  if (!secret || req.headers.get("x-sync-key") !== secret) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!email || password.length < 8) return json({ error: "email y password (min 8) requeridos" }, 400);

  const { data: allowed } = await sb.from("allowed_users").select("email").eq("email", email).maybeSingle();
  if (!allowed) return json({ error: "email no está en allowed_users" }, 403);

  const { data: list } = await sb.auth.admin.listUsers({ perPage: 200 });
  const existing = list?.users.find((u) => u.email?.toLowerCase() === email);
  if (existing) {
    const { error } = await sb.auth.admin.updateUserById(existing.id, { password, email_confirm: true });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, action: "password_updated", id: existing.id });
  }
  const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true, action: "created", id: data.user?.id });
});
