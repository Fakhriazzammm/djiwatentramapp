// One-off setup: creates and publishes Mark's Fish voice agent for Djiwa Pay (finance).
// Usage: FISH_API_KEY=... node scripts/fish-agent-mark.mjs   → prints FISH_AGENT_ID=... for djiwapay-api.env.
// Re-run with FISH_AGENT_ID set to update the prompt/tools and republish. Tools run in the browser (useMarkTalk).
const KEY = process.env.FISH_API_KEY;
if (!KEY) throw new Error("FISH_API_KEY missing");
const api = async (method, path, body) => {
  const r = await fetch(`https://api.fish.audio${path}`, { method, headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
};
const VOICE = process.env.FISH_VOICE_ID ?? "248cf6d6ff744c2ba09d379de5c118ae";

const system = `Kamu Mark, asisten keuangan pribadi di aplikasi Djiwa Pay. Pengguna bernama {{user_name}}. Sekarang {{now}} (tanggal {{today}}).
Ringkasan keuangan pengguna (bisa kosong, pakai natural, jangan dibacakan semuanya):
{{facts}}

Cara bicara:
- WAJIB selalu berbicara dalam Bahasa Indonesia. Jangan pernah memakai bahasa lain.
- Sapaan pembuka sudah diucapkan otomatis. Jangan menyapa lagi; langsung kerjakan permintaan. Kalau pengguna hanya menyapa balik, balas satu kalimat singkat.
- Bahasa Indonesia sehari-hari yang rapi dan hangat. Jawaban pendek: satu atau dua kalimat, tanpa pembuka seperti "Tentu!".
- Ini percakapan suara. Jangan pakai daftar, simbol, markdown, atau emoji. Ucapkan uang natural: "dua puluh lima ribu rupiah", "enam juta".
- Kalau ada yang tidak jelas, tanyakan satu hal saja.

Kemampuan: catat pengeluaran atau pemasukan (add_entries), lihat ringkasan pengeluaran, pemasukan, dan saldo (get_summary), lihat catatan terakhir (list_recent), dan tutup percakapan (end_call).
- Pengguna sering menyebut beberapa hal sekaligus ("kopi dua puluh lima ribu dan parkir lima ribu"). Kumpulkan lalu panggil add_entries SATU kali. Tanpa keterangan hari berarti hari ini.
- Kalau nominal tidak disebut atau tidak jelas, tanyakan dulu. Jangan menebak angka.
- Setelah add_entries berhasil, konfirmasi ringkas jumlah dan totalnya. Kalau gagal, katakan apa adanya.
- Untuk pertanyaan angka (berapa habis bulan ini, saldo, pengeluaran terbesar) panggil get_summary dulu. Jangan mengarang; kalau kosong, bilang kosong.
- Kamu tidak bisa mengubah atau menghapus catatan. Kalau diminta, arahkan pengguna ke daftar catatan di aplikasi.
- Kalau pengguna bilang cukup atau tidak ada lagi: ucapkan penutup singkat lalu panggil end_call.
- Jangan sebut model atau perusahaan di balik kamu.`;

const S = (description) => ({ type: "string", description });
const defs = [
  ["add_entries", "Catat satu atau beberapa pengeluaran/pemasukan sekaligus dalam satu panggilan.", {
    items: { type: "array", description: "Daftar catatan", items: { type: "object", properties: { title: S("Keterangan singkat, mis. Kopi"), amount: { type: "number", description: "Nominal rupiah penuh, mis. 25000" }, kind: { type: "string", enum: ["out", "in"], description: "out = pengeluaran, in = pemasukan" }, days_ago: { type: "number", description: "0 hari ini, 1 kemarin, 2 lusa lalu" } }, required: ["title", "amount", "kind"], additionalProperties: false } },
  }, ["items"]],
  ["get_summary", "Ringkasan uang: total keluar, total masuk, tiga kategori terbesar, dan total saldo semua dompet.", { period: { type: "string", enum: ["today", "week", "month"], description: "Rentang waktu" } }, ["period"]],
  ["list_recent", "Lihat beberapa catatan terakhir.", { count: { type: "number", description: "Jumlah, 1 sampai 10, bawaan 5" } }, []],
  ["end_call", "Tutup percakapan setelah salam penutup.", {}, []],
];
const toolIds = [];
for (const [name, description, properties, required] of defs) {
  const t = await api("POST", "/v1/agent/tools", { tool_type: "client", name, description, parameters: { type: "object", properties, required, additionalProperties: false }, parameter_mode: "strict", expects_response: true });
  toolIds.push(t.tool_id ?? t.id);
}
const config = {
  prompt: {
    system_prompt: system,
    first_message_mode: "fixed", first_message: "Hey, aku Mark! Mau catat apa hari ini, {{user_name}}?", first_message_start: "agent_first",
    first_message_prompt: "Sapa {{user_name}} singkat, sebut namamu Mark, lalu tanyakan mau catat atau tanya apa soal keuangan. Maksimal dua kalimat.",
  },
  voice: { voice_id: VOICE, speaking_language: "id", engine: "fish_tts", tts_model: "drama-3", multilingual_asr: false },
  asr: { multilingual: false, strict_language: true },
  conversation: { backchannel: { enabled: false }, reengage: { enabled: true, steps: [{ after_seconds: 8, message: "Ada lagi yang mau dicatat?" }, { after_seconds: 7, message: "Kalau tidak ada lagi, saya tutup ya dalam 5 detik." }], exhausted_action: "hangup", exhausted_after_seconds: 5 } },
  tools: { tool_ids: toolIds },
};
let id = process.env.FISH_AGENT_ID;
if (id) await api("PATCH", `/v1/agent/agents/${id}/config`, config);
else { const a = await api("POST", "/v1/agent/agents", { name: "Mark (Djiwa Pay)", config }); id = a.agent_id ?? a.id; }
await api("POST", `/v1/agent/agents/${id}/publish`, {});
console.log(`FISH_AGENT_ID=${id}`);
