/**
 * Pengurai pesanan suara (Bahasa Indonesia) → item menu.
 * Berjalan di perangkat, tanpa AI berbayar: kalimat dipecah per item, jumlah dibaca dari angka
 * atau kata ("dua", "se-"), lalu nama menu dicocokkan dengan kemiripan token + bigram.
 */
export type VoiceVariationGroup = { type?: string; name?: string; options: Array<{ name: string; price: number }> };
export type VoiceProduct = { id: string; name: string; price: number; variations?: VoiceVariationGroup[] | null };
export type VoiceParsedItem = { productId: string; quantity: number; options: Record<string, string>; note: string; heard: string; score: number };
export type VoiceSuggestion = { heard: string; quantity: number; note: string; candidates: Array<{ productId: string; score: number }> };
export type VoiceParseResult = { items: VoiceParsedItem[]; unmatched: string[]; suggestions: VoiceSuggestion[] };

const NUMBER_WORDS: Record<string, number> = {
  satu: 1, se: 1, sebuah: 1, sebiji: 1, segelas: 1, sepiring: 1, secangkir: 1, sebotol: 1, seporsi: 1, sepotong: 1,
  dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, delapan: 8, sembilan: 9, sepuluh: 10,
  sebelas: 11, selusin: 12, one: 1, two: 2, three: 3, four: 4, five: 5,
};
const UNIT_WORDS = new Set(["porsi", "gelas", "cup", "piring", "biji", "buah", "botol", "cangkir", "potong", "pcs", "bungkus", "mangkok", "mangkuk", "item", "x", "kali"]);
const FILLER = new Set(["saya", "aku", "mau", "pesan", "pesen", "order", "minta", "tolong", "ya", "yang", "deh", "dong", "kak", "mas", "mbak", "yah", "nya", "aja", "saja", "juga", "lagi", "ini", "itu", "tambah", "tambahin", "terus", "lalu", "kemudian", "pakai", "pake", "sama", "dengan", "and", "the", "please", "gak", "nggak", "ga", "eh", "hmm", "em", "beli", "beliin", "bikin", "bikinin", "kasih", "ambil", "dapet", "pengen", "pingin", "ingin", "boleh", "bisa", "mohon", "satu-satu", "nih", "tuh", "kok", "sih"]);
// Keterangan per item yang bukan nama menu ("tanpa es", "less sugar", "pedas"): dicatat sebagai catatan.
const NOTE_PATTERNS = [
  /\b(tanpa|gak pake|nggak pake|ga pake|gak usah|nggak usah)\s+(es|gula|susu|sambal|bawang|daun bawang|seledri|kacang|telur|keju|sayur|micin|msg|pedas|kerupuk|[a-z]{3,})\b/g,
  /\b(no|less)\s+(ice|sugar|es|gula)\b/g,
  /\b(less|extra|ekstra|tambah|banyakin|dikit)\s+(sugar|gula|es|ice|pedas|sambal|keju|susu|shot)\b/g,
  /\b(pedas|pedes|tidak pedas|sedang|manis|tidak manis|panas|anget|hangat)\b/g,
  /\b(dibungkus|bungkus|take away|takeaway|makan di sini)\b/g,
];
const SYNONYMS: Array<[RegExp, string]> = [
  [/\btenteram\b|\btentrem\b|\btentarm\b|\btentran\b|\btentra\b/g, "tentram"],
  [/\bkrispi\b|\bcrispi\b|\bkrispy\b/g, "crispy"], [/\bkopi\b/g, "kopi"], [/\bkofi\b|\bkoffie\b|\bcoffee\b/g, "kopi"],
  [/\bes\b/g, "es"], [/\bice\b|\biced\b/g, "es"], [/\bteh\b|\btea\b/g, "teh"], [/\bsusu\b|\bmilk\b/g, "susu"],
  [/\bcokelat\b|\bcoklat\b|\bchocolate\b/g, "coklat"], [/\bayam\b|\bchicken\b/g, "ayam"], [/\bnasi\b|\brice\b/g, "nasi"],
  [/\blatte\b|\blate\b|\blatey\b/g, "latte"], [/\bmatcha\b|\bmacha\b|\bmaca\b/g, "matcha"], [/\bkentang\b|\bfries\b/g, "kentang"], [/\btelor\b/g, "telur"], [/\bpedes\b|\bpedess\b/g, "pedas"],
];

export function normalizeText(value: string) {
  let text = value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ");
  for (const [re, to] of SYNONYMS) text = text.replace(re, to);
  return text.replace(/\s+/g, " ").trim();
}

const tokens = (value: string) => normalizeText(value).split(" ").filter((t) => t && !FILLER.has(t));

function bigrams(value: string) {
  const s = ` ${value} `;
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i += 1) out.push(s.slice(i, i + 2));
  return out;
}

function dice(a: string, b: string) {
  if (!a || !b) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  const pool = new Map<string, number>();
  for (const g of B) pool.set(g, (pool.get(g) ?? 0) + 1);
  let hit = 0;
  for (const g of A) { const n = pool.get(g) ?? 0; if (n > 0) { hit += 1; pool.set(g, n - 1); } }
  return (2 * hit) / (A.length + B.length);
}

/**
 * Kunci bunyi: speech-to-text sering memecah/mengeja ulang nama asing ("amerika no" untuk "americano",
 * "kofi" untuk "koffie"). Ejaan disamakan lalu spasi dihapus supaya dibandingkan sebagai satu bunyi.
 */
export function phonetic(value: string) {
  return normalizeText(value)
    .replace(/ph/g, "f").replace(/ch/g, "c").replace(/sh/g, "s").replace(/th/g, "t").replace(/gh/g, "g")
    .replace(/q/g, "k").replace(/c/g, "k").replace(/x/g, "ks").replace(/z/g, "s").replace(/v/g, "f").replace(/f/g, "p").replace(/w/g, "u")
    .replace(/y/g, "i").replace(/ie\b/g, "i").replace(/ee/g, "i").replace(/oo/g, "u").replace(/ou/g, "u")
    .replace(/(.)\1+/g, "$1").replace(/\s+/g, "");
}

/** Skor 0..1 seberapa cocok potongan kalimat dengan nama menu. */
export function matchScore(phrase: string, productName: string) {
  const p = tokens(phrase);
  const n = tokens(productName);
  if (p.length === 0 || n.length === 0) return 0;
  let covered = 0;
  for (const nt of n) {
    const best = Math.max(...p.map((pt) => (pt === nt ? 1 : pt.length >= 3 && nt.length >= 3 && (pt.startsWith(nt) || nt.startsWith(pt)) ? 0.85 : dice(pt, nt))));
    covered += best >= 0.6 ? best : 0;
  }
  const tokenScore = covered / n.length;
  const whole = dice(p.join(" "), n.join(" "));
  // Pelanggan sering menyebut sebagian nama ("matcha" untuk "Matcha Premium"): bila semua kata yang
  // diucapkan ada di nama menu, anggap cocok kuat.
  const phraseHits = p.filter((pt) => n.some((nt) => pt === nt || (pt.length >= 3 && nt.length >= 3 && (pt.startsWith(nt) || nt.startsWith(pt))) || dice(pt, nt) >= 0.75)).length;
  const phraseCov = phraseHits / p.length;
  const firstMatch = p[0] === n[0] || dice(p[0], n[0]) >= 0.75 ? 1 : 0;
  const partial = phraseCov === 1 ? 0.6 + 0.2 * tokenScore + 0.1 * firstMatch : 0;
  // Bandingkan bunyi tanpa spasi; juga sebagai bagian awal nama ("amerikano" ⊂ "amerikanolongblak").
  const pp = phonetic(p.join(" "));
  const np = phonetic(n.join(" "));
  const sound = Math.max(dice(pp, np), pp.length >= 5 && np.startsWith(pp) ? 0.62 + 0.3 * (pp.length / np.length) : 0, np.length >= 5 && pp.includes(np) ? 0.95 : 0);
  return Math.max(tokenScore * 0.85 + whole * 0.15, partial, p.length >= n.length ? whole : 0, sound);
}

const isQty = (w: string) => /^\d{1,2}$/.test(w) || NUMBER_WORDS[w] != null;

/**
 * Pecah kalimat per item. Selain koma/"dan"/"sama", ucapan tanpa jeda ("dua nasi kemangi satu lemon tea")
 * dipecah di angka: angka memulai item baru bila item berjalan sudah punya jumlah, atau menutup item
 * berjalan bila jumlahnya diucapkan di belakang ("nasi kemangi dua lemon tea satu").
 */
function splitSegments(text: string) {
  const chunks = text.toLowerCase().split(/[,.;\n]+|\b(?:dan|sama|plus|terus|trus|lalu|ditambah|and)\b/g).map((c) => normalizeText(c ?? "")).filter(Boolean);
  const segments: string[] = [];
  for (const chunk of chunks) {
    let words: string[] = [];
    let hasQty = false;
    let hasName = false;
    const flush = () => { if (words.length) segments.push(words.join(" ")); words = []; hasQty = false; hasName = false; };
    for (const w of chunk.split(" ")) {
      if (isQty(w)) {
        if (hasQty && hasName) { flush(); words.push(w); hasQty = true; continue; }
        if (!hasQty && hasName) { words.push(w); flush(); continue; }
        words.push(w); hasQty = true; continue;
      }
      words.push(w);
      if (!UNIT_WORDS.has(w) && !FILLER.has(w)) hasName = true;
    }
    flush();
  }
  return segments;
}

function readQuantity(segment: string): { quantity: number; rest: string } {
  const words = segment.split(" ");
  let quantity: number | null = null;
  const rest: string[] = [];
  for (const w of words) {
    if (quantity === null && /^\d{1,2}$/.test(w)) { quantity = Number(w); continue; }
    if (quantity === null && NUMBER_WORDS[w] != null) { quantity = NUMBER_WORDS[w]; continue; }
    if (UNIT_WORDS.has(w)) continue;
    rest.push(w);
  }
  return { quantity: Math.min(20, Math.max(1, quantity ?? 1)), rest: rest.join(" ") };
}

function readNotes(segment: string) {
  const notes: string[] = [];
  let rest = segment;
  for (const re of NOTE_PATTERNS) {
    rest = rest.replace(re, (m) => { notes.push(m.trim()); return " "; });
  }
  return { note: [...new Set(notes)].join(", "), rest: rest.replace(/\s+/g, " ").trim() };
}

function readOptions(segment: string, product: VoiceProduct) {
  const options: Record<string, string> = {};
  const words = ` ${segment} `;
  for (const group of product.variations ?? []) {
    for (const option of group.options ?? []) {
      const name = normalizeText(option.name);
      const short = name.length === 1 ? name : "";
      const aliases = [name, ...(name === "large" ? ["besar", "gede"] : name === "small" ? ["kecil"] : name === "medium" || name === "regular" ? ["sedang", "reguler"] : name === "hot" ? ["panas", "hangat"] : name === "panas" ? ["hot", "hangat", "anget"] : name === "dingin" ? ["ice", "iced", "cold"] : name === "ice" || name === "iced" || name === "es" ? ["dingin", "es"] : [])];
      if (aliases.some((a) => a && words.includes(` ${a} `)) || (short && words.includes(` ${short} `))) { options[group.type ?? group.name ?? "Pilihan"] = option.name.trim(); break; }
    }
  }
  return options;
}

const MIN_SCORE = 0.55;
const SUGGEST_SCORE = 0.45;
const MODIFIER_WORDS = ["hot", "iced", "cold", "ice", "besar", "kecil", "sedang", "panas", "dingin", "hangat", "large", "small", "medium"];

function rankProducts(rest: string, products: VoiceProduct[]) {
  return products.map((product) => {
    // Kata pilihan varian ("dingin", "pedas") bukan bagian nama menu.
    const optionWords = new Set((product.variations ?? []).flatMap((g) => (g.options ?? []).map((o) => normalizeText(o.name))));
    const phrase = rest.split(" ").filter((w) => !optionWords.has(w) && !MODIFIER_WORDS.includes(w)).join(" ");
    return { product, score: matchScore(phrase || rest, product.name) };
  }).sort((a, b) => b.score - a.score);
}

export function parseVoiceOrder(text: string, products: VoiceProduct[]): VoiceParseResult {
  const items: VoiceParsedItem[] = [];
  const unmatched: string[] = [];
  const suggestions: VoiceSuggestion[] = [];
  for (const raw of splitSegments(text)) {
    const { note, rest: withoutNotes } = readNotes(raw);
    const { quantity, rest } = readQuantity(withoutNotes);
    if (!tokens(rest).length) {
      // Hanya keterangan ("tanpa es") → tempelkan ke item sebelumnya.
      if (note && items.length) items[items.length - 1].note = [items[items.length - 1].note, note].filter(Boolean).join(", ");
      continue;
    }
    const ranked = rankProducts(rest, products);
    const best = ranked[0];
    // Dua kandidat sama kuat ("nasi ayam" → Kemangi/Mentega): tanyakan, jangan menebak.
    const ambiguous = best && ranked[1] && best.score - ranked[1].score < 0.04 && best.score < 0.95;
    if (!best || best.score < MIN_SCORE || ambiguous) {
      const candidates = ranked.filter((r) => r.score >= SUGGEST_SCORE).slice(0, 3).map((r) => ({ productId: r.product.id, score: r.score }));
      if (candidates.length) suggestions.push({ heard: raw, quantity, note, candidates });
      else unmatched.push(raw);
      continue;
    }
    const options = readOptions(raw, best.product);
    // Keterangan yang sudah menjadi pilihan varian (mis. "pedas", "dingin") tidak diulang di catatan.
    const chosen = new Set(Object.values(options).map((o) => normalizeText(o)));
    const cleanNote = note.split(", ").filter((n) => n && !chosen.has(normalizeText(n))).join(", ");
    items.push({ productId: best.product.id, quantity, options, note: cleanNote, heard: raw, score: best.score });
  }
  return { items, unmatched, suggestions };
}

/** Rekomendasi bebas dari obrolan ("yang seger", "kopi", "makanan berat") untuk saran tanpa nama menu jelas. */
export function suggestFromChat(text: string, products: VoiceProduct[], limit = 3) {
  const t = tokens(text);
  if (!t.length) return [];
  return products
    .map((product) => {
      const name = tokens(product.name);
      const hits = t.filter((w) => w.length >= 3 && name.some((n) => n === w || n.startsWith(w) || dice(n, w) >= 0.7)).length;
      return { productId: product.id, score: hits / t.length };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Gabungkan item yang sama (produk + opsi + catatan) supaya "dua latte, latte satu lagi" jadi 3. */
export function mergeItems(items: VoiceParsedItem[]) {
  const out: VoiceParsedItem[] = [];
  for (const item of items) {
    const key = `${item.productId}|${JSON.stringify(item.options)}|${item.note}`;
    const found = out.find((o) => `${o.productId}|${JSON.stringify(o.options)}|${o.note}` === key);
    if (found) found.quantity = Math.min(20, found.quantity + item.quantity);
    else out.push({ ...item, options: { ...item.options } });
  }
  return out;
}

// ───────────────────────── AI (gateway AI internal lewat edge function voice-order-ai) ─────────────────────────
export type VoiceAiResult = {
  items: Array<{ productId: string; qty: number; options: Record<string, string>; note: string }>;
  suggestions: Array<{ productId: string; for: string; qty: number; ask: string }>;
  reply: string;
};

export function toAiMenu(products: VoiceProduct[]) {
  return products.map((p) => ({
    id: p.id, name: p.name,
    groups: (p.variations ?? []).map((g) => ({ name: String(g.type ?? g.name ?? ""), options: (g.options ?? []).map((o) => o.name.trim()) })),
  }));
}
