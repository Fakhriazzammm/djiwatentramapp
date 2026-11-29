import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

type Json = Record<string, unknown>;
const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!supabaseUrl || !serviceRoleKey) throw new Error("Missing Supabase function secrets");
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

function response(body: Json, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function fail(code: string, message: string, status = 400) {
  return response({ success: false, error: { code, message } }, status);
}
function text(value: unknown) { return typeof value === "string" ? value.trim() : ""; }

/** Pemilik kartu = sourceId + email yang cocok, sama seperti customer-wallet dan customer-features. */
async function ownedCustomer(sourceId: string, email: string) {
  if (!sourceId || !email) throw new Error("sourceId dan email wajib diisi");
  const { data, error } = await admin.schema("pos").from("customers").select("source_id,email").eq("source_id", sourceId).maybeSingle();
  if (error) throw error;
  if (!data || text(data.email).toLowerCase() !== email.toLowerCase()) throw new Error("Customer tidak dikenali");
  return data;
}

function jakartaDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

async function card(customerId: string) {
  const pos = admin.schema("pos");
  const [settingsRes, stampsRes, rewardsRes] = await Promise.all([
    pos.from("loyalty_settings").select("enabled,min_order_amount,reward_valid_days,max_discount_percent").eq("id", 1).maybeSingle(),
    pos.from("loyalty_stamps").select("id,card_no,position,stamp_day,seen_at").eq("customer_id", customerId).order("card_no", { ascending: true }).order("position", { ascending: true }),
    pos.from("loyalty_rewards").select("id,card_no,milestone,kind,label,percent,max_discount_amount,product_source_id,product_name,status,expires_at,used_at,seen_at,created_at").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(30),
  ]);
  if (settingsRes.error) throw settingsRes.error;
  if (stampsRes.error) throw stampsRes.error;
  if (rewardsRes.error) throw rewardsRes.error;
  const stamps = stampsRes.data ?? [];
  const total = stamps.length;
  // Kartu aktif: kelipatan 10 yang sudah penuh langsung tampil sebagai kartu penuh sampai stempel berikutnya masuk.
  const cardNo = total === 0 ? 1 : Math.ceil(total / 10);
  const current = stamps.filter((s: any) => s.card_no === cardNo).map((s: any) => ({ position: s.position, day: s.stamp_day, seen: Boolean(s.seen_at) }));
  const today = jakartaDay();
  const now = Date.now();
  const rewards = (rewardsRes.data ?? []).map((r: any) => ({
    id: r.id,
    cardNo: r.card_no,
    milestone: r.milestone,
    kind: r.kind,
    label: r.label,
    percent: r.percent === null ? null : Number(r.percent),
    maxDiscountAmount: r.max_discount_amount === null ? null : Number(r.max_discount_amount),
    productId: r.product_source_id,
    productName: r.product_name,
    status: r.status === "used" ? "used" : new Date(r.expires_at).getTime() <= now ? "expired" : "available",
    expiresAt: r.expires_at,
    revealed: Boolean(r.seen_at),
  }));
  return {
    enabled: settingsRes.data?.enabled !== false,
    minOrderAmount: Number(settingsRes.data?.min_order_amount ?? 15000),
    maxDiscountPercent: Number(settingsRes.data?.max_discount_percent ?? 20),
    cardNo,
    totalStamps: total,
    stamps: current,
    todayStamped: stamps.some((s: any) => s.stamp_day === today),
    rewards,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return response({ ok: true });
  if (req.method !== "POST") return fail("METHOD_NOT_ALLOWED", "Method not allowed", 405);
  try {
    const body = await req.json() as Json;
    const action = text(body.action);
    const sourceId = text(body.sourceId);
    await ownedCustomer(sourceId, text(body.email));

    if (action === "get") return response({ success: true, card: await card(sourceId) });

    if (action === "seen") {
      // Dipanggil setelah animasi stempel dan pengungkapan hadiah selesai diputar.
      const now = new Date().toISOString();
      const { error: stampError } = await admin.schema("pos").from("loyalty_stamps").update({ seen_at: now }).eq("customer_id", sourceId).is("seen_at", null);
      if (stampError) throw stampError;
      const { error: rewardError } = await admin.schema("pos").from("loyalty_rewards").update({ seen_at: now }).eq("customer_id", sourceId).is("seen_at", null);
      if (rewardError) throw rewardError;
      return response({ success: true, card: await card(sourceId) });
    }
    return fail("UNKNOWN_ACTION", "Gunakan action get atau seen", 404);
  } catch (error) {
    console.error("customer-loyalty failed", error);
    return fail("LOYALTY_ERROR", error instanceof Error ? error.message : "Gagal memuat kartu stempel", 400);
  }
});
