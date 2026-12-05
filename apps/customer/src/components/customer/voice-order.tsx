import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Keyboard, Mic, Minus, Plus, RotateCcw, Search, Square, UtensilsCrossed, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import type { CartItem } from "@/components/customer/types";
import { useHybridActiveDiscounts, useHybridAllProducts, useHybridCategories } from "@/hooks/use-hybrid-pos-data";
import { useCustomerAuth } from "@/hooks/use-customer-auth";
import { useOrderContext } from "@/hooks/use-order-context";
import { getCustomerHiddenCategoryIds } from "@/lib/customer-catalog-visibility";
import { calculateEffectivePrice } from "@/lib/utils/pricing";
import { invokeEdgeFunction } from "@/lib/api-helper";
import { mergeItems, normalizeText, parseVoiceOrder, suggestFromChat, toAiMenu, type VoiceAiResult, type VoiceParseResult, type VoiceParsedItem, type VoiceProduct, type VoiceSuggestion } from "@/lib/voice-order-parser";
import { cn } from "@/lib/utils";

/*
 * Pesan cepat pakai suara. Tombol utama di tengah navigasi bawah:
 * - diam: cincin "bernapas" + ikon mikrofon mengangguk + gelembung petunjuk sesekali, supaya terlihat bisa ditekan;
 * - ditekan: gelembung tumbuh dari tombol, memantul, lalu membesar selayar dan halaman pesan suara muncul.
 * Suara diubah jadi teks oleh browser (Web Speech API, id-ID); teks dicocokkan ke menu di perangkat
 * (lib/voice-order-parser). Hasilnya masuk keranjang biasa lalu lanjut ke alur checkout yang sudah ada.
 */

const HINT_KEY = "djiwa.voice-order.hint-seen";
/** Area yang benar-benar terlihat (di atas keyboard). iOS tidak mengecilkan layout saat keyboard muncul, jadi lembar input harus mengikuti visualViewport. */
function useVisibleViewport() {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setBox({ top: vv.offsetTop, height: vv.height });
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => { vv.removeEventListener("resize", update); vv.removeEventListener("scroll", update); };
  }, []);
  return box;
}

type AskField = "name" | "table" | "pax" | "phone";
type AskValues = Record<AskField, string>;
const GUEST_DATA_KEY = "guest-data";

const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;

type SpeechRecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: any) => void) | null; onerror: ((event: any) => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
const getRecognition = (): (new () => SpeechRecognitionLike) | null =>
  typeof window === "undefined" ? null : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null);

// ───────────────────────── tombol navigasi ─────────────────────────
export function VoiceOrderNavButton() {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLButtonElement | null>(null);
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [hint, setHint] = useState(false);

  // Gelembung petunjuk: muncul beberapa detik setelah halaman tampil, lalu berulang jarang sampai fitur pernah dibuka.
  useEffect(() => {
    let seen = false;
    try { seen = window.localStorage.getItem(HINT_KEY) === "1"; } catch { /* mode privat */ }
    if (seen) return;
    const show = () => { setHint(true); window.setTimeout(() => setHint(false), 4200); };
    const first = window.setTimeout(show, 1800);
    const every = window.setInterval(show, 20000);
    return () => { window.clearTimeout(first); window.clearInterval(every); };
  }, []);

  const open = () => {
    const rect = ref.current?.getBoundingClientRect();
    setOrigin(rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight - 60 });
    setHint(false);
    try { window.localStorage.setItem(HINT_KEY, "1"); } catch { /* mode privat */ }
    navigator.vibrate?.(10);
  };

  return (
    <>
      <div className="relative -mt-4 justify-self-center">
        <AnimatePresence>
          {hint ? (
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.85 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.9 }}
              transition={{ type: "spring", stiffness: 380, damping: 22 }}
              className="pointer-events-none absolute bottom-[calc(100%+10px)] left-1/2 w-max -translate-x-1/2 rounded-2xl bg-foreground px-3 py-2 text-[12px] font-bold text-background shadow-lg"
              role="status"
            >
              Pesan cukup ngomong 🎙️
              <span className="absolute left-1/2 top-full -translate-x-1/2 border-x-[6px] border-t-[6px] border-x-transparent border-t-foreground" aria-hidden="true" />
            </motion.div>
          ) : null}
        </AnimatePresence>
        {/* Cincin "bernapas" sebagai ajakan menekan. */}
        {!reduce ? (
          <>
            <motion.span aria-hidden="true" className="absolute inset-0 rounded-full bg-primary/35" animate={{ scale: [1, 1.45], opacity: [0.55, 0] }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }} />
            <motion.span aria-hidden="true" className="absolute inset-0 rounded-full bg-primary/25" animate={{ scale: [1, 1.7], opacity: [0.4, 0] }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut", delay: 0.6 }} />
          </>
        ) : null}
        <motion.button
          ref={ref}
          type="button"
          onClick={open}
          aria-label="Pesan pakai suara"
          whileTap={reduce ? undefined : { scale: 0.88 }}
          animate={reduce ? undefined : { y: [0, -3, 0] }}
          transition={reduce ? undefined : { duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
          className="relative flex h-[56px] w-[56px] items-center justify-center rounded-full border-2 border-white bg-gradient-to-br from-primary to-[#0a4d92] text-white shadow-[0_10px_24px_rgba(11,99,184,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <motion.span animate={reduce ? undefined : { rotate: [0, -10, 10, -6, 0] }} transition={reduce ? undefined : { duration: 1.2, repeat: Infinity, repeatDelay: 3.2 }}>
            <Mic className="h-6 w-6" strokeWidth={2.4} />
          </motion.span>
          <span className="sr-only">Pesan Suara</span>
        </motion.button>
      </div>
      {origin ? <VoiceOrderOverlay origin={origin} onClose={() => setOrigin(null)} /> : null}
    </>
  );
}

// ───────────────────────── layar penuh ─────────────────────────
type Line = VoiceParsedItem & { key: string };

function VoiceOrderOverlay({ origin, onClose }: { origin: { x: number; y: number }; onClose: () => void }) {
  const reduce = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const [ready, setReady] = useState(false);
  const at = `${origin.x}px ${origin.y}px`;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  const close = () => setClosing(true);
  // Gelembung: muncul dari tombol, memantul (membesar-mengecil), lalu membesar selayar.
  const openClip = reduce
    ? { clipPath: `circle(150vmax at ${at})` }
    : { clipPath: [`circle(0px at ${at})`, `circle(52px at ${at})`, `circle(34px at ${at})`, `circle(44px at ${at})`, `circle(150vmax at ${at})`] };

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[80] bg-background"
      initial={{ clipPath: `circle(0px at ${at})` }}
      animate={closing ? { clipPath: `circle(0px at ${at})` } : openClip}
      transition={closing ? { duration: 0.38, ease: [0.4, 0, 0.6, 1] } : reduce ? { duration: 0.2 } : { duration: 1.05, times: [0, 0.22, 0.38, 0.5, 1], ease: ["easeOut", "easeInOut", "easeInOut", [0.65, 0, 0.35, 1]] }}
      onAnimationComplete={() => { if (closing) onClose(); else setReady(true); }}
      role="dialog"
      aria-modal="true"
      aria-label="Pesan pakai suara"
    >
      <motion.div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-primary/15 via-background to-background" aria-hidden="true" />
      {ready || reduce ? <VoiceOrderContent onClose={close} /> : null}
    </motion.div>,
    document.body,
  );
}

function VoiceOrderContent({ onClose }: { onClose: () => void }) {
  const products = useHybridAllProducts();
  const categories = useHybridCategories();
  const discounts = useHybridActiveDiscounts();
  const { setCart, notes, setNotes, tableNumber, setTableNumber, customerName, setCustomerName, partySize, setPartySize } = useOrderContext();
  const { isAuthenticated } = useCustomerAuth();
  const [table] = useState(() => tableNumber || "");
  const [askOpen, setAskOpen] = useState(false);
  const [askFields, setAskFields] = useState<AskField[]>([]);
  const [askValues, setAskValues] = useState<AskValues>({ name: "", table: "", pax: "", phone: "" });
  const [menuOpen, setMenuOpen] = useState(false);
  const visible = useVisibleViewport();
  const [menuQuery, setMenuQuery] = useState("");
  const navigate = useNavigate();
  const [lines, setLines] = useState<Line[]>([]);
  const [unmatched, setUnmatched] = useState<string[]>([]);
  // "Maksudmu yang ini?": kandidat menu untuk ucapan yang belum pasti atau belum dikenal.
  const [suggestions, setSuggestions] = useState<Array<VoiceSuggestion & { id: string }>>([]);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [lastHeard, setLastHeard] = useState("");
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const interimRef = useRef("");
  // Safari/iOS sering mengirim ulang transkrip kumulatif ("a", "a b", "a b c"): hanya bagian baru yang diproses.
  const committedRef = useRef("");
  const takeDelta = (raw: string) => {
    const n = normalizeText(raw);
    const c = committedRef.current;
    if (!n) return "";
    if (c && (n === c || c.endsWith(n) || c.includes(n))) return "";
    if (c && n.startsWith(c)) { committedRef.current = n; return n.slice(c.length).trim(); }
    committedRef.current = c ? `${c} ${n}` : n;
    return n;
  };
  const wantRef = useRef(false);
  const supported = Boolean(getRecognition());

  const catalog = useMemo(() => {
    if (!products || !categories) return null;
    const hidden = getCustomerHiddenCategoryIds(categories as any);
    return products.filter((p: any) => p.isAvailable !== false && !hidden.has(String(p.categoryId)));
  }, [products, categories]);
  const voiceProducts = useMemo<VoiceProduct[]>(() => (catalog ?? []).map((p: any) => ({ id: String(p._id), name: p.name, price: Number(p.price) || 0, variations: Array.isArray(p.variations) ? p.variations : null })), [catalog]);
  const byId = useMemo(() => new Map((catalog ?? []).map((p: any) => [String(p._id), p])), [catalog]);
  const examples = useMemo(() => (catalog ?? []).slice(0, 12).sort(() => 0.5 - Math.random()).slice(0, 3).map((p: any) => `${["satu", "dua"][Math.floor(Math.random() * 2)]} ${p.name.toLowerCase()}`), [catalog]);

  const [reply, setReply] = useState("");
  const [thinking, setThinking] = useState(false);
  const aiSeq = useRef(0);

  const pushLines = useCallback((incoming: VoiceParsedItem[]) => {
    navigator.vibrate?.(8);
    setLines((prev) => mergeItems([...prev, ...incoming]).map((l, i) => ({ ...l, key: (l as Line).key ?? `${l.productId}-${Date.now()}-${i}` })));
  }, []);

  const applyLocal = useCallback((result: VoiceParseResult) => {
    if (result.items.length) pushLines(result.items);
    const fresh: Array<VoiceSuggestion & { id: string }> = result.suggestions.map((sg, i) => ({ ...sg, id: `${Date.now()}-${i}` }));
    // Tidak ada nama menu yang mirip: tawarkan menu dari kata kunci obrolan, atau menu favorit sebagai jalan keluar.
    for (const heard of result.unmatched) {
      const chat = suggestFromChat(heard, voiceProducts);
      const candidates = chat.length ? chat : voiceProducts.slice(0, 3).map((p) => ({ productId: p.id, score: 0 }));
      fresh.push({ id: `${Date.now()}-u-${heard}`, heard, quantity: 1, note: "", candidates });
    }
    setSuggestions((prev) => [...fresh.slice().reverse(), ...prev].slice(0, 3));
    setUnmatched(result.unmatched);
    return fresh.map((f) => f.id);
  }, [voiceProducts, pushLines]);

  const applyAi = useCallback((ai: VoiceAiResult, heard: string) => {
    const valid = new Set(voiceProducts.map((p) => p.id));
    const items: VoiceParsedItem[] = ai.items.filter((i) => valid.has(i.productId)).map((i) => ({ productId: i.productId, quantity: i.qty, options: i.options, note: i.note, heard, score: 1 }));
    if (items.length) pushLines(items);
    // Kandidat AI dikelompokkan per frasa ("nasi ayam") menjadi satu kartu "Maksudmu yang ini?".
    const groups = new Map<string, VoiceSuggestion & { id: string }>();
    for (const sg of ai.suggestions.filter((x) => valid.has(x.productId))) {
      const k = sg.for || sg.ask || heard;
      const g = groups.get(k) ?? { id: `${Date.now()}-ai-${groups.size}`, heard: k, quantity: sg.qty, note: "", candidates: [] };
      if (g.candidates.length < 4) g.candidates.push({ productId: sg.productId, score: 1 });
      groups.set(k, g);
    }
    setSuggestions((prev) => [...[...groups.values()].reverse(), ...prev].slice(0, 3));
    setUnmatched([]);
    setReply(ai.reply || "");
  }, [voiceProducts, pushLines]);

  // Lokal tampil INSTAN. Bila ada frasa tidak pasti, AI menyusul di belakang layar dan menggantikan tebakan lokal.
  const ingest = useCallback((text: string) => {
    if (!text.trim() || voiceProducts.length === 0) return;
    const result = parseVoiceOrder(text, voiceProducts);
    setLastHeard(text.trim());
    setReply("");
    const localIds = applyLocal(result);
    if (result.suggestions.length === 0 && result.unmatched.length === 0) return;
    const seq = ++aiSeq.current;
    setThinking(true);
    void invokeEdgeFunction<VoiceAiResult & { success?: boolean }>("voice-order-ai", { text: text.trim().slice(0, 300), menu: toAiMenu(voiceProducts) })
      .then((ai) => {
        if (seq !== aiSeq.current) return;
        if (!ai || (ai as any).success === false || !Array.isArray(ai.items)) return;
        setSuggestions((prev) => prev.filter((x) => !localIds.includes(x.id)));
        applyAi(ai, text.trim());
      })
      .catch(() => {})
      .finally(() => { if (seq === aiSeq.current) setThinking(false); });
  }, [voiceProducts, applyLocal, applyAi]);

  // Pesanan sementara dari ucapan yang belum final: tampil begitu kamu berhenti sejenak (~0,6 dtk), diganti hasil final.
  // Auto-stop: setelah kamu selesai bicara (diam ~1,4 dtk) mic berhenti sendiri; bila tak ada suara sama sekali, berhenti setelah 8 dtk.
  const silenceTimer = useRef<number | undefined>(undefined);
  const heardRef = useRef(false);
  const stopRef = useRef<() => void>(() => {});
  const armSilence = useCallback(() => {
    window.clearTimeout(silenceTimer.current);
    silenceTimer.current = window.setTimeout(() => stopRef.current(), heardRef.current ? 1400 : 8000);
  }, []);
  const specRef = useRef<VoiceParsedItem[] | null>(null);
  const specTimer = useRef<number | undefined>(undefined);
  const undoSpec = useCallback(() => {
    window.clearTimeout(specTimer.current);
    const spec = specRef.current;
    specRef.current = null;
    if (spec?.length) setLines((prev) => prev.map((l) => {
      const hit = spec.find((i) => i.productId === l.productId);
      return hit ? { ...l, quantity: l.quantity - hit.quantity } : l;
    }).filter((l) => l.quantity > 0));
    return spec;
  }, []);
  const specCommit = useCallback((text: string) => {
    if (!text.trim() || voiceProducts.length === 0) return;
    const r = parseVoiceOrder(text, voiceProducts);
    if (!r.items.length || r.suggestions.length || r.unmatched.length) return;
    undoSpec();
    specRef.current = r.items;
    pushLines(r.items);
  }, [voiceProducts, undoSpec, pushLines]);

  const ingestBest = useCallback((alternatives: string[]) => {
    const options = alternatives.map((t) => t.trim()).filter(Boolean);
    if (!options.length) return;
    const ranked = options.map((t) => {
      const r = parseVoiceOrder(t, voiceProducts);
      return { t, n: r.items.length, s: r.items.reduce((sum, i) => sum + i.score, 0) + r.suggestions.length * 0.3 - r.unmatched.length * 0.5 };
    }).sort((a, b) => b.n - a.n || b.s - a.s);
    const spec = undoSpec();
    const fresh = takeDelta(ranked[0].t);
    if (fresh) ingest(fresh);
    else if (spec?.length) pushLines(spec);
  }, [ingest, voiceProducts, undoSpec, pushLines]);

  const acceptSuggestion = (sg: VoiceSuggestion & { id: string }, productId: string) => {
    navigator.vibrate?.(8);
    setLines((prev) => mergeItems([...prev, { productId, quantity: sg.quantity, options: {}, note: sg.note, heard: sg.heard, score: 1 }]).map((l, i) => ({ ...l, key: (l as Line).key ?? `${l.productId}-${Date.now()}-${i}` })));
    setSuggestions((prev) => prev.filter((x) => x.id !== sg.id));
  };

  const stop = useCallback(() => {
    // Ucapan terakhir yang belum final (sering terjadi bila suara pelan) tetap diproses saat stop ditekan.
    if (interimRef.current.trim()) { const t = interimRef.current; interimRef.current = ""; ingestBest([t]); } else { window.clearTimeout(specTimer.current); specRef.current = null; }
    window.clearTimeout(silenceTimer.current);
    wantRef.current = false;
    recRef.current?.stop();
    setListening(false);
    setInterim("");
  }, [ingestBest]);
  stopRef.current = stop;

  const start = useCallback(() => {
    const Rec = getRecognition();
    if (!Rec) { setTyping(true); toast.info("Browser ini belum mendukung input suara. Ketik pesananmu."); return; }
    const rec = new Rec();
    committedRef.current = "";
    heardRef.current = false;
    rec.lang = "id-ID";
    rec.continuous = true;
    rec.interimResults = true;
    // Suara pelan/tidak jelas: minta beberapa kemungkinan transkrip lalu pilih yang paling cocok dengan menu.
    (rec as any).maxAlternatives = 5;
    rec.onresult = (event: any) => {
      heardRef.current = true;
      armSilence();
      let live = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const r = event.results[i];
        if (r.isFinal) ingestBest(Array.from({ length: r.length }, (_, k) => String(r[k]?.transcript ?? "")));
        else live += r[0].transcript;
      }
      interimRef.current = live;
      setInterim(live);
      window.clearTimeout(specTimer.current);
      if (live.trim()) specTimer.current = window.setTimeout(() => specCommit(interimRef.current), 600);
    };
    rec.onerror = (event: any) => {
      if (event?.error === "not-allowed" || event?.error === "service-not-allowed") {
        wantRef.current = false;
        setListening(false);
        setTyping(true);
        toast.error("Izin mikrofon ditolak. Izinkan di pengaturan browser, atau ketik pesananmu.");
      }
    };
    // Beberapa browser berhenti sendiri setelah jeda: mulai lagi selama pengguna belum menekan stop.
    rec.onend = () => {
      // Sesi berhenti sebelum hasil final (umum pada suara pelan): proses yang sudah terdengar.
      if (interimRef.current.trim()) { const t = interimRef.current; interimRef.current = ""; setInterim(""); ingestBest([t]); }
      if (wantRef.current) { try { rec.start(); } catch { setListening(false); } } else setListening(false);
    };
    recRef.current = rec;
    wantRef.current = true;
    try { rec.start(); setListening(true); armSilence(); navigator.vibrate?.(12); } catch { setListening(false); }
  }, [ingestBest, specCommit, armSilence]);

  useEffect(() => () => { window.clearTimeout(silenceTimer.current); window.clearTimeout(specTimer.current); wantRef.current = false; recRef.current?.abort(); }, []);

  const changeQty = (key: string, delta: number) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, quantity: Math.max(0, Math.min(20, l.quantity + delta)) } : l)).filter((l) => l.quantity > 0));
  const setOption = (key: string, group: string, option: string) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, options: { ...l.options, [group]: option } } : l)));

  const priceOf = (line: Line) => {
    const p: any = byId.get(line.productId);
    if (!p) return 0;
    const groups: any[] = Array.isArray(p.variations) ? p.variations : [];
    const extra = Object.entries(line.options).reduce((sum, [g, o]) => sum + Number(groups.find((x) => (x.type ?? x.name) === g)?.options?.find((y: any) => y.name.trim() === o)?.price ?? 0), 0);
    const base = groups.length ? Number(p.price) : calculateEffectivePrice({ _id: p._id, price: p.price, categoryId: p.categoryId }, discounts ?? [], { channel: "djiwa_app" }).finalPrice;
    return base + extra;
  };
  const missingOption = (line: Line) => {
    const p: any = byId.get(line.productId);
    const groups: any[] = Array.isArray(p?.variations) ? p.variations : [];
    return groups.find((g) => !line.options[g.type ?? g.name]);
  };
  const total = lines.reduce((s, l) => s + priceOf(l) * l.quantity, 0);
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const blocked = lines.some((l) => missingOption(l));

  // Pesan cepat: keranjang diganti hasil suara, lalu langsung ke halaman pembayaran (tanpa pilih menu/langkah lain).
  // Data yang sudah ada di sistem (nama member, meja, jumlah orang, WhatsApp) dilewati; hanya yang kosong yang ditanyakan.
  const readGuest = (): Record<string, unknown> => {
    try { return JSON.parse(window.localStorage.getItem(GUEST_DATA_KEY) || "{}") as Record<string, unknown>; } catch { return {}; }
  };
  const writeGuest = (patch: Record<string, string>) => {
    try { window.localStorage.setItem(GUEST_DATA_KEY, JSON.stringify({ ...readGuest(), ...patch })); } catch { /* prefill tetap jalan di halaman pembayaran */ }
  };

  const goToPayment = (final: AskValues) => {
    const itemNotes: string[] = [];
    const items: CartItem[] = [];
    for (const line of lines) {
      const p: any = byId.get(line.productId);
      if (!p) continue;
      const optionNames = Object.values(line.options);
      const unit = priceOf(line);
      items.push({
        productId: p._id, name: p.name, price: unit, originalPrice: unit, quantity: line.quantity,
        variant: optionNames.length ? optionNames.join(", ") : undefined, image: p.image, categoryId: p.categoryId, menuNumber: p.menuNumber,
      });
      if (line.note) itemNotes.push(`${p.name}: ${line.note}`);
    }
    const name = final.name.trim();
    setCart(items);
    if (itemNotes.length) setNotes([notes, ...itemNotes].filter(Boolean).join("; "));
    setTableNumber(final.table.trim());
    setPartySize(Math.max(1, Number(final.pax) || 1));
    if (name) setCustomerName(name);
    if (!isAuthenticated) writeGuest({ ...(name ? { name } : {}), ...(final.phone.trim() ? { phone: final.phone.trim() } : {}) });
    const username = decodeURIComponent(window.location.pathname.split("/")[1] ?? "");
    onClose();
    if (username) navigate({ to: "/$username/order", params: { username }, search: { step: "payment", table: final.table.trim() } as never });
  };

  const checkout = () => {
    if (!lines.length) return;
    if (blocked) { toast.info("Pilih varian yang belum dipilih dulu ya."); return; }
    stop();
    const guest = isAuthenticated ? {} : readGuest();
    const known: AskValues = {
      name: customerName.trim(),
      table: table.trim() || tableNumber.trim(),
      pax: partySize > 1 ? String(partySize) : "",
      phone: isAuthenticated ? "" : String(guest.phone ?? "").trim(),
    };
    const missing: AskField[] = [];
    if (!known.name) missing.push("name");
    if (!known.table) missing.push("table");
    if (!known.pax) missing.push("pax");
    if (!isAuthenticated && !known.phone) missing.push("phone");
    if (missing.length) {
      setAskValues(known);
      setAskFields(missing);
      setAskOpen(true);
      return;
    }
    goToPayment(known);
  };

  const askInvalid = askFields.some((f) => (f === "phone" ? false : !askValues[f].trim()));

  const addFromMenu = (productId: string) => {
    navigator.vibrate?.(8);
    setLines((prev) => mergeItems([...prev, { productId, quantity: 1, options: {}, note: "", heard: "", score: 1 }]).map((l, i) => ({ ...l, key: (l as Line).key ?? `${l.productId}-${Date.now()}-${i}` })));
    toast.success("Ditambahkan", { duration: 900 });
  };
  const menuResults = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    return (catalog ?? []).filter((p: any) => !q || p.name.toLowerCase().includes(q)).slice(0, 40);
  }, [catalog, menuQuery]);

  const restart = () => { committedRef.current = ""; aiSeq.current += 1; setThinking(false); setReply(""); stop(); setLines([]); setUnmatched([]); setSuggestions([]); setLastHeard(""); };

  return (
    <motion.div className="relative flex h-full flex-col pt-[max(1rem,env(safe-area-inset-top))]" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: "easeOut" }}>
      <header className="flex items-center gap-2.5 px-3 pb-1">
        <img src="/logo-djiwa.svg" alt="Djiwa Tentram" className="h-10 w-10 shrink-0 rounded-full bg-white p-0.5 shadow-sm" width={40} height={40} />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate font-display text-[15px] font-black text-primary">Djiwa Tentram</p>
          <p className="truncate text-[11px] text-muted-foreground">Pesan cepat pakai suara</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {lines.length ? <button type="button" onClick={restart} aria-label="Mulai ulang" className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><RotateCcw className="h-4 w-4" /></button> : null}
          <button type="button" onClick={() => setMenuOpen(true)} aria-label="Buka menu" className="flex h-10 items-center gap-1.5 rounded-full bg-muted px-3 text-sm font-bold"><UtensilsCrossed className="h-4 w-4" /><span className="max-[340px]:hidden">Menu</span></button>
          <button type="button" onClick={() => { stop(); onClose(); }} aria-label="Tutup" className="flex h-10 w-10 items-center justify-center rounded-full bg-muted"><X className="h-5 w-5" /></button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col justify-end overflow-y-auto px-4 pb-4">
        {catalog === null ? <p className="py-10 text-center text-sm text-muted-foreground">Memuat menu…</p> : null}
        {catalog && lines.length === 0 && suggestions.length === 0 ? (
          <div className="py-6">
            <p className="font-display text-2xl font-black">Mau pesan apa?</p>
            <p className="mt-1 text-sm text-muted-foreground">Tap mic, lalu sebut pesananmu kayak ngomong ke pelayan.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {examples.map((e) => <button key={e} type="button" onClick={() => ingest(e)} className="rounded-full border border-border bg-card px-3 py-2 text-sm font-semibold">“{e}”</button>)}
            </div>
          </div>
        ) : null}

        <AnimatePresence initial={false}>
          {lines.map((line) => {
            const p: any = byId.get(line.productId);
            const groups: any[] = Array.isArray(p?.variations) ? p.variations : [];
            return (
              <motion.div key={line.key} layout initial={{ opacity: 0, y: 18, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: -40 }} transition={{ type: "spring", stiffness: 420, damping: 30 }} className="mb-2 rounded-2xl bg-card p-3 shadow-[0_1px_2px_rgba(20,32,63,0.06),0_6px_18px_rgba(20,32,63,0.05)]">
                <div className="flex items-center gap-3">
                  {p?.image ? <img src={p.image} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" /> : <div className="h-12 w-12 shrink-0 rounded-xl bg-muted" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-bold leading-tight">{p?.name ?? "Menu"}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground"><span className="font-semibold text-foreground tabular-nums">{rupiah(priceOf(line))}</span>{line.note ? ` · ${line.note}` : ""}</p>
                  </div>
                  <div className="flex h-9 shrink-0 items-center rounded-full bg-muted/80">
                    <button type="button" aria-label="Kurangi" onClick={() => changeQty(line.key, -1)} className="flex h-9 w-9 items-center justify-center rounded-full"><Minus className="h-4 w-4" /></button>
                    <span className="w-5 text-center text-sm font-bold tabular-nums">{line.quantity}</span>
                    <button type="button" aria-label="Tambah" onClick={() => changeQty(line.key, 1)} className="flex h-9 w-9 items-center justify-center rounded-full"><Plus className="h-4 w-4" /></button>
                  </div>
                </div>
                {groups.length ? (
                  <div className="mt-2.5 space-y-1.5 border-t border-border/60 pt-2.5">
                    {groups.map((g) => {
                      const gname = g.type ?? g.name;
                      const missing = !line.options[gname];
                      const opts: any[] = g.options ?? [];
                      return (
                        <div key={gname} className="grid grid-cols-[84px_1fr] items-center gap-2">
                          <span className={cn("truncate text-[11px] font-semibold", missing ? "text-amber-700" : "text-muted-foreground")}>{String(gname).replace(/\//g, " / ")}</span>
                          <div className="grid gap-1 rounded-full bg-muted/70 p-0.5" style={{ gridTemplateColumns: `repeat(${Math.max(opts.length, 1)}, minmax(0, 1fr))` }}>
                            {opts.map((o: any) => {
                              const on = line.options[gname] === o.name.trim();
                              return <button key={o.name} type="button" aria-pressed={on} onClick={() => setOption(line.key, gname, o.name.trim())} className={cn("h-8 truncate rounded-full px-2 text-xs font-bold transition", on ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground/70")}>{o.name.trim()}{Number(o.price) > 0 ? ` +${Math.round(Number(o.price) / 1000)}rb` : ""}</button>;
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </motion.div>
            );
          })}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {suggestions.map((sg) => {
            const exact = !unmatched.includes(sg.heard);
            return (
              <motion.div key={sg.id} layout initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ type: "spring", stiffness: 380, damping: 28 }} className="mb-2 rounded-2xl border border-primary/20 bg-primary/5 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-bold">{exact ? "Maksudmu yang ini?" : "Belum ada di menu. Mungkin suka ini?"} <span className="font-normal text-muted-foreground">“{sg.heard}”</span></p>
                  <button type="button" aria-label="Abaikan saran" onClick={() => setSuggestions((prev) => prev.filter((x) => x.id !== sg.id))} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground"><X className="h-4 w-4" /></button>
                </div>
                <div className="mt-2 space-y-2">
                  {sg.candidates.map((c) => {
                    const p: any = byId.get(c.productId);
                    if (!p) return null;
                    return (
                      <motion.button key={c.productId} type="button" whileTap={{ scale: 0.97 }} onClick={() => acceptSuggestion(sg, c.productId)} className="flex w-full items-center gap-3 rounded-2xl bg-card p-2 text-left shadow-sm">
                        {p.image ? <img src={p.image} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <div className="h-12 w-12 rounded-xl bg-muted" />}
                        <span className="min-w-0 flex-1"><b className="block truncate">{p.name}</b><span className="text-xs text-muted-foreground">{rupiah(Number(p.price) || 0)}{sg.quantity > 1 ? ` · ${sg.quantity} porsi` : ""}</span></span>
                        <span className="flex h-9 items-center gap-1 rounded-full bg-primary px-3 text-xs font-bold text-primary-foreground"><Plus className="h-3.5 w-3.5" />Tambah</span>
                      </motion.button>
                    );
                  })}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
        {thinking ? <p className="mb-2 flex items-center gap-2 rounded-2xl bg-primary/5 px-3 py-2 text-sm text-primary"><span className="h-2 w-2 animate-pulse rounded-full bg-primary" />Memahami pesananmu…</p> : null}
        {reply ? <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mb-2 rounded-2xl bg-card px-3 py-2.5 text-sm shadow-sm">{reply}</motion.p> : null}
        {(listening || lastHeard) ? (
          <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground" aria-live="polite">
            <Waveform active={listening} />
            <span className="line-clamp-2">{interim || lastHeard || "Mendengarkan…"}</span>
          </p>
        ) : null}
        {typing ? (
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); ingest(typed); setTyped(""); }}>
            <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="mis. dua latte, satu banana bread" className="min-h-12 flex-1 rounded-2xl border border-border bg-card px-4 text-base" />
            <button type="submit" className="min-h-12 rounded-2xl bg-primary px-4 text-sm font-bold text-primary-foreground">Tambah</button>
          </form>
        ) : null}
        {!supported && !typing ? <p className="mt-2 text-xs text-muted-foreground">Input suara tidak didukung browser ini. Pakai tombol keyboard.</p> : null}
      </div>

      <footer className="border-t border-border/60 bg-background/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2.5">
        {count ? (
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{count} item{blocked ? <span className="ml-1.5 font-semibold text-amber-700">· pilih varian dulu</span> : null}</span>
            <span className="font-display text-lg font-black tabular-nums">{rupiah(total)}</span>
          </div>
        ) : null}
        <div className="grid grid-cols-3 items-center">
          <div className="flex justify-start">
            <button type="button" onClick={() => setTyping((v) => !v)} aria-label="Ketik pesanan" className={cn("flex h-12 w-12 items-center justify-center rounded-full", typing ? "bg-primary/15 text-primary" : "bg-muted")}><Keyboard className="h-5 w-5" /></button>
          </div>
          <div className="relative flex justify-center">
            {listening ? <motion.span aria-hidden="true" className="absolute left-1/2 top-0 h-16 w-16 -translate-x-1/2 rounded-full bg-red-500/30" animate={{ scale: [1, 1.5], opacity: [0.6, 0] }} transition={{ duration: 1.1, repeat: Infinity }} /> : null}
            <motion.button type="button" whileTap={{ scale: 0.9 }} onClick={() => (listening ? stop() : start())} aria-label={listening ? "Berhenti mendengarkan" : "Mulai bicara"} className={cn("relative flex h-16 w-16 items-center justify-center rounded-full text-white shadow-lg", listening ? "bg-red-500" : "bg-primary")}>
              {listening ? <Square className="h-6 w-6 fill-white" /> : <Mic className="h-7 w-7" />}
            </motion.button>
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={checkout} disabled={!count || blocked} className="h-12 min-w-[96px] rounded-full bg-foreground px-5 text-sm font-bold text-background disabled:bg-muted disabled:text-muted-foreground">Bayar</button>
          </div>
        </div>
        <p className="mt-1.5 text-center text-[11px] text-muted-foreground">{listening ? "Mendengarkan… dekatkan HP bila suaramu pelan" : "Tap mic lalu sebut pesananmu"}</p>
      </footer>
      <AnimatePresence>
        {menuOpen ? (
          <motion.div key="menu" className="absolute inset-0 z-10 flex flex-col bg-background" initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", stiffness: 360, damping: 34 }}>
            <div className="flex items-center gap-2 px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
              <div className="flex h-11 flex-1 items-center gap-2 rounded-full bg-muted px-4"><Search className="h-4 w-4 text-muted-foreground" /><input autoFocus value={menuQuery} onChange={(e) => setMenuQuery(e.target.value)} placeholder="Cari menu" className="min-w-0 flex-1 bg-transparent text-base outline-none" /></div>
              <button type="button" onClick={() => setMenuOpen(false)} className="h-11 rounded-full bg-foreground px-4 text-sm font-bold text-background">Selesai{count ? ` (${count})` : ""}</button>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-2 overflow-y-auto px-4 pb-6">
              {menuResults.map((p: any) => {
                const inCart = lines.filter((l) => l.productId === String(p._id)).reduce((s2, l) => s2 + l.quantity, 0);
                return (
                  <motion.button key={String(p._id)} type="button" whileTap={{ scale: 0.96 }} onClick={() => addFromMenu(String(p._id))} className="relative overflow-hidden rounded-2xl bg-card text-left shadow-sm">
                    {p.image ? <img src={p.image} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" /> : <div className="aspect-[4/3] w-full bg-muted" />}
                    <div className="p-2"><p className="line-clamp-1 text-sm font-bold">{p.name}</p><p className="text-xs text-muted-foreground">{rupiah(Number(p.price) || 0)}</p></div>
                    <span className={cn("absolute right-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-black", inCart ? "bg-primary text-primary-foreground" : "bg-white/90 text-foreground")}>{inCart || <Plus className="h-4 w-4" />}</span>
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      {askOpen ? createPortal(
        <div className="fixed inset-x-0 z-[90] flex items-end bg-black/40" style={visible ? { top: visible.top, height: visible.height } : { top: 0, bottom: 0 }} onClick={() => setAskOpen(false)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); if (askInvalid) return; const merged = { ...askValues }; askFields.forEach((f) => { merged[f] = merged[f].trim(); }); setAskOpen(false); window.setTimeout(() => goToPayment(merged), 0); }}
            className="max-h-full w-full overflow-y-auto rounded-t-3xl bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted" aria-hidden="true" />
            <p className="font-display text-lg font-black">Lengkapi pesanan</p>
            <p className="text-sm text-muted-foreground">Hanya yang kosong. Nama, meja, atau jumlah yang sudah ada dilewati.</p>
            <div className="mt-3 space-y-2.5">
              {askFields.includes("name") ? (
                <label className="block"><span className="text-xs font-bold text-muted-foreground">Nama</span>
                  <input autoFocus={askFields[0] === "name"} autoComplete="name" enterKeyHint="next" value={askValues.name} onChange={(e) => setAskValues((v) => ({ ...v, name: e.target.value.slice(0, 60) }))} placeholder="Nama kamu" className="mt-1 h-12 w-full rounded-2xl border border-border bg-card px-4 text-base font-semibold" /></label>
              ) : null}
              {askFields.includes("table") ? (
                <label className="block"><span className="text-xs font-bold text-muted-foreground">Nomor meja</span>
                  <input autoFocus={askFields[0] === "table"} inputMode="numeric" enterKeyHint="next" value={askValues.table} onChange={(e) => setAskValues((v) => ({ ...v, table: e.target.value.replace(/[^0-9a-zA-Z-]/g, "").slice(0, 6) }))} placeholder="mis. 12" className="mt-1 h-12 w-full rounded-2xl border border-border bg-card px-4 text-base font-semibold" /></label>
              ) : null}
              {askFields.includes("pax") ? (
                <label className="block"><span className="text-xs font-bold text-muted-foreground">Jumlah orang</span>
                  <input autoFocus={askFields[0] === "pax"} inputMode="numeric" enterKeyHint="next" value={askValues.pax} onChange={(e) => setAskValues((v) => ({ ...v, pax: e.target.value.replace(/\D/g, "").slice(0, 2) }))} placeholder="mis. 2" className="mt-1 h-12 w-full rounded-2xl border border-border bg-card px-4 text-base font-semibold" /></label>
              ) : null}
              {askFields.includes("phone") ? (
                <label className="block"><span className="text-xs font-bold text-muted-foreground">Nomor WhatsApp <span className="font-medium text-muted-foreground/70">(opsional, buat bayar QRIS)</span></span>
                  <input autoFocus={askFields[0] === "phone"} inputMode="tel" autoComplete="tel" enterKeyHint="go" value={askValues.phone} onChange={(e) => setAskValues((v) => ({ ...v, phone: e.target.value.replace(/[^0-9+]/g, "").slice(0, 16) }))} placeholder="08xxxxxxxxxx" className="mt-1 h-12 w-full rounded-2xl border border-border bg-card px-4 text-base font-semibold" /></label>
              ) : null}
            </div>
            <button type="submit" disabled={askInvalid} className="mt-4 h-12 w-full rounded-2xl bg-foreground text-base font-bold text-background disabled:opacity-40">Bayar · {rupiah(total)}</button>
          </form>
        </div>,
        document.body,
      ) : null}
    </motion.div>
  );
}

function Waveform({ active }: { active: boolean }) {
  return (
    <span className="mt-0.5 flex h-4 shrink-0 items-end gap-[2px]" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <motion.span key={i} className="w-[3px] rounded-full bg-primary" animate={active ? { height: ["30%", "100%", "45%", "80%", "30%"] } : { height: "30%" }} transition={active ? { duration: 0.9, repeat: Infinity, delay: i * 0.12 } : undefined} />
      ))}
    </span>
  );
}
