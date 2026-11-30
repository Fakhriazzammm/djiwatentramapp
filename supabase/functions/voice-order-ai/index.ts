import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

// Pesan suara pintar: ucapan pelanggan (hasil speech-to-text, bisa salah dengar) → item menu, saran, dan balasan singkat.
// AI hanya memilih dari daftar menu yang dikirim; harga tidak pernah ditentukan AI (dihitung di aplikasi).
type Json = Record<string, unknown>;
const url = Deno.env.get("SUPABASE_URL") ?? "";
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).schema("pos");

const json = (body: Json, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

type MenuIn = { id: string; name: string; groups?: Array<{ name: string; options: string[] }> };
const cache = new Map<string, { at: number; value: Json }>();
const hits = new Map<string, { n: number; at: number }>();

function rateLimited(ip: string) {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.at > 60_000) { hits.set(ip, { n: 1, at: now }); return false; }
  h.n += 1;
  return h.n > 20;
}

const SYSTEM = `Kamu asisten pemesanan suara untuk kafe & resto Djiwa Tentram. Tugasmu: ubah ucapan pelanggan menjadi pesanan dari DAFTAR MENU.
Ucapan berasal dari speech-to-text sehingga sering salah dengar (contoh "amerika no" = Americano, "kofi tentram" = Tentrem Koffie, "late" = Latte). Cocokkan dengan nama menu yang paling masuk akal.
Aturan:
- Gunakan HANYA id dari daftar menu. Jangan mengarang menu.
- "qty" dari ucapan (satu/sebuah=1, dua=2, ...). Jika tidak disebut, 1. Jumlah hanya untuk SATU kali menyebut; jangan menggandakan.
- "options": isi pilihan varian bila disebut (mis. panas/hot, dingin/es/ice, pedas), sesuai nama group dan opsi PERSIS dari daftar. Jangan isi bila tidak disebut.
- "note": keterangan khusus ("tanpa es", "less sugar", "tanpa bawang"); kosong bila tidak ada.
- AMBIGU: jika satu sebutan cocok ke beberapa menu (mis. "nasi ayam" bisa Kemangi/Mentega/Charsiu), JANGAN masukkan ke "items" sama sekali. Taruh semua kandidat di "suggestions" dengan "for" berisi frasa yang disebut pelanggan ("nasi ayam"), "qty" jumlahnya, dan "ask" berupa pertanyaan singkat ("Nasi ayam yang mana?"). Tiap kandidat satu entri dengan "for" yang sama. Item lain yang jelas tetap masuk "items".
- Jika menu yang disebut tidak ada tetapi ada yang mirip (mis. "es teh" → Lemon Tea, Peach Tea), taruh yang mirip di "suggestions", bukan di "items".
- Setiap menu di "items" muncul SATU kali saja.
- Jika pelanggan bertanya/ngobrol ("yang seger apa?", "rekomendasi dong", "makanan berat"), jawab di "reply" (1-2 kalimat santai Bahasa Indonesia) dan taruh 1-3 menu yang cocok di "suggestions". Jangan masukkan ke "items" kecuali jelas dipesan.
- Jika tidak ada hubungannya dengan menu, "items" dan "suggestions" kosong dan "reply" mengarahkan pelanggan menyebut menu.
Keluarkan HANYA JSON: {"items":[{"id":"","qty":1,"options":{},"note":""}],"suggestions":[{"id":"","for":"","qty":1,"ask":""}],"reply":""}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "POST required" }, 405);
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    if (rateLimited(ip)) return json({ success: false, error: "RATE_LIMITED" }, 429);
    const body = await req.json() as Json;
    const text = str(body.text, 300);
    const menu = (Array.isArray(body.menu) ? body.menu : []).slice(0, 120).map((m: any) => ({
      id: str(m?.id, 60), name: str(m?.name, 80),
      groups: (Array.isArray(m?.groups) ? m.groups : []).slice(0, 4).map((g: any) => ({ name: str(g?.name, 40), options: (Array.isArray(g?.options) ? g.options : []).slice(0, 6).map((o: unknown) => str(o, 30)) })),
    })).filter((m: MenuIn) => m.id && m.name) as MenuIn[];
    if (!text || menu.length === 0) return json({ success: false, error: "BAD_REQUEST" }, 400);

    const ck = `${text.toLowerCase()}|${menu.length}|${menu[0].id}|${menu[menu.length - 1].id}`;
    const cached = cache.get(ck);
    if (cached && Date.now() - cached.at < 120_000) return json({ success: true, ...cached.value, cached: true });

    const { data: s } = await db.from("voice_ai_settings").select("enabled,api_key,model,base_url").eq("id", 1).maybeSingle();
    if (!s?.enabled || !s.api_key) return json({ success: false, error: "AI_DISABLED" }, 503);
    const { data: ok } = await db.rpc("voice_ai_take_quota");
    if (!ok) return json({ success: false, error: "QUOTA" }, 429);

    // Id pendek (m1, m2, …) supaya prompt kecil; dipetakan balik ke id asli.
    const short = new Map<string, string>();
    const lines = menu.map((m, i) => {
      const sid = `m${i + 1}`;
      short.set(sid, m.id);
      const g = (m.groups ?? []).filter((x) => x.name && x.options.length).map((x) => `${x.name}=[${x.options.join("|")}]`).join("; ");
      return `${sid}|${m.name}${g ? `|${g}` : ""}`;
    });

    const ai = await fetch(`${String(s.base_url).replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.api_key}` },
      body: JSON.stringify({
        model: s.model, temperature: 0.1, max_tokens: 800, response_format: { type: "json_object" },
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `DAFTAR MENU (id|nama|varian):\n${lines.join("\n")}\n\nUCAPAN: ${text}` }],
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!ai.ok) { console.error("voice-order-ai upstream", ai.status, (await ai.text().catch(() => "")).slice(0, 200)); return json({ success: false, error: "UPSTREAM" }, 502); }
    const out = await ai.json() as any;
    let parsed: any = {};
    try { parsed = JSON.parse(String(out?.choices?.[0]?.message?.content ?? "{}").replace(/^```json\s*|\s*```$/g, "")); } catch { parsed = {}; }

    const byId = new Map(menu.map((m, i) => [`m${i + 1}`, m]));
    const items = (Array.isArray(parsed.items) ? parsed.items : []).slice(0, 12).flatMap((it: any) => {
      const m = byId.get(str(it?.id, 10));
      if (!m) return [];
      const options: Record<string, string> = {};
      for (const [g, o] of Object.entries((it?.options && typeof it.options === "object" ? it.options : {}) as Record<string, unknown>)) {
        const grp = (m.groups ?? []).find((x) => x.name.toLowerCase() === g.toLowerCase());
        const opt = grp?.options.find((x) => x.toLowerCase() === String(o).trim().toLowerCase());
        if (grp && opt) options[grp.name] = opt;
      }
      return [{ productId: short.get(str(it.id, 10)), qty: Math.max(1, Math.min(20, Math.round(Number(it?.qty) || 1))), options, note: str(it?.note, 80) }];
    });
    const suggestions = (Array.isArray(parsed.suggestions) ? parsed.suggestions : []).slice(0, 9).flatMap((sg: any) => {
      const m = byId.get(str(sg?.id, 10));
      return m ? [{ productId: short.get(str(sg.id, 10)), for: str(sg?.for, 60), qty: Math.max(1, Math.min(20, Math.round(Number(sg?.qty) || 1))), ask: str(sg?.ask, 120) }] : [];
    });
    const value = { items, suggestions, reply: str(parsed.reply, 240) };
    cache.set(ck, { at: Date.now(), value });
    if (cache.size > 200) cache.delete(cache.keys().next().value as string);
    return json({ success: true, ...value, model: s.model });
  } catch (error) {
    console.error("voice-order-ai failed", error);
    return json({ success: false, error: "INTERNAL" }, 500);
  }
});
