import { postpaidPaymentStatus } from "./postpaid-status";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { auth, pool } from "./auth.js";
import { staffAuth } from "./staff-auth.js";
import { registerStaffGoogleRoutes } from "./staff-google.js";
import { registerKolPortalRoutes } from "./kol-portal.js";
import { investorAuth, registerInvestorPortalRoutes } from "./investor-portal.js";
import { managerOrigins, registerManagerPortalRoutes } from "./manager-portal.js";
import { registerManagerModules } from "./manager-modules.js";
import { registerManagerKol } from "./manager-kol.js";
import { startBrandTopupReconciliation } from "./kol-brand-funding.js";
import { registerKolBrandRoutes } from "./kol-brand.js";
import { registerKolAccountRoutes } from "./kol-account.js";
import { registerKolRewardRoutes } from "./kol-rewards.js";
import { registerWalletWithdrawalRoutes } from "./wallet-withdrawals.js";
import { registerKolAnnouncementRoutes } from "./kol-announcements.js";
import { startManagerAi } from "./manager-ai.js";
import { buildCoffeePassportStickerPrompt, generateCoffeePassportPng, stickerModel, stickerPromptVersion } from "./coffee-passport-sticker.js";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { createTravelDomainPaymentEndpoint } from "./travel-domain-payment.js";
import { createTravelResellerPaymentEndpoint } from "./travel-reseller-payment.js";
import { createTravelWalletPaymentEndpoint } from "./travel-wallet-payment.js";
import { checkPin, pinResponse, registerPayAccount } from "./pay-account.js";

const app = new Hono();
const MAYAR_PROXY_URL = process.env.MAYAR_PROXY_URL || "";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "";
const MAYAR_DEFAULT_MOBILE = process.env.MAYAR_DEFAULT_MOBILE || "";
/** The payment provider rejects an invoice without a WhatsApp number, and Google sign-ups have no phone. Use the first number that looks like an Indonesian mobile. */
const mobileFor = (...candidates: unknown[]) => {
  for (const c of candidates) { const d = String(c ?? "").replace(/\D/g, ""); if (/^(0|62)8\d{8,12}$/.test(d)) return d; }
  return "";
};
const IAK_PPOB_URL = process.env.IAK_PPOB_URL || "";
const customerOrigins = (process.env.CUSTOMER_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const stickerRateLimit = new Map<string, number[]>();

function allowStickerRequest(key: string) {
  const now = Date.now();
  const recent = (stickerRateLimit.get(key) || []).filter((timestamp) => now - timestamp < 10 * 60 * 1000);
  if (recent.length >= 3) {
    stickerRateLimit.set(key, recent);
    return false;
  }
  recent.push(now);
  stickerRateLimit.set(key, recent);
  return true;
}

// CORS — allow customer app domain with credentials
app.use(
  "/api/auth/*",
  cors({
    origin: customerOrigins,
    allowHeaders: ["Content-Type", "Authorization", "X-Visitor-Id", "X-Request-Id"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    credentials: true,
  }),
);

// Customer data endpoints also use the Better Auth cross-subdomain session cookie.
app.use(
  "/api/customer/*",
  cors({
    origin: customerOrigins,
    allowHeaders: ["Accept", "Content-Type", "Authorization"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    credentials: true,
  }),
);

// CORS — passport data is requested from the 500 Kopi subdomain.
app.use(
  "/api/coffee-passport/*",
  cors({
    origin: ["https://kopitasik.djiwatentram.web.id", "http://localhost:3010"],
    allowHeaders: ["Accept", "Content-Type", "X-Request-Id"],
    allowMethods: ["GET", "POST", "OPTIONS"],
    credentials: true,
  }),
);

// Recruitment uses the same Google/customer OAuth client and callback.
app.get("/api/auth/recruitment-session", async (c) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  const email = session?.user?.email?.trim().toLowerCase();
  if (!session?.user?.id || !email || !RECRUITMENT_BRIDGE_SECRET) return c.json({ success: false, error: "HRD_REQUIRED" }, 403);
  let employee = await pool.query(`SELECT source_id, is_active FROM public.yumi_users WHERE lower(btrim(email)) = $1 LIMIT 1`, [email]);
  if (!employee.rows[0]) {
    const role = await pool.query(`SELECT source_id FROM public.yumi_roles WHERE lower(btrim(name)) = 'hrd' LIMIT 1`);
    const roleId = role.rows[0]?.source_id || "role_hrd";
    if (!role.rows[0]) await pool.query(`INSERT INTO public.yumi_roles (source_id, name, permissions, raw) VALUES ($1, 'HRD', '[]'::jsonb, jsonb_build_object('source', 'recruitment_google')) ON CONFLICT DO NOTHING`, [roleId]);
    const sourceId = `hrd_${crypto.randomUUID().replace(/-/g, "")}`;
    const username = `google_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    await pool.query(`INSERT INTO public.yumi_users (source_id, username, name, role_source_id, is_active, auth_user_id, email, slug, raw) VALUES ($1, $2, $3, $4, false, $5, $6, $2, jsonb_build_object('registrationStatus', 'pending', 'registrationSource', 'recruitment_google'))`, [sourceId, username, session.user.name || email, roleId, session.user.id, email]);
    employee = await pool.query(`SELECT source_id, is_active FROM public.yumi_users WHERE source_id = $1`, [sourceId]);
  }
  if (!employee.rows[0]?.is_active) return c.json({ success: false, error: "HRD_PENDING", pending: true }, 403);
  const payload = Buffer.from(JSON.stringify({ sub: session.user.id, role: "HRD", exp: Date.now() + 8 * 60 * 60 * 1000 })).toString("base64url");
  const signature = createHmac("sha256", RECRUITMENT_BRIDGE_SECRET).update(payload).digest("base64url");
  return c.json({ success: true, token: `${payload}.${signature}`, role: "HRD" });
});

// Better Auth handler (customer)
// Google → sesi Yumi (karyawan & internal). HARUS sebelum catch-all Better Auth /api/auth/*.
registerStaffGoogleRoutes(app, { pool, getSession: (headers) => auth.api.getSession({ headers }) as never, signInSocial: (o) => auth.api.signInSocial(o as never) as never, json: privateJson as never });

app.on(["POST", "GET"], "/api/auth/*", (c) => {
  return auth.handler(c.req.raw);
});

// Investor auth/data-room boundary. This origin list is intentionally narrower than customer CORS.
app.use(
  "/api/investor-auth/*",
  cors({
    origin: ["https://investor.djiwatentram.web.id", "http://localhost:5173", "http://localhost:5174", "http://localhost:3011"],
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    credentials: true,
  }),
);
app.use(
  "/api/investor/*",
  cors({
    origin: ["https://investor.djiwatentram.web.id", "http://localhost:5173", "http://localhost:5174", "http://localhost:3011"],
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    credentials: true,
  }),
);
registerInvestorPortalRoutes(app, investorAuth, pool);

// Manager & Supervisor portal (Better Auth Google session + Owner-approved membership).
for (const path of ["/api/manager/*", "/api/admin-manager/*"]) {
  app.use(
    path,
    cors({
      origin: managerOrigins,
      allowHeaders: ["Content-Type", "Authorization"],
      allowMethods: ["POST", "GET", "PUT", "PATCH", "OPTIONS"],
      credentials: true,
    }),
  );
}
registerManagerPortalRoutes(app, auth, pool);
registerManagerModules(app, auth, pool);
registerManagerKol(app, auth, pool);
registerKolRewardRoutes(app, auth, pool);
registerWalletWithdrawalRoutes(app, auth, pool);
registerKolAnnouncementRoutes(app, auth, pool);
startManagerAi(pool);

// CORS — authenticated KOL profile/claim requests from kolmarketing.
app.use(
  "/api/kol/*",
  cors({
    origin: ["https://kol.djiwatentram.web.id", "http://localhost:3010"],
    allowHeaders: ["Accept", "Content-Type", "Authorization"],
    allowMethods: ["POST", "GET", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
  }),
);

registerKolAccountRoutes(app, auth, pool);

app.post("/api/kol/claim", async (c) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  const email = session?.user?.email?.trim().toLowerCase();
  if (!session?.user?.id || !email) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE public."user" SET user_type = 'kol' WHERE id = $1 AND user_type = 'customer'`, [session.user.id]);
    const owned = await client.query(
      `SELECT c.source_id, c.name, c.username, c.status
         FROM pos.kol_creators c
        WHERE c.auth_user_id = $1
        LIMIT 1`,
      [session.user.id],
    );
    if (owned.rows.length === 1) {
      await client.query("COMMIT");
      return privateJson({ success: true, userType: "kol", userId: session.user.id, linked: true, ambiguous: false, profile: owned.rows[0] });
    }
    const matches = await client.query(
      `SELECT c.source_id, c.name, c.username, c.status
         FROM pos.kol_creators c
         JOIN pos.kol_private_contacts p ON p.kol_id = c.source_id
        WHERE lower(btrim(p.email)) = $1
        FOR UPDATE OF c`,
      [email],
    );
    if (matches.rows.length === 1) {
      const match = matches.rows[0];
      await client.query(
        `UPDATE pos.kol_creators SET auth_user_id = $1, updated_at = now()
          WHERE source_id = $2 AND (auth_user_id IS NULL OR auth_user_id = $1)`,
        [session.user.id, match.source_id],
      );
      await client.query("COMMIT");
      return privateJson({ success: true, userType: "kol", userId: session.user.id, linked: true, ambiguous: false, profile: match });
    }
    await client.query("COMMIT");
    return privateJson({ success: true, userType: "kol", userId: session.user.id, linked: false, ambiguous: matches.rows.length > 1, profile: null });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      return privateJson({ success: true, userType: "kol", userId: session.user.id, linked: false, ambiguous: true, profile: null });
    }
    throw error;
  } finally {
    client.release();
  }
});

registerKolPortalRoutes(app, auth, pool);
registerKolBrandRoutes(app, auth, pool);
startBrandTopupReconciliation(pool);

// ── Better Auth KARYAWAN (staff) ──────────────────────────────────
const RECRUITMENT_BRIDGE_SECRET = process.env.REKRUTMEN_AUTH_BRIDGE_SECRET || "";
const staffOrigins = [
  "https://karyawan.djiwatentram.web.id",
  "https://rekrutmen.djiwatentram.web.id",
  "https://admin.djiwatentram.web.id",
  "https://pos.djiwatentram.web.id",
  "https://manager.djiwatentram.web.id",
  "http://localhost:5173",
  "http://localhost:5174",
];

app.use(
  "/api/staff-auth/*",
  cors({
    origin: staffOrigins,
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    credentials: true,
  }),
);

app.get("/api/staff-auth/recruitment-session", async (c) => {
  const session = await staffAuth.api.getSession({ headers: c.req.raw.headers });
  const email = session?.user?.email?.trim().toLowerCase();
  if (!session?.user?.id || !email || !RECRUITMENT_BRIDGE_SECRET) {
    return c.json({ success: false, error: "HRD_REQUIRED" }, 403);
  }
  const employee = await pool.query(
    `SELECT source_id FROM public.yumi_users
      WHERE is_active = true AND lower(btrim(email)) = $1 LIMIT 1`,
    [email],
  );
  if (!employee.rows[0]) return c.json({ success: false, error: "HRD_REQUIRED" }, 403);
  const payload = Buffer.from(JSON.stringify({ sub: session.user.id, role: "HRD", exp: Date.now() + 8 * 60 * 60 * 1000 })).toString("base64url");
  const signature = createHmac("sha256", RECRUITMENT_BRIDGE_SECRET).update(payload).digest("base64url");
  return c.json({ success: true, token: `${payload}.${signature}`, role: "HRD" });
});


app.on(["POST", "GET"], "/api/staff-auth/*", (c) => {
  return staffAuth.handler(c.req.raw);
});

// Bridge: Better Auth staff session → Yumi session (ys_) supaya useYumiAuth jalan
app.post("/api/staff/yumi-login", async (c) => {
  const session = await staffAuth.api.getSession({ headers: c.req.raw.headers });
  const yumiSourceId = String((session?.user as { metadata?: { yumiSourceId?: string } } | undefined)?.metadata?.yumiSourceId ?? "");
  if (!session || !yumiSourceId) {
    return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  }
  const yumi = await pool.query(
    `SELECT u.source_id, u.name, u.is_active
       FROM public.yumi_users u
      WHERE u.source_id = $1 LIMIT 1`,
    [yumiSourceId],
  );
  const staff = yumi.rows[0];
  if (!staff || !staff.is_active) {
    return privateJson({ success: false, error: "STAFF_INACTIVE" }, 403);
  }
  const token = `ys_${crypto.randomUUID().replace(/-/g, "")}_${crypto
    .randomUUID()
    .replace(/-/g, "")
    .slice(0, 18)}`;
  await pool.query(
    `INSERT INTO public.yumi_sessions (token, user_source_id, expires_at)
     VALUES ($1, $2, now() + interval '24 hours')`,
    [token, staff.source_id],
  );
  return privateJson({ success: true, token, user: staff });
});

app.use(
  "/api/customer/*",
  cors({
    origin: customerOrigins,
    allowHeaders: ["Content-Type"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    credentials: true,
  }),
);

type PassportShop = {
  shop_id: string;
  name: string;
  slug: string;
  area: string | null;
  description: string | null;
  cover_url: string | null;
  google_maps_url: string | null;
  current_bid_amount: number;
};

async function requirePassportSession(headers: Headers) {
  const session = await requireCustomerSession(headers);
  if (!session?.user?.id) return null;
  const customer = await pool.query(
    "SELECT source_id, name, email, phone, photo_url FROM public.pos_customers_view WHERE source_id = $1 LIMIT 1",
    [session.user.id],
  );
  if (!customer.rows[0]) return null;
  return { user: session.user, customer: customer.rows[0] };
}

app.get("/api/coffee-passport/bootstrap", async (c) => {
  const session = await requirePassportSession(c.req.raw.headers);
  const shops = await pool.query<PassportShop>(
    "SELECT shop_id, name, slug, area, description, cover_url, google_maps_url, current_bid_amount FROM pos.coffee_passport_shops WHERE is_active = true AND verification_status = 'approved' ORDER BY current_bid_amount DESC, name ASC",
  );
  if (!session) {
    return privateJson({ success: true, authenticated: false, customer: null, shops: shops.rows, visits: [], collection: [], rewards: { available: 0, count: 0 } });
  }
  const [visits, collection, rewards] = await Promise.all([
    pool.query("SELECT v.visit_id, v.shop_id, s.name AS shop_name, v.photo_path, v.photo_category, v.title, v.description, v.status, v.created_at, st.sticker_id, st.sticker_path, st.status AS sticker_status FROM pos.coffee_passport_visits v JOIN pos.coffee_passport_shops s ON s.shop_id = v.shop_id LEFT JOIN pos.coffee_passport_stickers st ON st.visit_id = v.visit_id WHERE v.customer_id = $1 ORDER BY v.created_at DESC LIMIT 100", [session.user.id]),
    pool.query("SELECT v.customer_id, v.shop_id, s.name AS shop_name, s.slug AS shop_slug, min(v.created_at) AS first_visit_at, count(*)::integer AS visit_count, true AS sticker_completed FROM pos.coffee_passport_visits v JOIN pos.coffee_passport_shops s ON s.shop_id = v.shop_id JOIN pos.coffee_passport_stickers st ON st.visit_id = v.visit_id WHERE v.customer_id = $1 AND v.status IN ('sticker_pending', 'completed') AND st.status = 'completed' GROUP BY v.customer_id, v.shop_id, s.name, s.slug ORDER BY first_visit_at DESC", [session.user.id]),
    pool.query("SELECT COALESCE(sum(amount) FILTER (WHERE status = 'available'), 0)::bigint AS available, count(*) FILTER (WHERE status IN ('available','redeemed'))::integer AS count FROM pos.coffee_passport_rewards WHERE customer_id = $1", [session.user.id]),
  ]);
  return privateJson({ success: true, authenticated: true, customer: session.customer, shops: shops.rows, visits: visits.rows, collection: collection.rows, rewards: rewards.rows[0] ?? { available: 0, count: 0 } });
});

app.post("/api/coffee-passport/visits/create", async (c) => {
  const session = await requirePassportSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, message: "Silakan masuk terlebih dahulu." }, 401);
  const body = await c.req.json().catch(() => ({})) as { shop_id?: unknown; idempotency_key?: unknown; photo_data_url?: unknown };
  const shopId = typeof body.shop_id === "string" ? body.shop_id.trim() : "";
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
  const photoDataUrl = typeof body.photo_data_url === "string" ? body.photo_data_url : "";
  if (!/^shop_[A-Za-z0-9_-]{8,120}$/.test(shopId) || !/^[A-Za-z0-9_-]{12,160}$/.test(idempotencyKey)) return privateJson({ success: false, message: "Data visit tidak valid." }, 400);
  const match = photoDataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return privateJson({ success: false, message: "Foto visit wajib berupa JPG, PNG, atau WebP." }, 400);
  const rawPhoto = Buffer.from(match[2], "base64");
  if (rawPhoto.byteLength < 100 || rawPhoto.byteLength > 8 * 1024 * 1024) return privateJson({ success: false, message: "Ukuran foto harus antara 100 byte dan 8 MB." }, 413);
  const shop = await pool.query<PassportShop>("SELECT shop_id, name, slug, area, description, cover_url, google_maps_url, current_bid_amount FROM pos.coffee_passport_shops WHERE shop_id = $1 AND is_active = true AND verification_status = 'approved' LIMIT 1", [shopId]);
  if (!shop.rows[0]) return privateJson({ success: false, message: "Coffee shop official tidak ditemukan." }, 404);
  const existing = await pool.query("SELECT visit_id FROM pos.coffee_passport_visits WHERE customer_id = $1 AND idempotency_key = $2 LIMIT 1", [session.user.id, idempotencyKey]);
  if (existing.rows[0]) return privateJson({ success: true, status: "duplicate", visit_id: existing.rows[0].visit_id, shop_id: shopId });
  const visitId = `vst_${crypto.randomUUID().replace(/-/g, "")}`;
  const extension = match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg";
  const photoRoot = process.env.COFFEE_PASSPORT_PHOTO_DIR || join(process.cwd(), ".runtime", "coffee-passport-photos");
  const photoFilename = `${visitId}_${crypto.randomUUID().replace(/-/g, "")}.${extension}`;
  await mkdir(photoRoot, { recursive: true, mode: 0o750 });
  await writeFile(join(photoRoot, photoFilename), rawPhoto, { mode: 0o640 });
  try {
    await pool.query("INSERT INTO pos.coffee_passport_visits (visit_id, customer_id, shop_id, photo_path, photo_category, title, status, idempotency_key, captured_at) VALUES ($1, $2, $3, $4, 'other', $5, 'recorded', $6, now())", [visitId, session.user.id, shopId, photoFilename, shop.rows[0].name, idempotencyKey]);
    return privateJson({ success: true, status: "saved", visit_id: visitId, shop_id: shopId, message: "Foto visit tersimpan. Sticker passport siap dibuat." });
  } catch (error) {
    await unlink(join(photoRoot, photoFilename)).catch(() => undefined);
    if ((error as { code?: string }).code === "23505") return privateJson({ success: false, message: "Visit sedang diproses. Coba lagi." }, 409);
    throw error;
  }
});

app.post("/api/coffee-passport/collect", async (c) => {
  const session = await requirePassportSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, message: "Silakan masuk terlebih dahulu." }, 401);
  const body = await c.req.json().catch(() => ({})) as { shop_id?: unknown; idempotency_key?: unknown };
  const shopId = typeof body.shop_id === "string" ? body.shop_id.trim() : "";
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
  if (!/^shop_[A-Za-z0-9_-]{8,120}$/.test(shopId)) return privateJson({ success: false, message: "Pilih kedai resmi terlebih dahulu." }, 400);
  if (!/^[A-Za-z0-9_-]{12,100}$/.test(idempotencyKey)) return privateJson({ success: false, message: "Stamp belum bisa disimpan. Coba lagi." }, 400);

  const existingRequest = await pool.query("SELECT visit_id, shop_id FROM pos.coffee_passport_visits WHERE customer_id = $1 AND idempotency_key = $2 LIMIT 1", [session.user.id, idempotencyKey]);
  if (existingRequest.rows[0]) return privateJson({ success: true, status: "saved", duplicate: true, visit_id: existingRequest.rows[0].visit_id, shop_id: existingRequest.rows[0].shop_id });

  const shop = await pool.query<PassportShop>("SELECT shop_id, name, slug, area, description, cover_url, google_maps_url, current_bid_amount FROM pos.coffee_passport_shops WHERE shop_id = $1 AND is_active = true AND verification_status = 'approved' LIMIT 1", [shopId]);
  if (!shop.rows[0]) return privateJson({ success: false, message: "Kedai official tidak ditemukan atau belum disetujui." }, 404);
  const duplicate = await pool.query("SELECT visit_id FROM pos.coffee_passport_visits WHERE customer_id = $1 AND shop_id = $2 AND status <> 'failed' LIMIT 1", [session.user.id, shop.rows[0].shop_id]);
  if (duplicate.rows[0]) return privateJson({ success: true, status: "duplicate", duplicate: true, visit_id: duplicate.rows[0].visit_id, shop_id: shop.rows[0].shop_id, message: "Kedai ini sudah ada di passport kamu." });
  try {
    const inserted = await pool.query("INSERT INTO pos.coffee_passport_visits (visit_id, customer_id, shop_id, photo_path, photo_category, title, status, idempotency_key) VALUES ($1, $2, $3, NULL, 'other', $4, 'recorded', $5) RETURNING visit_id, shop_id", [`vst_${crypto.randomUUID().replace(/-/g, "")}`, session.user.id, shop.rows[0].shop_id, shop.rows[0].name, idempotencyKey]);
    return privateJson({ success: true, status: "saved", duplicate: false, visit_id: inserted.rows[0].visit_id, shop_id: inserted.rows[0].shop_id, message: "Stamp tersimpan dari data kedai official. Lengkapi foto kunjunganmu." });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return privateJson({ success: true, status: "duplicate", duplicate: true, message: "Kedai ini sudah ada di passport kamu." });
    throw error;
  }
});

function isGoogleMapsUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["maps.google.com", "www.google.com", "google.com", "maps.app.goo.gl"].includes(url.hostname.toLowerCase())
      && (url.hostname.toLowerCase() !== "google.com" || url.pathname.startsWith("/maps"));
  } catch { return false; }
}

function normalizeShopName(value: string) {
  return value.toLocaleLowerCase("id-ID").normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "");
}

function canonicalMapsUrl(value: string) {
  const url = new URL(value);
  url.hostname = url.hostname.toLowerCase();
  url.hash = "";
  url.search = "";
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString();
}

app.post("/api/coffee-passport/shops/onboard", async (c) => {
  const session = await requirePassportSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, message: "Silakan masuk terlebih dahulu." }, 401);
  const body = await c.req.json().catch(() => ({})) as { name?: unknown; google_maps_url?: unknown; area?: unknown; mobile?: unknown; description?: unknown };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const mapsUrl = typeof body.google_maps_url === "string" ? body.google_maps_url.trim() : "";
  const area = typeof body.area === "string" ? body.area.trim().slice(0, 80) : "";
  const mobile = typeof body.mobile === "string" ? body.mobile.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 1000) : "";
  if (name.length < 2 || name.length > 160) return privateJson({ success: false, message: "Nama coffee shop belum lengkap." }, 400);
  if (!isGoogleMapsUrl(mapsUrl)) return privateJson({ success: false, message: "Isi link Google Maps resmi coffee shop." }, 400);
  const canonicalUrl = canonicalMapsUrl(mapsUrl);
  const normalizedName = normalizeShopName(name);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('500kopitasik:shop-onboard', 0))");
    const existing = await client.query<{ shop_id: string; name: string; google_maps_url: string | null; verification_status: string; is_active: boolean; listing_payment_id: string | null; mayar_invoice_id: string | null; mayar_invoice_url: string | null }>("SELECT s.shop_id, s.name, s.google_maps_url, s.verification_status, s.is_active, p.listing_payment_id, p.mayar_invoice_id, p.mayar_invoice_url FROM pos.coffee_passport_shops s LEFT JOIN pos.coffee_passport_listing_payments p ON p.shop_id = s.shop_id WHERE s.is_active = true OR s.verification_status = 'pending_review' FOR UPDATE OF s");
    const duplicate = existing.rows.find((row: { shop_id: string; name: string; google_maps_url: string | null; verification_status: string; is_active: boolean; listing_payment_id: string | null; mayar_invoice_id: string | null; mayar_invoice_url: string | null }) => normalizeShopName(row.name) === normalizedName || (row.google_maps_url && canonicalMapsUrl(row.google_maps_url) === canonicalUrl));
    if (duplicate) {
      await client.query("COMMIT");
      return privateJson({ success: true, status: duplicate.is_active ? "duplicate" : "pending_payment", duplicate: true, shop_id: duplicate.shop_id, listing_payment_id: duplicate.listing_payment_id, invoice_id: duplicate.mayar_invoice_id, invoice_url: duplicate.mayar_invoice_url, message: duplicate.is_active ? "Coffee shop sudah terdaftar di Jelajah." : "Coffee shop ini menunggu verifikasi pembayaran." });
    }
    const shopId = `shop_${crypto.randomUUID().replace(/-/g, "")}`;
    const listingPaymentId = `listing_${crypto.randomUUID().replace(/-/g, "")}`;
    const idempotencyKey = `listing_${crypto.randomUUID().replace(/-/g, "")}`;
    const slug = `${name.toLocaleLowerCase("id-ID").normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 70)}-${shopId.slice(-8)}`;
    await client.query("INSERT INTO pos.coffee_passport_shops (shop_id, name, slug, area, description, owner_customer_id, google_maps_url, verification_status, is_active) VALUES ($1, $2, $3, NULLIF($4, ''), NULLIF($5, ''), $6, $7, 'pending_review', false)", [shopId, name, slug, area, description, session.user.id, canonicalUrl]);
    await client.query("INSERT INTO pos.coffee_passport_listing_payments (listing_payment_id, shop_id, customer_id, amount, idempotency_key) VALUES ($1, $2, $3, 1000, $4)", [listingPaymentId, shopId, session.user.id, idempotencyKey]);
    await client.query("COMMIT");
    try {
      const invoice = await createListingInvoice(listingPaymentId, name, { ...session.customer, phone: mobile || session.customer.phone });
      await pool.query("UPDATE pos.coffee_passport_listing_payments SET mayar_invoice_id = $1, mayar_invoice_url = $2 WHERE listing_payment_id = $3", [invoice.invoiceId, invoice.link, listingPaymentId]);
      return privateJson({ success: true, status: "pending_payment", duplicate: false, shop_id: shopId, listing_payment_id: listingPaymentId, amount: 1000, invoice_id: invoice.invoiceId, invoice_url: invoice.link, message: "Selesaikan pembayaran Rp1.000 agar coffee shop tampil di Jelajah." });
    } catch (error) {
      await pool.query("UPDATE pos.coffee_passport_listing_payments SET status = 'failed' WHERE listing_payment_id = $1", [listingPaymentId]);
      await pool.query("UPDATE pos.coffee_passport_shops SET verification_status = 'rejected', updated_at = now() WHERE shop_id = $1", [shopId]);
      console.error("Coffee passport listing invoice failed", error);
      return privateJson({ success: false, message: "Pembayaran belum dapat dibuat. Coba lagi." }, 502);
    }
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.post("/api/coffee-passport/stickers/generate", async (c) => {
  const session = await requirePassportSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, message: "Silakan masuk terlebih dahulu." }, 401);
  const body = await c.req.json().catch(() => ({})) as { visit_id?: unknown; idempotency_key?: unknown };
  const visitId = typeof body.visit_id === "string" ? body.visit_id.trim() : "";
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
  if (!/^vst_[A-Za-z0-9_-]{8,120}$/.test(visitId)) return privateJson({ success: false, message: "Kunjungan tidak valid." }, 400);
  if (!/^[A-Za-z0-9_-]{12,160}$/.test(idempotencyKey)) return privateJson({ success: false, message: "Permintaan sticker tidak valid." }, 400);
  const contentLength = Number(c.req.header("content-length") || 0);
  if (contentLength > 12_000) return privateJson({ success: false, message: "Permintaan terlalu besar." }, 413);
  const forwardedFor = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!allowStickerRequest(`${session.user.id}:${forwardedFor}`)) return privateJson({ success: false, message: "Terlalu banyak permintaan. Coba lagi beberapa menit lagi." }, 429);

  const client = await pool.connect();
  let stickerId = "";
  let prompt = "";
  try {
    await client.query("BEGIN");
    const visitResult = await client.query<{ visit_id: string; customer_id: string; title: string; status: string; shop_name: string; area: string | null }>(
      "SELECT v.visit_id, v.customer_id, v.title, v.status, s.name AS shop_name, s.area FROM pos.coffee_passport_visits v JOIN pos.coffee_passport_shops s ON s.shop_id = v.shop_id WHERE v.visit_id = $1 AND v.customer_id = $2 FOR UPDATE",
      [visitId, session.user.id],
    );
    const visit = visitResult.rows[0];
    if (!visit) {
      await client.query("ROLLBACK");
      return privateJson({ success: false, message: "Kunjungan tidak ditemukan." }, 404);
    }
    const existing = await client.query<{ sticker_id: string; sticker_path: string | null; status: string; attempt_count: number; lease_until: string | null }>(
      "SELECT sticker_id, sticker_path, status, attempt_count, lease_until FROM pos.coffee_passport_stickers WHERE visit_id = $1 OR (customer_id = $2 AND idempotency_key = $3) LIMIT 1 FOR UPDATE",
      [visitId, session.user.id, idempotencyKey],
    );
    const row = existing.rows[0];
    if (row?.status === "completed" && row.sticker_path) {
      await client.query("COMMIT");
      return privateJson({ success: true, status: "completed", sticker_id: row.sticker_id, visit_id: visitId, image_url: `/api/coffee-passport/stickers/${encodeURIComponent(row.sticker_id)}/image` });
    }
    if (row?.status === "generating" && row.lease_until && new Date(row.lease_until).getTime() > Date.now()) {
      await client.query("COMMIT");
      return privateJson({ success: true, status: "generating", sticker_id: row.sticker_id }, 202);
    }
    stickerId = row?.sticker_id || `stk_${crypto.randomUUID().replace(/-/g, "")}`;
    prompt = buildCoffeePassportStickerPrompt({ shopName: visit.shop_name, area: visit.area, visitTitle: visit.title });
    if (row) {
      await client.query("UPDATE pos.coffee_passport_stickers SET status = 'generating', error_code = NULL, failed_at = NULL, generation_started_at = now(), lease_until = now() + interval '10 minutes', attempt_count = attempt_count + 1, idempotency_key = $2 WHERE sticker_id = $1", [stickerId, idempotencyKey]);
    } else {
      await client.query("INSERT INTO pos.coffee_passport_stickers (sticker_id, visit_id, customer_id, status, provider, prompt_version, model, attempt_count, idempotency_key, generation_started_at, lease_until) VALUES ($1, $2, $3, 'generating', '9router', $4, $5, 1, $6, now(), now() + interval '10 minutes')", [stickerId, visitId, session.user.id, stickerPromptVersion(), stickerModel(), idempotencyKey]);
    }
    await client.query("UPDATE pos.coffee_passport_visits SET status = 'sticker_pending' WHERE visit_id = $1", [visitId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string }).code === "23505") return privateJson({ success: false, message: "Sticker sedang diproses. Muat ulang beberapa saat lagi." }, 409);
    throw error;
  } finally {
    client.release();
  }

  const storageRoot = process.env.COFFEE_PASSPORT_STICKER_DIR || join(process.cwd(), ".runtime", "coffee-passport-stickers");
  const filename = `${stickerId}_${crypto.randomUUID().replace(/-/g, "")}.png`;
  try {
    const raw = await generateCoffeePassportPng(prompt);
    await mkdir(storageRoot, { recursive: true, mode: 0o750 });
    await writeFile(join(storageRoot, filename), raw, { mode: 0o640 });
    await pool.query("UPDATE pos.coffee_passport_stickers SET sticker_path = $1, status = 'completed', lease_until = NULL, file_size_bytes = $2, mime_type = 'image/png', completed_at = now(), error_code = NULL WHERE sticker_id = $3 AND customer_id = $4", [filename, raw.byteLength, stickerId, session.user.id]);
    await pool.query("UPDATE pos.coffee_passport_visits SET status = 'completed' WHERE visit_id = $1 AND customer_id = $2", [visitId, session.user.id]);
    await pool.query("SELECT pos.coffee_passport_reward_credit($1, $2, $3)", [session.user.id, visitId, `reward_${visitId}`]).catch((rewardError) => console.error("Coffee passport reward credit deferred", { visitId, error: String((rewardError as Error).message).slice(0, 120) }));
    return privateJson({ success: true, status: "completed", sticker_id: stickerId, visit_id: visitId, image_url: `/api/coffee-passport/stickers/${encodeURIComponent(stickerId)}/image` });
  } catch (error) {
    const errorCode = String((error as Error).message || "provider_error").slice(0, 80);
    await pool.query("UPDATE pos.coffee_passport_stickers SET status = 'failed', lease_until = NULL, error_code = $1, failed_at = now() WHERE sticker_id = $2 AND customer_id = $3", [errorCode.startsWith("provider_") || errorCode === "invalid_png" ? errorCode : "provider_error", stickerId, session.user.id]);
    console.error("Coffee passport sticker generation failed", { stickerId, errorCode });
    const status = errorCode === "provider_timeout" ? 504 : errorCode === "provider_http_503" ? 503 : 502;
    return privateJson({ success: false, status: "failed", sticker_id: stickerId, message: status === 504 ? "Proses terlalu lama. Coba lagi." : "Sticker belum berhasil dibuat. Coba lagi beberapa saat." }, status);
  }
});

app.get("/api/coffee-passport/stickers/:stickerId/image", async (c) => {
  const session = await requirePassportSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, message: "Silakan masuk terlebih dahulu." }, 401);
  const stickerId = c.req.param("stickerId");
  if (!/^stk_[A-Za-z0-9_-]{8,120}$/.test(stickerId)) return privateJson({ success: false, message: "Sticker tidak ditemukan." }, 404);
  const result = await pool.query<{ sticker_path: string | null }>("SELECT sticker_path FROM pos.coffee_passport_stickers WHERE sticker_id = $1 AND customer_id = $2 AND status = 'completed' LIMIT 1", [stickerId, session.user.id]);
  const filename = result.rows[0]?.sticker_path;
  if (!filename || filename !== filename.replace(/[^A-Za-z0-9_.-]/g, "")) return privateJson({ success: false, message: "Gambar tidak ditemukan." }, 404);
  const storageRoot = process.env.COFFEE_PASSPORT_STICKER_DIR || join(process.cwd(), ".runtime", "coffee-passport-stickers");
  try {
    const raw = await readFile(join(storageRoot, filename));
    return new Response(raw, { status: 200, headers: { "Content-Type": "image/png", "Content-Disposition": "inline", "Cache-Control": "private, no-store" } });
  } catch {
    return privateJson({ success: false, message: "Gambar tidak ditemukan." }, 404);
  }
});

app.get("/api/health", (c) => privateJson({ ok: true, service: "coffee-passport-sticker-generator" }));

app.get("/api/coffee-passport/bid/board", async (c) => {
  const requestedTab = c.req.query("tab") || "all-time";
  const tab = ["all-time", "today", "daily"].includes(requestedTab) ? requestedTab : "all-time";
  const query = (c.req.query("q") || "").trim().slice(0, 80);
  const category = (c.req.query("category") || "").trim().slice(0, 80);
  const page = Math.max(1, Math.min(10000, Number(c.req.query("page") || 1)));
  const pageSize = Math.max(1, Math.min(50, Number(c.req.query("page_size") || 50)));
  const offset = (page - 1) * pageSize;
  const where: string[] = ["1=1"];
  const values: unknown[] = [];
  if (query) { values.push(`%${query}%`); where.push(`(name ILIKE $${values.length} OR COALESCE(description, '') ILIKE $${values.length})`); }
  if (category) { values.push(category); where.push(`COALESCE(NULLIF(trim(area), ''), 'Lainnya') = $${values.length}`); }
  const base = tab === "today"
    ? "public.pos_coffee_passport_board_view WHERE (today_clicks > 0 OR current_bid_amount > 0)"
    : tab === "daily"
      ? "public.pos_coffee_passport_board_view WHERE shop_id IN (SELECT DISTINCT shop_id FROM pos.coffee_passport_bid_activity WHERE (created_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date)"
      : "public.pos_coffee_passport_board_view WHERE 1=1";
  const result = await pool.query(`SELECT *, count(*) OVER()::integer AS total_count FROM ${base} AND ${where.join(" AND ")} ORDER BY overall_rank ASC LIMIT ${pageSize} OFFSET ${offset}`, values);
  const categories = await pool.query("SELECT DISTINCT COALESCE(NULLIF(trim(area), ''), 'Lainnya') AS category FROM public.pos_coffee_passport_board_view ORDER BY 1");
  const config = await pool.query("SELECT minimum_new_bid_amount, minimum_top_increment, minimum_existing_increment, maximum_bid_amount, refund_policy FROM pos.coffee_passport_bid_config WHERE config_id = 'default'");
  const row = config.rows[0] ?? { minimum_new_bid_amount: 1000, minimum_top_increment: 1000, minimum_existing_increment: 1000, maximum_bid_amount: 999999999, refund_policy: "final_non_refundable" };
  const top = Number(result.rows[0]?.current_bid_amount || 0);
  const nextTop = top > 0 ? top + Number(row.minimum_top_increment) : Number(row.minimum_new_bid_amount);
  const activity = await pool.query("SELECT * FROM public.pos_coffee_passport_activity_view ORDER BY created_at DESC LIMIT 8");
  const dailyArchive = await pool.query("SELECT * FROM public.pos_coffee_passport_daily_view LIMIT 30");
  return privateJson({ success: true, tab, shops: result.rows, total: Number(result.rows[0]?.total_count || 0), page, page_size: pageSize, categories: categories.rows.map((item: { category: string }) => item.category), next_top_bid_amount: nextTop, minimum_new_bid_amount: Number(row.minimum_new_bid_amount), minimum_top_increment: Number(row.minimum_top_increment), minimum_existing_increment: Number(row.minimum_existing_increment), maximum_bid_amount: Number(row.maximum_bid_amount), refund_policy: row.refund_policy, activity: activity.rows, daily_archive: dailyArchive.rows });
});

app.get("/api/coffee-passport/bid/shops/:shopId", async (c) => {
  const shopId = c.req.param("shopId");
  const result = await pool.query("SELECT * FROM public.pos_coffee_passport_board_view WHERE shop_id = $1 LIMIT 1", [shopId]);
  if (!result.rows[0]) return privateJson({ success: false, message: "Kedai tidak ditemukan." }, 404);
  const today = await pool.query("SELECT count(DISTINCT click_id)::integer AS clicks FROM pos.coffee_passport_bid_clicks WHERE shop_id = $1 AND created_at >= now() - interval '24 hours'", [shopId]);
  return privateJson({ success: true, shop: { ...result.rows[0], today_clicks: Number(today.rows[0]?.clicks || 0) } });
});

app.post("/api/coffee-passport/bid/click", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { shop_id?: unknown; visitor_key?: unknown };
  const shopId = typeof body.shop_id === "string" ? body.shop_id.trim() : "";
  const visitorKey = typeof body.visitor_key === "string" ? body.visitor_key.trim() : "";
  if (!/^shop_[A-Za-z0-9_-]{8,120}$/.test(shopId) || !/^[A-Za-z0-9_-]{16,160}$/.test(visitorKey)) return privateJson({ success: false, message: "Data kunjungan tidak valid." }, 400);
  const result = await pool.query("SELECT pos.coffee_passport_record_click($1, $2) AS result", [shopId, visitorKey]);
  return privateJson({ success: true, ...(result.rows[0]?.result || {}) });
});

app.get("/api/coffee-passport/bid/leaderboard", async (c) => {
  const url = new URL(c.req.url);
  url.pathname = "/api/coffee-passport/bid/board";
  return app.fetch(new Request(url, c.req.raw));
});

app.post("/api/coffee-passport/bid/intent", async (c) => {
  const session = await requirePassportSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, message: "Silakan masuk terlebih dahulu." }, 401);
  const body = await c.req.json().catch(() => ({})) as { shop_id?: unknown; bid_amount?: unknown; idempotency_key?: unknown };
  const shopId = typeof body.shop_id === "string" ? body.shop_id.trim() : "";
  const bidAmount = Number(body.bid_amount);
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
  if (!shopId || !Number.isSafeInteger(bidAmount) || bidAmount <= 0 || !/^[A-Za-z0-9_-]{12,100}$/.test(idempotencyKey)) return privateJson({ success: false, message: "Data bid belum lengkap." }, 400);
  if (bidAmount % 1000 !== 0) return privateJson({ success: false, message: "Kenaikan bid harus kelipatan Rp1.000." }, 400);
  const shop = await pool.query("SELECT shop_id, name, owner_customer_id FROM pos.coffee_passport_shops WHERE shop_id = $1 AND is_active = true AND verification_status = 'approved' LIMIT 1", [shopId]);
  if (!shop.rows[0]) return privateJson({ success: false, message: "Kedai official tidak ditemukan." }, 404);
  if (shop.rows[0].owner_customer_id !== session.user.id) return privateJson({ success: false, message: "Hanya pemilik kedai yang dapat melakukan bid." }, 403);
  const client = await pool.connect();
  let entryId = "";
  try {
    await client.query("BEGIN");
    const config = await client.query("SELECT minimum_bid_amount, minimum_increment, minimum_new_bid_amount, minimum_top_increment, minimum_existing_increment, maximum_bid_amount FROM pos.coffee_passport_bid_config WHERE config_id = 'default'");
    const current = await client.query("SELECT current_bid_amount FROM pos.coffee_passport_shops WHERE shop_id = $1 FOR UPDATE", [shopId]);
    const configRow = config.rows[0] || {};
    const currentBid = Number(current.rows[0]?.current_bid_amount || 0);
    const minimum = currentBid > 0
      ? currentBid + Number(configRow.minimum_existing_increment || configRow.minimum_increment || 1000)
      : Number(configRow.minimum_new_bid_amount || configRow.minimum_bid_amount || 1000);
    const topBid = Number((await client.query("SELECT COALESCE(max(current_bid_amount), 0) AS amount FROM pos.coffee_passport_shops WHERE is_active = true AND verification_status = 'approved'")).rows[0]?.amount || 0);
    const topMinimum = topBid > 0 ? topBid + Number(configRow.minimum_top_increment || 1000) : minimum;
    const enforcedMinimum = currentBid >= topBid ? Math.max(minimum, topMinimum) : minimum;
    const maximum = Number(configRow.maximum_bid_amount || 999999999);
    if (bidAmount > maximum) {
      await client.query("ROLLBACK");
      return privateJson({ success: false, message: `Bid maksimal ${formatRupiahServer(maximum)}.` }, 400);
    }
    if (bidAmount < enforcedMinimum) {
      await client.query("ROLLBACK");
      return privateJson({ success: false, message: `Bid minimum saat ini ${formatRupiahServer(enforcedMinimum)}.` }, 409);
    }
    const existing = await client.query("SELECT entry_id, status, mayar_invoice_id FROM pos.coffee_passport_bid_entries WHERE idempotency_key = $1 LIMIT 1", [idempotencyKey]);
    if (existing.rows[0]) {
      await client.query("ROLLBACK");
      return privateJson({ success: true, entry_id: existing.rows[0].entry_id, status: existing.rows[0].status, invoice_id: existing.rows[0].mayar_invoice_id, duplicate: true });
    }
    entryId = `bid_${crypto.randomUUID().replace(/-/g, "")}`;
    await client.query("INSERT INTO pos.coffee_passport_bid_entries (entry_id, shop_id, bidder_customer_id, bid_amount, idempotency_key) VALUES ($1, $2, $3, $4, $5)", [entryId, shopId, session.user.id, bidAmount, idempotencyKey]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string }).code === "23505") return privateJson({ success: false, message: "Bid dengan permintaan ini sudah diproses. Coba muat ulang halaman." }, 409);
    throw error;
  } finally {
    client.release();
  }
  try {
    const invoice = await createBidInvoice(entryId, String(shop.rows[0].name), bidAmount, session.customer);
    await pool.query("UPDATE pos.coffee_passport_bid_entries SET mayar_invoice_id = $1, mayar_transaction_id = $2 WHERE entry_id = $3", [invoice.invoiceId, invoice.transactionId, entryId]);
    return privateJson({ success: true, entry_id: entryId, status: "pending_payment", amount: bidAmount, invoice_id: invoice.invoiceId, invoice_url: invoice.link, message: "Bid dibuat. Selesaikan pembayaran untuk melanjutkan." });
  } catch (error) {
    await pool.query("UPDATE pos.coffee_passport_bid_entries SET status = 'failed' WHERE entry_id = $1", [entryId]);
    return privateJson({ success: false, message: "Pembayaran belum dapat dibuat. Coba lagi." }, 502);
  }
});

async function createListingInvoice(listingPaymentId: string, shopName: string, customer: { name?: string | null; email?: string | null; phone?: string | null }) {
  if (!customer.email) throw new Error("Email customer wajib tersedia untuk invoice pembayaran");
  const response = await fetch(MAYAR_PROXY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}),
    },
    body: JSON.stringify({
      action: "create-invoice",
      name: customer.name || "Pemilik coffee shop",
      email: customer.email,
      redirectUrl: `https://kopitasik.djiwatentram.web.id/?listing_payment=${encodeURIComponent(listingPaymentId)}`,
      description: `Listing Coffee Shop 500 Kopi Tasik - ${shopName}`,
      mobile: customer.phone || MAYAR_DEFAULT_MOBILE,
      items: [{ quantity: 1, rate: 1000, description: `Listing Coffee Shop - ${shopName}` }],
      extraData: { coffeePassportListingPaymentId: listingPaymentId, shopName },
    }),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  const data = payload.data && typeof payload.data === "object" ? payload.data as Record<string, unknown> : {};
  const link = data.link || data.paymentUrl || data.url;
  if (!response.ok || !payload.success || !data.id || !link) throw new Error("Invoice pembayaran belum dapat dibuat. Coba lagi.");
  return { invoiceId: String(data.id), transactionId: data.transactionId ? String(data.transactionId) : null, link: String(link) };
}

async function createBidInvoice(entryId: string, shopName: string, amount: number, customer: { name?: string | null; email?: string | null }) {
  const response = await fetch(MAYAR_PROXY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}),
    },
    body: JSON.stringify({
      action: "create-invoice",
      name: customer.name || "Pemilik kedai",
      email: customer.email,
      mobile: MAYAR_DEFAULT_MOBILE,
      redirectUrl: "https://kopitasik.djiwatentram.web.id",
      description: `Bid Rank ${shopName}`,
      items: [{ quantity: 1, rate: amount, description: `Bid Rank ${shopName}` }],
      extraData: { coffeePassportBidEntryId: entryId, shopName },
    }),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  const data = payload.data && typeof payload.data === "object" ? payload.data as Record<string, unknown> : {};
  const link = data.link || data.paymentUrl || data.url;
  if (!response.ok || !payload.success || !data.id || !link) throw new Error("Invoice pembayaran belum dapat dibuat. Coba lagi.");
  return { invoiceId: String(data.id), transactionId: data.transactionId ? String(data.transactionId) : null, link: String(link) };
}

function formatRupiahServer(value: number) { return `Rp${new Intl.NumberFormat("id-ID").format(value)}`; }

async function requireCustomerSession(headers: Headers) {
  const session = await auth.api.getSession({ headers });
  if (!session?.user?.id) return null;
  return session;
}

function privateJson(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

const payBridgeTickets = new Map<string, { userId: string; expiresAt: number }>();
const payBridgeSessions = new Map<string, { userId: string; expiresAt: number }>();
const PAY_BRIDGE_ORIGIN = "https://djiwapay.web.id";
const PAY_BRIDGE_ORIGINS = new Set([PAY_BRIDGE_ORIGIN, "https://pay.djiwatentram.web.id"]);
const PAY_BRIDGE_TTL_MS = 90_000;
const PAY_SESSION_TTL_SECONDS = 900;

function prunePayBridgeState() {
  const now = Date.now();
  for (const [key, value] of payBridgeTickets) if (value.expiresAt <= now) payBridgeTickets.delete(key);
  for (const [key, value] of payBridgeSessions) if (value.expiresAt <= now) payBridgeSessions.delete(key);
}

async function customerForUser(userId: string) {
  const result = await pool.query(
    "SELECT source_id, name, email, phone, photo_url FROM public.pos_customers_view WHERE source_id = $1 LIMIT 1",
    [userId],
  );
  return result.rows[0] ?? null;
}

function paySessionId(headers: Headers) {
  const match = headers.get("cookie")?.match(/(?:^|;\s*)djiwa_pay_session=([^;]+)/);
  return match?.[1] || "";
}

// The customer storefront (djiwatentram.web.id) reaches the same wallet/PPOB/PIN endpoints with its own
// Better Auth session instead of a Pay bridge cookie. Same identity, so the PIN still guards every payment.
// Browsers must prove the request is not cross-site: Origin (when sent) has to be a trusted customer origin.
async function customerSessionForPay(headers: Headers) {
  const origin = headers.get("origin");
  if (origin && !customerOrigins.includes(origin)) return null;
  if (headers.get("sec-fetch-site") === "cross-site") return null;
  const session = await requireCustomerSession(headers);
  if (!session?.user?.id) return null;
  const customer = await customerForUser(session.user.id);
  return customer ? { userId: session.user.id, customer } : null;
}

async function requirePaySession(headers: Headers) {
  prunePayBridgeState();
  const current = payBridgeSessions.get(paySessionId(headers));
  if (!current || current.expiresAt <= Date.now()) return customerSessionForPay(headers);
  const customer = await customerForUser(current.userId);
  return customer ? { userId: current.userId, customer } : null;
}

app.get("/api/customer/pay-bridge/start", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session?.user?.id) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const returnTo = c.req.query("returnTo") || `${PAY_BRIDGE_ORIGIN}/wallet`;
  let target: URL;
  try {
    target = new URL(returnTo);
    if (!PAY_BRIDGE_ORIGINS.has(target.origin) || target.protocol !== "https:") throw new Error("invalid target");
  } catch {
    target = new URL("/wallet", PAY_BRIDGE_ORIGIN);
  }
  prunePayBridgeState();
  const ticket = crypto.randomUUID().replace(/-/g, "");
  payBridgeTickets.set(ticket, { userId: session.user.id, expiresAt: Date.now() + PAY_BRIDGE_TTL_MS });
  target.searchParams.set("bridgeToken", ticket);
  return c.redirect(target.toString(), 302);
});

app.post("/api/pay-bridge/exchange", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { token?: unknown };
  const ticket = typeof body.token === "string" ? body.token.trim() : "";
  prunePayBridgeState();
  const record = payBridgeTickets.get(ticket);
  payBridgeTickets.delete(ticket);
  if (!record || record.expiresAt <= Date.now()) return privateJson({ success: false, error: "BRIDGE_EXPIRED" }, 401);
  const customer = await customerForUser(record.userId);
  if (!customer) return privateJson({ success: false, error: "CUSTOMER_NOT_FOUND" }, 403);
  const sessionId = crypto.randomUUID().replace(/-/g, "");
  payBridgeSessions.set(sessionId, { userId: record.userId, expiresAt: Date.now() + PAY_SESSION_TTL_SECONDS * 1000 });
  return new Response(JSON.stringify({ success: true, customer }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Set-Cookie": `djiwa_pay_session=${sessionId}; Max-Age=${PAY_SESSION_TTL_SECONDS}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned` } });
});

app.post("/api/pay-bridge/logout", async (c) => {
  payBridgeSessions.delete(paySessionId(c.req.raw.headers));
  return new Response(JSON.stringify({ success: true }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Set-Cookie": "djiwa_pay_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None; Partitioned" } });
});

app.get("/api/pay-bridge/profile", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  return privateJson({ success: true, customer: session.customer });
});

const postpaidBridgeServices = new Set(["pln", "pdam"]);
function postpaidInput(body: Record<string, unknown>) {
  const serviceType = typeof body.serviceType === "string" ? body.serviceType.trim().toLowerCase() : "";
  const productCode = typeof body.productCode === "string" ? body.productCode.trim() : "";
  const customerNumber = typeof body.customerNumber === "string" ? body.customerNumber.trim() : "";
  return { serviceType, productCode, customerNumber };
}
function safePostpaidRecord(row: Record<string, any>) {
  return {
    refId: row.ref_id,
    serviceType: row.service_type,
    productCode: row.product_code,
    customerNumber: row.customer_number || row.customer_id,
    customerName: row.payload?.customer_name || null,
    period: row.payload?.period || null,
    billAmount: Number(row.bill_amount || 0),
    adminFee: Number(row.admin_fee || 0),
    totalAmount: Number(row.total_amount || row.price || 0),
    status: postpaidPaymentStatus(row),
    paymentStatus: row.payment_status || "pending",
    message: row.message || null,
    serialNumber: row.serial_number || null,
  };
}
async function callIakPpob(body: Record<string, unknown>) {
  const response = await fetch(IAK_PPOB_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok || !payload.success) throw new Error(String(payload.error?.code || "IAK_PROVIDER_ERROR"));
  return payload.data && typeof payload.data === "object" ? payload.data as Record<string, any> : {};
}

registerPayAccount({ app, pool, auth, privateJson, requirePaySession, revokePaySessions: (userId) => { for (const [key, value] of payBridgeSessions) if (value.userId === userId) payBridgeSessions.delete(key); } });

app.post("/api/pay-bridge/ppob/postpaid/catalog", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const serviceType = typeof body.service_type === "string" ? body.service_type.trim().toLowerCase() : "";
  if (!postpaidBridgeServices.has(serviceType)) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  try {
    const data = await callIakPpob({ action: "price-list", kind: "postpaid", service_type: serviceType });
    return privateJson({ success: true, data: { products: Array.isArray(data.products) ? data.products : [] } });
  } catch {
    return privateJson({ success: false, error: "PPOB_PROVIDER_UNAVAILABLE" }, 502);
  }
});

app.post("/api/pay-bridge/ppob/postpaid/inquiry", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const input = postpaidInput(await c.req.json().catch(() => ({})) as Record<string, unknown>);
  const sourceId = String(session.customer.source_id || "");
  if (!sourceId || !postpaidBridgeServices.has(input.serviceType) || !input.productCode || !/^[0-9]{8,20}$/.test(input.customerNumber)) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  const refId = `ppob_postpaid_${sourceId.slice(0, 12)}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  let inquiry: Record<string, any>;
  try {
    inquiry = await callIakPpob({ action: "inquiry", kind: "postpaid", service_type: input.serviceType, product_code: input.productCode, customer_number: input.customerNumber, ref_id: refId });
  } catch {
    return privateJson({ success: false, error: "PPOB_PROVIDER_UNAVAILABLE" }, 502);
  }
  const billAmount = Math.round(Number(inquiry.billAmount)); const adminFee = Math.round(Number(inquiry.adminFee)); const totalAmount = Math.round(Number(inquiry.totalAmount || billAmount + adminFee));
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0 || !Number.isSafeInteger(billAmount) || billAmount < 0) return privateJson({ success: false, error: "INVALID_INQUIRY" }, 422);
  await pool.query(
    `INSERT INTO pos.ppob_transactions(ref_id,status,product_code,customer_id,price,service_kind,service_type,customer_source_id,customer_number,inquiry_payload,bill_amount,admin_fee,total_amount,payment_status,provider_status,message,payload)
     VALUES($1,'1',$2,$3,$4,'postpaid',$5,$6,$3,$7,$8,$9,$10,'pending',$11,$12,$13)
     ON CONFLICT (ref_id) DO UPDATE SET inquiry_payload=EXCLUDED.inquiry_payload,bill_amount=EXCLUDED.bill_amount,admin_fee=EXCLUDED.admin_fee,total_amount=EXCLUDED.total_amount,updated_at=now()`,
    [refId, input.productCode, input.customerNumber, totalAmount, input.serviceType, sourceId, JSON.stringify(inquiry), billAmount, adminFee, totalAmount, inquiry.status === "success" ? "success" : "pending", inquiry.message || "Inquiry tagihan berhasil", JSON.stringify({ customer_name: inquiry.customerName || null, period: inquiry.period || null })],
  );
  return privateJson({ success: true, data: { refId, serviceType: input.serviceType, productCode: input.productCode, customerNumber: input.customerNumber, customerName: inquiry.customerName || null, period: inquiry.period || null, billAmount, adminFee, totalAmount, status: inquiry.status || "success" } });
});

app.post("/api/pay-bridge/ppob/postpaid/payment", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { refId?: unknown; paymentMethod?: unknown };
  const refId = typeof body.refId === "string" ? body.refId.trim() : ""; const sourceId = String(session.customer.source_id || "");
  if (!refId || body.paymentMethod !== "wallet" || !sourceId) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  { const pv = await checkPin(pool, sourceId, (body as Record<string, unknown>).pin); if (!pv.ok) return pinResponse(privateJson, pv); }
  const found = await pool.query<Record<string, any>>(`SELECT * FROM pos.ppob_transactions WHERE ref_id=$1 AND customer_source_id=$2 LIMIT 1`, [refId, sourceId]);
  const row = found.rows[0];
  if (!row) return privateJson({ success: false, error: "PPOB_TRANSACTION_NOT_FOUND" }, 404);
  if (row.payment_status === "paid" && row.provider_status === "success") return privateJson({ success: true, status: "success", data: safePostpaidRecord(row) });
  const providerTransactionId = String(row.inquiry_payload?.providerTransactionId ?? "").trim();
  if (row.inquiry_payload?.status !== "success" || !/^\d+$/.test(providerTransactionId)) return privateJson({ success: false, error: "INVALID_INQUIRY" }, 422);
  const amount = Math.round(Number(row.total_amount || row.price));
  const hold = await pool.query("SELECT pos.wallet_create_hold($1,$2,$3,$4) AS result", [sourceId, refId, amount, `ppob_postpaid_${refId}`]);
  const holdResult = hold.rows[0]?.result;
  if (!holdResult?.ok && !row.wallet_hold_id) return privateJson({ success: false, error: holdResult?.error || "INSUFFICIENT_BALANCE", availableBalance: holdResult?.available_balance }, 422);
  const holdId = row.wallet_hold_id || holdResult?.hold_id;
  await pool.query("UPDATE pos.ppob_transactions SET wallet_hold_id=$1,payment_status='pending',status='1',updated_at=now() WHERE ref_id=$2", [holdId, refId]);
  let result: Record<string, any>;
  try {
    result = await callIakPpob({ action: "payment", kind: "postpaid", service_type: row.service_type, product_code: row.product_code, customer_number: row.customer_number || row.customer_id, ref_id: refId, provider_transaction_id: providerTransactionId });
  } catch {
    return privateJson({ success: true, status: "pending", data: { refId, message: "Provider belum merespons. Saldo masih ditahan sementara." } }, 202);
  }
  if (result.status === "success") {
    await pool.query("SELECT pos.wallet_capture_hold($1,$2)", [holdId, `ppob_postpaid_capture_${refId}`]);
    await pool.query("UPDATE pos.ppob_transactions SET status='0',payment_status='paid',provider_status='success',message=$1,serial_number=$2,updated_at=now() WHERE ref_id=$3", [result.message || "Pembayaran berhasil", result.serialNumber || null, refId]);
    return privateJson({ success: true, status: "success", data: { ...safePostpaidRecord({ ...row, status: "0", payment_status: "paid", provider_status: "success", message: result.message, serial_number: result.serialNumber }) } });
  }
  if (result.status === "failed") {
    await pool.query("SELECT pos.wallet_release_hold($1,$2,$3)", [holdId, `ppob_postpaid_release_${refId}`, result.message || "Pembayaran PPOB gagal"]);
    await pool.query("UPDATE pos.ppob_transactions SET status='2',payment_status='failed',provider_status='failed',message=$1,updated_at=now() WHERE ref_id=$2", [result.message || "Pembayaran PPOB gagal", refId]);
    return privateJson({ success: false, status: "failed", data: { refId, message: result.message || "Pembayaran PPOB gagal" } }, 200);
  }
  return privateJson({ success: true, status: "pending", data: { refId, message: result.message || "Pembayaran sedang diproses" } }, 202);
});

app.post("/api/pay-bridge/ppob/postpaid/status", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { refId?: unknown };
  const refId = typeof body.refId === "string" ? body.refId.trim() : ""; const sourceId = String(session.customer.source_id || "");
  if (!refId || !sourceId) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  const found = await pool.query<Record<string, any>>(`SELECT * FROM pos.ppob_transactions WHERE ref_id=$1 AND customer_source_id=$2 LIMIT 1`, [refId, sourceId]);
  if (!found.rows[0]) return privateJson({ success: false, error: "PPOB_TRANSACTION_NOT_FOUND" }, 404);
  const row = found.rows[0];
  return privateJson({ success: true, status: safePostpaidRecord(row).status, data: safePostpaidRecord(row) });
});

const PPOB_REJECT_TTL_HOURS = 6;
/** Provider (IAK) menolak produk ini baru-baru ini dan belum pernah berhasil sesudahnya: jangan ambil uang QRIS dulu. */
async function ppobRecentlyRejected(productCode: string): Promise<boolean> {
  const r = await pool.query<{ rejected: number; ok: number }>(
    `SELECT count(*) FILTER (WHERE status='2' AND response_code='108')::int AS rejected, count(*) FILTER (WHERE status='0')::int AS ok
     FROM pos.ppob_transactions WHERE product_code=$1 AND COALESCE(payload->>'cleared','false')<>'true' AND created_at > now() - make_interval(hours => $2)`,
    [productCode, PPOB_REJECT_TTL_HOURS],
  ).catch(() => null);
  const row = r?.rows[0];
  return Boolean(row && row.rejected > 0 && row.ok === 0);
}
/** QRIS sudah dibayar tetapi provider menolak: kembalikan dana ke saldo Djiwa Pay (idempoten per ref_id). */
async function refundPaidPpob(record: { ref_id: string; price: number | string; payload: Record<string, unknown> }, sourceId: string): Promise<boolean> {
  const amount = Math.round(Number(record.price));
  if (!sourceId || !Number.isSafeInteger(amount) || amount <= 0) return false;
  try {
    const r = await pool.query<{ result: { ok?: boolean } }>(
      "SELECT pos.wallet_admin_adjust($1,$2,'credit',$3,'ppob-refund',$4) AS result",
      [sourceId, amount, `Pengembalian dana PPOB ${record.ref_id} (provider menolak produk)`, `ppob_refund_${record.ref_id}`],
    );
    if (!r.rows[0]?.result?.ok) return false;
    await pool.query("UPDATE pos.ppob_transactions SET payload = payload || $1::jsonb, updated_at=now() WHERE ref_id=$2", [JSON.stringify({ refunded: true }), record.ref_id]);
    return true;
  } catch (error) { console.error("PPOB refund failed", record.ref_id, error instanceof Error ? error.message : "unknown"); return false; }
}
/** Kode produk yang ditolak penyedia (rc 108) dalam 24 jam terakhir dan belum pernah berhasil: disembunyikan dari katalog. */
app.get("/api/pay-bridge/ppob/blocked", async (c) => {
  const r = await pool.query<{ product_code: string }>(
    `SELECT product_code FROM pos.ppob_transactions WHERE COALESCE(payload->>'cleared','false')<>'true' AND created_at > now() - interval '24 hours' GROUP BY product_code
     HAVING count(*) FILTER (WHERE status='2' AND response_code='108') > 0 AND count(*) FILTER (WHERE status='0') = 0`,
  ).catch(() => null);
  return privateJson({ success: true, codes: (r?.rows ?? []).map((row) => row.product_code) });
});
const PPOB_REFUND_MESSAGE = "Pembayaran QRIS diterima, tetapi penyedia menolak produk ini. Dana Rp{amount} sudah dikembalikan ke saldo Djiwa Pay.";

app.post("/api/pay-bridge/ppob/invoice", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { productCode?: unknown; customerNumber?: unknown };
  const productCode = typeof body.productCode === "string" ? body.productCode.trim() : "";
  const customerNumber = typeof body.customerNumber === "string" ? body.customerNumber.trim() : "";
  const sourceId = String(session.customer.source_id || "");
  const email = String(session.customer.email || "");
  if (!sourceId || !email || !productCode || !/^[0-9]{8,20}$/.test(customerNumber)) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  const iakUrl = "https://api.djiwatentram.web.id/api/ppob/iak/";
  const catalogResponse = await fetch(iakUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "price-list" }) });
  const catalogPayload = await catalogResponse.json().catch(() => ({})) as any;
  const products = catalogPayload?.data?.data?.pricelist;
  const product = Array.isArray(products) ? products.find((item: any) => item?.product_code === productCode && item?.status === "active") : null;
  const amount = Math.round(Number(product?.product_price));
  if (!Number.isSafeInteger(amount) || amount <= 0) return privateJson({ success: false, error: "PRODUCT_UNAVAILABLE" }, 422);
  if (await ppobRecentlyRejected(productCode)) return privateJson({ success: false, error: "Produk ini sedang ditolak penyedia layanan. Coba nominal atau produk lain." }, 422);
  const refId = `ppob_qris_${sourceId.slice(0, 12)}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  await pool.query(
    "INSERT INTO pos.ppob_transactions(ref_id,status,product_code,customer_id,price,message,payload) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [refId, "1", productCode, customerNumber, amount, "Menunggu pembayaran QRIS", JSON.stringify({ source_id: sourceId, payment_status: "pending" })],
  );
  try {
    const invoice = await fetch(MAYAR_PROXY_URL, { method: "POST", headers: { "Content-Type": "application/json", ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}) }, body: JSON.stringify({ action: "create-invoice", name: session.customer.name || "Customer Djiwa", email, mobile: mobileFor(session.customer.phone, customerNumber, MAYAR_DEFAULT_MOBILE), redirectUrl: `${PAY_BRIDGE_ORIGIN}/wallet?ppob=success`, description: `Pembelian PPOB ${productCode}`, items: [{ quantity: 1, rate: amount, description: `PPOB ${productCode} · ${customerNumber}` }], extraData: { ppob: true, ppobRefId: refId, productCode, customerNumber, sourceId } }) });
    const payload = await invoice.json().catch(() => ({})) as any;
    const data = payload?.data || {};
    const link = data.link || data.paymentUrl || data.url;
    if (!invoice.ok || !payload.success || !data.id || !link) { console.error("PPOB QRIS invoice failed", invoice.status, JSON.stringify(payload?.error ?? payload?.message ?? "").slice(0, 200)); throw new Error("INVOICE_FAILED"); }
    const invoiceId = String(data.id);
    await pool.query("UPDATE pos.ppob_transactions SET payload = payload || $1::jsonb, message=$2, updated_at=now() WHERE ref_id=$3", [JSON.stringify({ invoice_id: invoiceId, invoice_url: String(link) }), "Menunggu pembayaran QRIS", refId]);
    return privateJson({ success: true, invoiceId, invoiceUrl: String(link), refId, amount, productCode, customerNumber });
  } catch {
    await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,updated_at=now() WHERE ref_id=$3", ["2", "Invoice QRIS tidak dapat dibuat", refId]).catch(() => undefined);
    return privateJson({ success: false, error: "INVOICE_FAILED" }, 502);
  }
});

app.post("/api/pay-bridge/ppob/status", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { invoiceId?: unknown };
  const invoiceId = typeof body.invoiceId === "string" ? body.invoiceId.trim() : "";
  const sourceId = String(session.customer.source_id || "");
  if (!sourceId || !invoiceId) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  const transaction = await pool.query<{ ref_id: string; status: string; product_code: string; customer_id: string; price: number; message: string | null; serial_number: string | null; payload: Record<string, unknown> }>(
    "SELECT ref_id,status,product_code,customer_id,price,message,serial_number,payload FROM pos.ppob_transactions WHERE payload->>'source_id' = $1 AND payload->>'invoice_id' = $2 ORDER BY created_at DESC LIMIT 1",
    [sourceId, invoiceId],
  );
  const record = transaction.rows[0];
  if (!record) return privateJson({ success: false, error: "PPOB_TRANSACTION_NOT_FOUND" }, 404);
  if (record.status === "0") return privateJson({ success: true, status: "success", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), message: record.message, serialNumber: record.serial_number });
  if (record.status === "2") {
    const paid = record.payload?.payment_status === "paid";
    const refunded = record.payload?.refunded === true || (paid && await refundPaidPpob(record, sourceId));
    const message = paid && refunded ? PPOB_REFUND_MESSAGE.replace("{amount}", Number(record.price).toLocaleString("id-ID")) : record.message || "Transaksi PPOB gagal";
    return privateJson({ success: false, status: "failed", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), refunded: Boolean(paid && refunded), error: message }, 200);
  }
  const invoiceResponse = await fetch(MAYAR_PROXY_URL, { method: "POST", headers: { "Content-Type": "application/json", ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}) }, body: JSON.stringify({ action: "get-invoice-detail", invoiceId }) });
  const invoicePayload = await invoiceResponse.json().catch(() => ({})) as any;
  const invoiceData = invoicePayload?.data || {};
  const paymentStatus = String(invoiceData.status || "").toLowerCase();
  if (!invoiceResponse.ok || !invoicePayload.success) return privateJson({ success: true, status: "pending", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), message: "Status pembayaran belum dapat diperbarui." });
  if (!["paid", "success", "completed"].includes(paymentStatus)) {
    if (["expired", "closed", "cancelled", "canceled", "void"].includes(paymentStatus)) {
      await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,updated_at=now() WHERE ref_id=$3", ["2", `Invoice QRIS ${paymentStatus}`, record.ref_id]);
      return privateJson({ success: false, status: "failed", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), error: `Invoice QRIS ${paymentStatus}` }, 200);
    }
    return privateJson({ success: true, status: "pending", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), message: "Pembayaran QRIS belum terkonfirmasi." });
  }
  const claim = await pool.query(
    "UPDATE pos.ppob_transactions SET payload = payload || $1::jsonb, updated_at=now() WHERE ref_id=$2 AND status='1' AND COALESCE(payload->>'iak_requested','false') <> 'true' RETURNING ref_id",
    [JSON.stringify({ payment_status: "paid", iak_requested: true }), record.ref_id],
  );
  if (claim.rowCount === 0) return privateJson({ success: true, status: "pending", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), message: "Pembayaran sudah diteruskan ke provider." });
  let iakResponse: Response;
  try {
    iakResponse = await fetch("https://api.djiwatentram.web.id/api/ppob/iak/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "top-up", ref_id: record.ref_id, customer_id: record.customer_id, product_code: record.product_code }) });
  } catch {
    await pool.query("UPDATE pos.ppob_transactions SET payload = payload || $1::jsonb, message=$2,updated_at=now() WHERE ref_id=$3", [JSON.stringify({ iak_requested: false }), "Provider PPOB belum dapat dihubungi", record.ref_id]);
    return privateJson({ success: true, status: "pending", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), message: "Provider PPOB belum dapat dihubungi. Coba periksa status lagi." });
  }
  const iakPayload = await iakResponse.json().catch(() => ({})) as any;
  const result = iakPayload?.data?.data ?? iakPayload?.data ?? {};
  const providerStatus = String(result.status ?? "2");
  if (providerStatus === "0") {
    await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,serial_number=$3,response_code=$4,payload = payload || $5::jsonb,updated_at=now() WHERE ref_id=$6", ["0", result.message || "Transaksi PPOB berhasil", result.sn || null, result.rc || null, JSON.stringify({ payment_status: "paid" }), record.ref_id]);
    return privateJson({ success: true, status: "success", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), message: result.message || "Transaksi PPOB berhasil", serialNumber: result.sn || null });
  }
  if (providerStatus === "1") {
    await pool.query("UPDATE pos.ppob_transactions SET message=$1,payload = payload || $2::jsonb,updated_at=now() WHERE ref_id=$3", [result.message || "Transaksi sedang diproses", JSON.stringify({ payment_status: "paid" }), record.ref_id]);
    return privateJson({ success: true, status: "pending", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), message: result.message || "Transaksi sedang diproses" });
  }
  await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,response_code=$3,payload = payload || $4::jsonb,updated_at=now() WHERE ref_id=$5", ["2", result.message || "Transaksi PPOB gagal", result.rc || null, JSON.stringify({ payment_status: "paid" }), record.ref_id]);
  // Hanya penolakan yang pasti (status "2" eksplisit dari provider) yang dikembalikan; respons ambigu dibiarkan agar tidak refund ganda.
  const definitive = result.status !== undefined && String(result.status) === "2";
  const refunded = definitive && await refundPaidPpob(record, sourceId);
  const failMessage = refunded ? PPOB_REFUND_MESSAGE.replace("{amount}", Number(record.price).toLocaleString("id-ID")) : result.message || "Transaksi PPOB gagal";
  return privateJson({ success: false, status: "failed", refId: record.ref_id, productCode: record.product_code, amount: Number(record.price), refunded, error: failMessage }, 200);
});

app.post("/api/pay-bridge/ppob/purchase", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { productCode?: unknown; customerNumber?: unknown };
  const productCode = typeof body.productCode === "string" ? body.productCode.trim() : "";
  const customerNumber = typeof body.customerNumber === "string" ? body.customerNumber.trim() : "";
  const sourceId = String(session.customer.source_id || ""); const email = String(session.customer.email || "");
  if (!sourceId || !email || !productCode || !/^[0-9]{8,20}$/.test(customerNumber)) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  { const pv = await checkPin(pool, sourceId, (body as Record<string, unknown>).pin); if (!pv.ok) return pinResponse(privateJson, pv); }
  const iakUrl = "https://api.djiwatentram.web.id/api/ppob/iak/";
  const catalogResponse = await fetch(iakUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "price-list" }) });
  const catalogPayload = await catalogResponse.json().catch(() => ({})) as any;
  const products = catalogPayload?.data?.data?.pricelist;
  const product = Array.isArray(products) ? products.find((item: any) => item?.product_code === productCode && item?.status === "active") : null;
  const amount = Math.round(Number(product?.product_price));
  if (!Number.isSafeInteger(amount) || amount <= 0) return privateJson({ success: false, error: "PRODUCT_UNAVAILABLE" }, 422);
  const refId = `ppob_${sourceId.slice(0, 12)}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  const key = `ppob_${sourceId}_${crypto.randomUUID()}`;
  const hold = await pool.query("SELECT pos.wallet_create_hold($1,$2,$3,$4) AS result", [sourceId, refId, amount, key]);
  const holdResult = hold.rows[0]?.result;
  if (!holdResult?.ok) return privateJson({ success: false, error: holdResult?.error || "INSUFFICIENT_BALANCE", availableBalance: holdResult?.available_balance }, 422);
  await pool.query("INSERT INTO pos.ppob_transactions(ref_id,status,product_code,customer_id,price,message,payload) VALUES($1,$2,$3,$4,$5,$6,$7)", [refId, "2", productCode, customerNumber, amount, "PPOB diproses", JSON.stringify({ source_id: sourceId, wallet_hold_id: holdResult.hold_id })]);
  try {
    const providerResponse = await fetch(iakUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "top-up", ref_id: refId, customer_id: customerNumber, product_code: productCode }) });
    const provider = await providerResponse.json().catch(() => ({})) as any;
    const result = provider?.data?.data ?? provider?.data ?? {};
    const status = String(result.status ?? "2");
    if (status === "0") {
      await pool.query("SELECT pos.wallet_capture_hold($1,$2)", [holdResult.hold_id, `capture_${refId}`]);
      await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,serial_number=$3,updated_at=now() WHERE ref_id=$4", ["0", result.message || "Transaksi PPOB berhasil", result.sn || null, refId]);
      return privateJson({ success: true, status: "success", refId, productCode, amount, message: result.message || "Transaksi PPOB berhasil", serialNumber: result.sn || null });
    }
    if (status === "1") { await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,updated_at=now() WHERE ref_id=$3", ["1", result.message || "Transaksi sedang diproses", refId]); return privateJson({ success: true, status: "pending", refId, productCode, amount, message: result.message || "Transaksi sedang diproses" }); }
    await pool.query("SELECT pos.wallet_release_hold($1,$2,$3)", [holdResult.hold_id, `release_${refId}`, result.message || "Transaksi PPOB gagal"]);
    await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,response_code=$3,updated_at=now() WHERE ref_id=$4", ["2", result.message || "Transaksi PPOB gagal", result.rc || null, refId]);
    return privateJson({ success: false, status: "failed", refId, error: result.message || "Transaksi PPOB gagal" }, 502);
  } catch (error) {
    await pool.query("SELECT pos.wallet_release_hold($1,$2,$3)", [holdResult.hold_id, `release_${refId}`, "Provider PPOB tidak tersedia"]);
    await pool.query("UPDATE pos.ppob_transactions SET status=$1,message=$2,updated_at=now() WHERE ref_id=$3", ["2", "Provider PPOB tidak tersedia", refId]);
    return privateJson({ success: false, error: "PPOB_PROVIDER_UNAVAILABLE" }, 502);
  }
});
const BRAND_LABELS: Record<string, string> = { djiwatentram: "Djiwa Tentram", "djiwa-tentram": "Djiwa Tentram", ordermieyamin: "Order Mie Yamin", b2b: "B2B" };
const TRAVEL_PURCHASES_URL = process.env.DJIWA_TRAVEL_PURCHASES_URL || "";
const TRAVEL_CALLBACK_SECRET = process.env.DJIWA_TRAVEL_CALLBACK_SECRET || "";

type DirectPayment = { id: string; app: string; title: string; amount: number; created_at: string; payment_method: string; status: string };

// Orders the customer paid straight through the gateway (QRIS/VA/cash). They never move the wallet
// balance, so the ledger has no row for them; wallet-paid orders are excluded because the ledger
// already records those.
async function gatewayPaidOrders(sourceId: string): Promise<DirectPayment[]> {
  const rows = await pool.query(
    `SELECT source_id, order_number, total_amount, created_at, payment_method, brand_slug
       FROM pos.orders
      WHERE customer_source_id = $1 AND status IN ('paid', 'completed') AND payment_method IS DISTINCT FROM 'wallet'
      ORDER BY created_at DESC LIMIT 50`,
    [sourceId],
  );
  return rows.rows.map((row) => {
    const brand = String(row.brand_slug ?? "").trim().toLowerCase();
    const app = BRAND_LABELS[brand] ?? (brand || "Djiwa Tentram");
    return { id: `order-${row.source_id}`, app, title: `Pesanan ${app}${row.order_number ? ` #${row.order_number}` : ""}`, amount: Number(row.total_amount) || 0, created_at: new Date(Number(row.created_at)).toISOString(), payment_method: String(row.payment_method ?? ""), status: "completed" };
  });
}

// Djiwa Travel keeps its own orders on the Travel VPS. Ask it, signed, at view time; a failure only
// hides those rows and never breaks the wallet.
async function travelPurchases(sourceId: string): Promise<DirectPayment[]> {
  if (!TRAVEL_PURCHASES_URL || !TRAVEL_CALLBACK_SECRET) return [];
  try {
    const body = JSON.stringify({ sourceId });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", TRAVEL_CALLBACK_SECRET).update(`${timestamp}.${body}`).digest("hex");
    const response = await fetch(TRAVEL_PURCHASES_URL, { method: "POST", headers: { "content-type": "application/json", "x-djiwa-source": "djiwa-tentram", "x-djiwa-timestamp": timestamp, "x-djiwa-signature": signature }, body, signal: AbortSignal.timeout(4000) });
    if (!response.ok) return [];
    const payload = await response.json() as { purchases?: Array<{ orderId: string; orderCode?: string; title: string; amount: number; paidAt: number; method: string }> };
    return (payload.purchases ?? []).map((item) => ({ id: `travel-${item.orderId}`, app: "Djiwa Travel", title: item.title, amount: Number(item.amount) || 0, created_at: new Date(Number(item.paidAt)).toISOString(), payment_method: String(item.method ?? ""), status: "completed" }));
  } catch {
    return [];
  }
}

/** Biaya transfer dan minimal penarikan ke rekening bank. Biaya dipotong dari nominal yang ditarik. */
const WITHDRAWAL_FEE = Math.max(0, Math.floor(Number(process.env.WITHDRAWAL_FEE ?? "6500")) || 0);
const WITHDRAWAL_MIN = Math.max(10000, Math.floor(Number(process.env.WITHDRAWAL_MIN ?? "100000")) || 100000);
app.post("/api/pay-bridge/wallet", async (c) => {
  const session = await requirePaySession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { action?: unknown; amount?: unknown; invoiceId?: unknown; recipient?: unknown; phone?: unknown; note?: unknown; idempotencyKey?: unknown; bankName?: unknown; accountNumber?: unknown; accountName?: unknown; notificationId?: unknown };
  const action = typeof body.action === "string" ? body.action : "get";
  const sourceId = String(session.customer.source_id || "");
  const email = String(session.customer.email || "");
  if (!sourceId || !email) return privateJson({ success: false, error: "PROFILE_INCOMPLETE" }, 422);
  if (action === "get") {
    const wallet = await pool.query("SELECT * FROM pos.customer_wallets WHERE customer_id = $1 LIMIT 1", [sourceId]);
    const ledger = await pool.query("SELECT * FROM pos.customer_wallet_ledger WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100", [sourceId]);
    const transactions = await pool.query("SELECT * FROM pos.wallet_transactions_for_customer($1, $2, $3)", [sourceId, 100, 0]);
    const [gateway, travel] = await Promise.all([gatewayPaidOrders(sourceId).catch(() => []), travelPurchases(sourceId)]);
    return privateJson({ success: true, wallet: wallet.rows[0] ?? null, ledger: ledger.rows, transactions: transactions.rows, direct_payments: [...gateway, ...travel] });
  }
  if (action === "notifications") {
    const rows = await pool.query(
      `SELECT n.*, r.read_at, r.acknowledged_at
         FROM public.pos_notifications n
         LEFT JOIN public.pos_notification_reads r
           ON r.notification_id = n.id AND r.user_id = $1
        WHERE n.is_active = true
          AND n.target_user_id = $1
          AND n.notification_type IN ('wallet_transfer_sent', 'wallet_transfer_received')
          AND (n.expires_at IS NULL OR n.expires_at > now())
        ORDER BY n.created_at DESC
        LIMIT 100`,
      [sourceId],
    );
    return privateJson({ success: true, notifications: rows.rows.map((row) => ({ ...row, unread: !row.read_at })) });
  }
  if (action === "mark-notification-read") {
    const notificationId = typeof body.notificationId === "string" ? body.notificationId.trim() : "";
    if (!notificationId) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
    const visible = await pool.query("SELECT id FROM public.pos_notifications WHERE id = $1::uuid AND target_user_id = $2 AND is_active = true LIMIT 1", [notificationId, sourceId]);
    if (!visible.rows[0]) return privateJson({ success: false, error: "NOTIFICATION_NOT_FOUND" }, 404);
    await pool.query(
      `INSERT INTO public.pos_notification_reads(notification_id, user_id, read_at)
       VALUES ($1::uuid, $2, now())
       ON CONFLICT (notification_id, user_id) DO UPDATE SET read_at = now()`,
      [notificationId, sourceId],
    );
    return privateJson({ success: true });
  }
  if (action === "mark-all-notifications-read") {
    await pool.query(
      `INSERT INTO public.pos_notification_reads(notification_id, user_id, read_at)
       SELECT n.id, $1, now()
       FROM public.pos_notifications n
       WHERE n.target_user_id = $1 AND n.is_active = true
         AND n.notification_type IN ('wallet_transfer_sent', 'wallet_transfer_received')
       ON CONFLICT (notification_id, user_id) DO UPDATE SET read_at = now()`,
      [sourceId],
    );
    return privateJson({ success: true });
  }
  if (action === "resolve-recipient") {
    const rawPhone = typeof body.phone === "string" ? body.phone : "";
    const phone = rawPhone.replace(/\D/g, "");
    const normalizedPhone = phone.startsWith("0") ? `62${phone.slice(1)}` : phone;
    if (!/^628\d{8,11}$/.test(normalizedPhone)) return privateJson({ success: false, error: "INVALID_PHONE" }, 400);
    const recipientResult = await pool.query<{ name: string | null; phone: string | null }>(
      `WITH customer_phones AS (
         SELECT name, phone,
           CASE
             WHEN regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') LIKE '0%'
               THEN '62' || substring(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') from 2)
             ELSE regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
           END AS normalized_phone
         FROM pos.customers
         WHERE is_active = true
       )
       SELECT name, phone FROM customer_phones
       WHERE normalized_phone = $1
       LIMIT 2`,
      [normalizedPhone],
    );
    if (recipientResult.rows.length > 1) return privateJson({ success: false, error: "RECIPIENT_AMBIGUOUS" }, 409);
    const target = recipientResult.rows[0];
    if (!target) return privateJson({ success: false, error: "RECIPIENT_NOT_FOUND" }, 404);
    return privateJson({ success: true, recipient: { name: target.name || "Customer Djiwa", phone: normalizedPhone } });
  }
  if (action === "transfer" || action === "withdrawal-request") { const pv = await checkPin(pool, sourceId, (body as Record<string, unknown>).pin); if (!pv.ok) return pinResponse(privateJson, pv); }
  if (action === "transfer") {
    const rawPhone = typeof body.phone === "string" ? body.phone : typeof body.recipient === "string" ? body.recipient : "";
    const digits = rawPhone.replace(/\D/g, "");
    const recipient = digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
    const amount = Number(body.amount);
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 120) : "";
    if (!/^628\d{8,11}$/.test(recipient) || !Number.isSafeInteger(amount) || amount < 1000 || amount > 10_000_000) {
      return privateJson({ success: false, error: "INVALID_TRANSFER" }, 400);
    }
    const recipientResult = await pool.query<{ source_id: string; name: string | null }>(
      `WITH customer_phones AS (
         SELECT source_id, name,
           CASE
             WHEN regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') LIKE '0%'
               THEN '62' || substring(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') from 2)
             ELSE regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
           END AS normalized_phone
         FROM pos.customers
         WHERE is_active = true
       )
       SELECT source_id, name FROM customer_phones
       WHERE normalized_phone = $1
       LIMIT 2`,
      [recipient],
    );
    if (recipientResult.rows.length > 1) return privateJson({ success: false, error: "RECIPIENT_AMBIGUOUS" }, 409);
    const target = recipientResult.rows[0];
    if (!target) return privateJson({ success: false, error: "RECIPIENT_NOT_FOUND" }, 404);
    if (target.source_id === sourceId) return privateJson({ success: false, error: "SELF_TRANSFER" }, 400);
    const idempotencyKey = typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 180)
      : `djiwapay-transfer-${sourceId}-${crypto.randomUUID()}`;
    const transfer = await pool.query<{ result: Record<string, unknown> }>(
      "SELECT pos.wallet_transfer($1,$2,$3,$4,$5) AS result",
      [sourceId, target.source_id, amount, idempotencyKey, note || null],
    );
    const result = transfer.rows[0]?.result ?? {};
    if (result.error === "INSUFFICIENT_BALANCE") return privateJson({ success: false, error: "INSUFFICIENT_BALANCE", availableBalance: result.available_balance, required: result.required }, 422);
    return privateJson({ success: true, transfer: result, recipient: { sourceId: target.source_id, name: target.name || "Customer Djiwa" } });
  }
  if (action === "withdrawal-list") {
    const rows = await pool.query(
      `SELECT request_id, amount, fee, net_amount, bank_name, account_number, account_name, status, held, eta_from, eta_to,
              bank_reference, rejection_reason, created_at, processing_at, paid_at, reviewed_at
         FROM pos.customer_wallet_withdrawal_requests WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [sourceId],
    );
    return privateJson({ success: true, rules: { fee: WITHDRAWAL_FEE, min: WITHDRAWAL_MIN, max: 10000000, etaDaysFrom: 3, etaDaysTo: 7 }, requests: rows.rows });
  }
  if (action === "withdrawal-cancel") {
    const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    if (!/^wdr_[0-9a-f]{32}$/.test(requestId)) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
    const own = await pool.query("SELECT 1 FROM pos.customer_wallet_withdrawal_requests WHERE request_id = $1 AND customer_id = $2", [requestId, sourceId]);
    if (!own.rows[0]) return privateJson({ success: false, error: "NOT_FOUND" }, 404);
    const closed = await pool.query<{ result: Record<string, unknown> }>("SELECT pos.wallet_close_withdrawal($1,'cancelled',$2,$3) AS result", [requestId, "Dibatalkan pemilik", `customer:${sourceId}`]);
    const result = closed.rows[0]?.result ?? {};
    if (result.ok !== true) return privateJson({ success: false, error: String(result.error || "REQUEST_FAILED") }, 409);
    return privateJson({ success: true, request: result });
  }
  if (action === "withdrawal-request") {
    const amount = Number(body.amount);
    const bankName = typeof body.bankName === "string" ? body.bankName.trim().slice(0, 80) : "";
    const accountNumber = typeof body.accountNumber === "string" ? body.accountNumber.trim() : "";
    const accountName = typeof body.accountName === "string" ? body.accountName.trim().slice(0, 120) : "";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 120) : "";
    if (!Number.isSafeInteger(amount) || amount < WITHDRAWAL_MIN || amount > 10000000 || amount <= WITHDRAWAL_FEE || bankName.length < 2 || accountName.length < 2 || !/^\d{6,30}$/.test(accountNumber)) {
      return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
    }
    const idempotencyKey = typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 180)
      : `djiwapay-withdrawal-${sourceId}-${crypto.randomUUID()}`;
    try {
      const withdrawal = await pool.query<{ result: Record<string, unknown> }>(
        "SELECT pos.wallet_create_withdrawal_request($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result",
        [sourceId, amount, bankName, accountNumber, accountName, note || null, idempotencyKey, WITHDRAWAL_FEE, WITHDRAWAL_MIN],
      );
      const result = withdrawal.rows[0]?.result ?? {};
      if (result.error === "INSUFFICIENT_BALANCE") return privateJson({ success: false, error: "INSUFFICIENT_BALANCE", availableBalance: result.available_balance, required: result.required }, 422);
      return privateJson({ success: true, request: result, message: "Permintaan penarikan diterima. Saldo ditahan sampai transfer selesai." });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/Wallet customer sedang diblokir/i.test(message)) return privateJson({ success: false, error: "WALLET_BLOCKED" }, 403);
      if (/Nominal withdrawal|Data rekening|idempotency/i.test(message)) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
      console.error("Wallet withdrawal request failed", message);
      return privateJson({ success: false, error: "REQUEST_FAILED" }, 500);
    }
  }
  if (action === "topup-status") {
    const invoiceId = typeof body.invoiceId === "string" ? body.invoiceId.trim() : "";
    if (!invoiceId) return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
    const invoiceResponse = await fetch(MAYAR_PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}) },
      body: JSON.stringify({ action: "get-invoice-detail", invoiceId }),
    });
    const invoicePayload = await invoiceResponse.json().catch(() => ({})) as any;
    const invoiceData = invoicePayload?.data || {};
    const providerStatus = String(invoiceData.status || "").toLowerCase();
    if (!invoiceResponse.ok || !invoicePayload.success) return privateJson({ success: true, status: "pending", message: "Status top up belum dapat diperbarui." });
    if (["expired", "closed", "cancelled", "canceled", "void"].includes(providerStatus)) return privateJson({ success: true, status: "expired", message: `Invoice top up ${providerStatus}.` });
    if (!["paid", "success", "completed"].includes(providerStatus)) return privateJson({ success: true, status: "pending", message: "Pembayaran QRIS belum terkonfirmasi." });
    const wallet = await pool.query("SELECT * FROM pos.customer_wallets WHERE customer_id = $1 LIMIT 1", [sourceId]);
    const ledger = await pool.query("SELECT * FROM pos.customer_wallet_ledger WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100", [sourceId]);
    return privateJson({ success: true, status: "success", wallet: wallet.rows[0] ?? null, ledger: ledger.rows, message: "Top up berhasil terkonfirmasi." });
  }
  if (action !== "topup") return privateJson({ success: false, error: "UNKNOWN_ACTION" }, 400);
  const amount = Number(body.amount);
  if (!Number.isSafeInteger(amount) || amount < 1000) return privateJson({ success: false, error: "INVALID_AMOUNT" }, 400);
  const supabaseUrl = MAYAR_PROXY_URL.replace(/\/functions\/v1\/mayar-proxy\/?$/, "");
  const response = await fetch(`${supabaseUrl}/functions/v1/customer-wallet`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` }, body: JSON.stringify({ action: "topup", sourceId, email, amount, sourceApp: "djiwapay", origin: PAY_BRIDGE_ORIGIN, idempotencyKey: `djiwapay-${sourceId}-${crypto.randomUUID()}` }) });
  const payload = await response.json().catch(() => ({})) as { result?: { invoice_url?: unknown; invoice_id?: unknown; invoiceId?: unknown; id?: unknown }; error?: unknown; message?: unknown };
  if (!response.ok || typeof payload?.result?.invoice_url !== "string") {
    const upstreamMessage = payload?.error && typeof payload.error === "object" && "message" in payload.error
      ? String((payload.error as { message?: unknown }).message || "")
      : typeof payload?.message === "string" ? payload.message : "";
    const safeMessage = /nomor whatsapp|kontak|profil/i.test(upstreamMessage)
      ? "Nomor WhatsApp belum lengkap atau tidak valid. Lengkapi profil lalu coba lagi."
      : /mayar|invoice|pembayaran|top up/i.test(upstreamMessage)
        ? upstreamMessage.slice(0, 240)
        : "Top up gagal disiapkan. Silakan coba lagi.";
    return privateJson({ success: false, error: safeMessage }, 502);
  }
  const invoiceId = payload.result?.invoice_id ?? payload.result?.invoiceId ?? payload.result?.id;
  return privateJson({ success: true, result: { ...payload.result, ...(invoiceId ? { invoice_id: String(invoiceId) } : {}) } });
});

const CUSTOMER_REVIEW_ORDER_STATUSES = new Set(["paid", "completed", "settled"]);

app.post("/api/customer/product-reviews", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session?.user?.id) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { productSourceId?: unknown; orderSourceId?: unknown; rating?: unknown; comment?: unknown };
  const productId = typeof body.productSourceId === "string" ? body.productSourceId.trim() : "";
  const orderId = typeof body.orderSourceId === "string" ? body.orderSourceId.trim() : "";
  const rating = Number(body.rating);
  const comment = typeof body.comment === "string" ? body.comment.trim() : "";
  if (!productId || productId.length > 160 || !orderId || orderId.length > 160 || !Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length > 500) {
    return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const order = await client.query<{ customer_source_id: string | null; status: string | null }>(
      "SELECT customer_source_id, status FROM pos.orders WHERE source_id = $1 FOR SHARE",
      [orderId],
    );
    const eligibleOrder = order.rows[0];
    if (!eligibleOrder || eligibleOrder.customer_source_id !== session.user.id || !CUSTOMER_REVIEW_ORDER_STATUSES.has(String(eligibleOrder.status ?? "").toLowerCase())) {
      await client.query("ROLLBACK");
      return privateJson({ success: false, error: "ORDER_NOT_ELIGIBLE", message: "Review hanya dapat dibuat untuk order milik customer yang sudah selesai atau lunas." }, 403);
    }
    const product = await client.query("SELECT 1 FROM pos.products WHERE source_id = $1 LIMIT 1", [productId]);
    if (!product.rows[0]) {
      await client.query("ROLLBACK");
      return privateJson({ success: false, error: "PRODUCT_NOT_FOUND" }, 404);
    }
    const item = await client.query(
      "SELECT 1 FROM pos.order_items WHERE order_source_id = $1 AND product_source_id = $2 AND quantity > 0 AND (status IS NULL OR status NOT IN ('cancelled', 'canceled')) LIMIT 1",
      [orderId, productId],
    );
    if (!item.rows[0]) {
      await client.query("ROLLBACK");
      return privateJson({ success: false, error: "PRODUCT_NOT_IN_ORDER", message: "Produk tidak terdapat pada order tersebut." }, 403);
    }
    const displayName = String(session.user.name ?? "Customer").trim().split(/\s+/)[0]?.slice(0, 80) || "Customer";
    const inserted = await client.query(
      `INSERT INTO pos.product_reviews (product_source_id, order_source_id, customer_user_id, customer_display_name, rating, comment, status, verified_purchase)
       VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), 'pending', true)
       RETURNING id, product_source_id, rating, comment, customer_display_name, created_at, status`,
      [productId, orderId, session.user.id, displayName, rating, comment],
    );
    await client.query("COMMIT");
    return privateJson({ success: true, review: inserted.rows[0], message: "Ulasan dikirim untuk ditinjau." });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string }).code === "23505") return privateJson({ success: false, error: "DUPLICATE_REVIEW", message: "Produk pada order ini sudah pernah diulas." }, 409);
    console.error("Customer product review write failed", (error as Error).message);
    return privateJson({ success: false, error: "REQUEST_FAILED" }, 500);
  } finally {
    client.release();
  }
});

app.post("/api/customer/product-reviews/report", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session?.user?.id) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { reviewId?: unknown; reason?: unknown };
  const reviewId = typeof body.reviewId === "string" ? body.reviewId.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 240) : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reviewId)) {
    return privateJson({ success: false, error: "INVALID_INPUT" }, 400);
  }
  const review = await pool.query<{ id: string; status: string; customer_user_id: string | null }>(
    "SELECT id, status, customer_user_id FROM pos.product_reviews WHERE id = $1::uuid LIMIT 1",
    [reviewId],
  );
  const row = review.rows[0];
  if (!row || !(row.status === "published" || (row.status === "pending" && row.customer_user_id === session.user.id))) {
    return privateJson({ success: false, error: "REVIEW_NOT_FOUND" }, 404);
  }
  const updated = await pool.query(
    "UPDATE pos.product_reviews SET status = 'reported', moderation_note = $2, moderated_by = $3, moderated_at = now() WHERE id = $1::uuid AND status = $4 RETURNING id",
    [reviewId, reason || "Dilaporkan customer", `customer:${session.user.id}`, row.status],
  );
  if (!updated.rows[0]) return privateJson({ success: false, error: "REVIEW_ALREADY_CHANGED" }, 409);
  return privateJson({ success: true, reviewId, reported: true });
});

function trustedProfileImage(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || !(hostname === "googleusercontent.com" || hostname.endsWith(".googleusercontent.com"))) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const travelWalletPaymentEndpoint = createTravelWalletPaymentEndpoint({
  secret: () => process.env.DJIWA_TRAVEL_WALLET_PAYMENT_SECRET || "",
  resolveCustomerId: async (headers) => {
    const session = await requireCustomerSession(headers);
    return session?.user?.id ?? null;
  },
  isActiveCustomer: async (customerId) => {
    const result = await pool.query(
      "SELECT 1 FROM pos.customers WHERE source_id = $1 AND is_active = true LIMIT 1",
      [customerId],
    );
    return result.rowCount === 1;
  },
  charge: async ({ customerId, orderId, amount }) => {
    const result = await pool.query(
      "SELECT pos.wallet_charge_travel_order($1, $2, $3) AS result",
      [customerId, orderId, amount],
    );
    return result.rows[0]?.result ?? null;
  },
});

app.post("/api/customer/travel-wallet-payment", (c) => travelWalletPaymentEndpoint(c.req.raw));

const travelDomainPaymentEndpoint = createTravelDomainPaymentEndpoint({
  secret: () => process.env.DJIWA_TRAVEL_WALLET_PAYMENT_SECRET || "",
  resolveCustomerId: async (headers) => {
    const session = await requireCustomerSession(headers);
    return session?.user?.id ?? null;
  },
  isActiveCustomer: async (customerId) => {
    const result = await pool.query(
      "SELECT 1 FROM pos.customers WHERE source_id = $1 AND is_active = true LIMIT 1",
      [customerId],
    );
    return result.rowCount === 1;
  },
  charge: async ({ customerId, domainOrderId, amount }) => {
    const result = await pool.query("SELECT pos.wallet_charge_travel_domain($1, $2, $3) AS result", [
      customerId,
      domainOrderId,
      amount,
    ]);
    return result.rows[0]?.result ?? null;
  },
  refund: async ({ domainOrderId }) => {
    const result = await pool.query("SELECT pos.wallet_refund_travel_domain($1) AS result", [domainOrderId]);
    return result.rows[0]?.result ?? null;
  },
});

app.post("/api/customer/travel-domain-payment", (c) => travelDomainPaymentEndpoint(c.req.raw));

const travelResellerPaymentEndpoint = createTravelResellerPaymentEndpoint({
  secret: () => process.env.DJIWA_TRAVEL_WALLET_PAYMENT_SECRET || "",
  isActiveCustomer: async (customerId) => {
    const result = await pool.query("SELECT 1 FROM pos.customers WHERE source_id = $1 AND is_active = true LIMIT 1", [customerId]);
    return result.rowCount === 1;
  },
  charge: async ({ customerId, orderId, amount }) => {
    const result = await pool.query("SELECT pos.wallet_charge_travel_reseller_order($1, $2, $3) AS result", [customerId, orderId, amount]);
    return result.rows[0]?.result ?? null;
  },
  refund: async ({ orderId }) => {
    const result = await pool.query("SELECT pos.wallet_refund_travel_reseller_order($1) AS result", [orderId]);
    return result.rows[0]?.result ?? null;
  },
});

app.post("/api/customer/travel-reseller-payment", (c) => travelResellerPaymentEndpoint(c.req.raw));

app.get("/api/customer/profile", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);

  // Project the identity-bound Google image server-side only. Preserve a manually uploaded portrait.
  const identityImage = trustedProfileImage((session.user as { image?: unknown }).image);
  if (identityImage) {
    await pool.query(
      `UPDATE pos.customers
          SET photo_url = $1, updated_at = now()
        WHERE source_id = $2
          AND NULLIF(BTRIM(photo_url), '') IS NULL`,
      [identityImage, session.user.id],
    );
  }

  const result = await pool.query(
    "SELECT * FROM public.pos_customers_view WHERE source_id = $1 LIMIT 1",
    [session.user.id],
  );
  return privateJson({ success: true, customer: result.rows[0] ?? null });
});


function customerOrderTrackingSelect(whereSql: string) {
  return `
    SELECT o.*,
      COALESCE(groups.groups, '[]'::json) AS "trackingGroups",
      COALESCE(groups.total_groups, 0)::int AS "trackingGroupCount",
      COALESCE(groups.finished_groups, 0)::int AS "trackingFinishedGroupCount",
      COALESCE(est.estimated_ready_at, NULL) AS "estimatedReadyAt",
      CASE WHEN o.status = 'pending'
        AND (lower(COALESCE(o."paymentReceiptKind", '')) = 'gateway_pending'
          OR lower(COALESCE(o."paymentMethod", '')) IN ('mayar', 'qris'))
        THEN to_timestamp(o."createdAt" / 1000.0) + interval '30 minutes'
        ELSE NULL END AS "paymentDeadlineAt",
      sla.sla_started_at AS "slaStartedAt",
      sla.sla_deadline_at AS "slaDeadlineAt",
      (sla.sla_deadline_at IS NOT NULL AND sla.sla_deadline_at < now()
        AND o.status NOT IN ('completed', 'cancelled')
        AND NOT (COALESCE(groups.total_groups, 0) > 0
          AND COALESCE(groups.finished_groups, 0) = COALESCE(groups.total_groups, 0))) AS "isLate",
      CASE WHEN sla.sla_deadline_at IS NOT NULL AND sla.sla_deadline_at < now()
        AND o.status NOT IN ('completed', 'cancelled')
        AND NOT (COALESCE(groups.total_groups, 0) > 0
          AND COALESCE(groups.finished_groups, 0) = COALESCE(groups.total_groups, 0))
        THEN floor(extract(epoch from (now() - sla.sla_deadline_at)) / 60)::int ELSE 0 END AS "lateMinutes",
      CASE
        WHEN o.status = 'cancelled' THEN 'cancelled'
        WHEN o.status NOT IN ('paid', 'completed') THEN 'pending_payment'
        WHEN o.status = 'completed' AND COALESCE(groups.total_groups, 0) = 0 THEN 'completed'
        WHEN COALESCE(groups.total_groups, 0) > 0
          AND COALESCE(groups.finished_groups, 0) = COALESCE(groups.total_groups, 0)
          THEN CASE WHEN lower(COALESCE(o."orderType", '')) IN ('dine_in', 'dine-in', 'dinein')
                    THEN 'ready_for_table' ELSE 'ready_for_pickup' END
        WHEN COALESCE(groups.preparing_groups, 0) > 0 THEN 'preparing'
        ELSE 'received'
      END AS "trackingStatus"
    FROM public.pos_orders o
    LEFT JOIN (
      SELECT order_no,
        json_agg(json_build_object(
          'groupType', group_type,
          'status', status,
          'completedAt', selesai_at,
          'updatedAt', updated_at
        ) ORDER BY group_type) AS groups,
        count(*)::int AS total_groups,
        count(*) FILTER (WHERE status = 'selesai')::int AS finished_groups,
        count(*) FILTER (WHERE status = 'dibuat')::int AS preparing_groups
      FROM pos.order_status
      GROUP BY order_no
    ) groups ON groups.order_no = o."orderNumber"
    LEFT JOIN pos.order_tracking_estimates est
      ON est.order_source_id = o."_id"
    LEFT JOIN LATERAL (
      SELECT
        coalesce(paid.occurred_at, to_timestamp(o."createdAt" / 1000.0)) AS sla_started_at,
        coalesce(paid.occurred_at, to_timestamp(o."createdAt" / 1000.0)) + (coalesce(policy.sla_minutes, 30) * interval '1 minute') AS sla_deadline_at
      FROM (SELECT 1) seed
      LEFT JOIN LATERAL (
        SELECT occurred_at
        FROM pos.order_tracking_events
        WHERE order_source_id = o."_id"
          AND event_type = 'order_lifecycle'
          AND to_status = 'paid'
        ORDER BY occurred_at ASC
        LIMIT 1
      ) paid ON true
      LEFT JOIN LATERAL (
        SELECT sla_minutes
        FROM pos.order_tracking_sla_policies
        WHERE active
          AND (effective_from IS NULL OR effective_from <= now())
          AND (effective_until IS NULL OR effective_until > now())
          AND (order_type = '*' OR order_type = lower(coalesce(o."orderType", '*')))
        ORDER BY (order_type <> '*') DESC, effective_from DESC
        LIMIT 1
      ) policy ON true
    ) sla ON o.status IN ('paid', 'completed')
    ${whereSql}
    ORDER BY o."createdAt" DESC NULLS LAST
    LIMIT 50
  `;
}

app.get("/api/customer/orders", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);

  const result = await pool.query(
    customerOrderTrackingSelect('WHERE o."customerSourceId" = $1'),
    [session.user.id],
  );
  return privateJson({ success: true, orders: result.rows });
});

// Customer Web Push subscriptions are owned by the Better Auth identity.
// The browser never sends a customer_id; it is taken from the verified cookie session.
app.post("/api/customer/push/subscribe", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
    userAgent?: unknown;
  };
  const endpoint = String(body.endpoint ?? "").trim();
  const p256dh = String(body.keys?.p256dh ?? "").trim();
  const authKey = String(body.keys?.auth ?? "").trim();
  if (!endpoint.startsWith("https://") || endpoint.length > 2048 || !p256dh || !authKey) {
    return privateJson({ success: false, error: "INVALID_SUBSCRIPTION" }, 400);
  }
  await pool.query(
    `INSERT INTO public.pos_notification_push_subscriptions
      (endpoint, p256dh, auth, user_id, customer_id, app_scope, user_agent, is_active, last_seen_at, last_error, updated_at)
     VALUES ($1, $2, $3, NULL, $4, 'customer', $5, true, now(), NULL, now())
     ON CONFLICT (endpoint) DO UPDATE SET
       p256dh = EXCLUDED.p256dh,
       auth = EXCLUDED.auth,
       user_id = NULL,
       customer_id = EXCLUDED.customer_id,
       app_scope = 'customer',
       user_agent = EXCLUDED.user_agent,
       is_active = true,
       last_seen_at = now(),
       last_error = NULL,
       updated_at = now()`,
    [endpoint, p256dh, authKey, session.user.id, String(body.userAgent ?? "").slice(0, 1000) || null],
  );
  return privateJson({ success: true });
});

app.post("/api/customer/push/unsubscribe", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { endpoint?: unknown };
  const endpoint = String(body.endpoint ?? "").trim();
  if (!endpoint) return privateJson({ success: false, error: "ENDPOINT_REQUIRED" }, 400);
  await pool.query(
    `UPDATE public.pos_notification_push_subscriptions
        SET is_active = false, updated_at = now()
      WHERE endpoint = $1 AND customer_id = $2 AND app_scope = 'customer'`,
    [endpoint, session.user.id],
  );
  return privateJson({ success: true });
});

app.post("/api/customer/push/status", async (c) => {
  const session = await requireCustomerSession(c.req.raw.headers);
  if (!session) return privateJson({ success: false, error: "UNAUTHORIZED" }, 401);
  const body = await c.req.json().catch(() => ({})) as { endpoint?: unknown };
  const endpoint = String(body.endpoint ?? "").trim();
  if (!endpoint) return privateJson({ success: true, subscribed: false });
  const result = await pool.query(
    `SELECT 1 FROM public.pos_notification_push_subscriptions
      WHERE endpoint = $1 AND customer_id = $2 AND app_scope = 'customer' AND is_active = true
      LIMIT 1`,
    [endpoint, session.user.id],
  );
  return privateJson({ success: true, subscribed: result.rowCount > 0 });
});

app.post("/api/customer/guest-orders", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { orders?: unknown };
  const references = Array.isArray(body.orders)
    ? body.orders.map((value) => {
        const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
        return { orderId: String(item.orderId ?? ""), accessToken: String(item.accessToken ?? "") };
      }).filter((item) => /^order_[a-f0-9]{24}$/.test(item.orderId) && item.accessToken.length >= 20).slice(0, 20)
    : [];
  if (references.length === 0) return privateJson({ success: true, orders: [] });

  const result = await pool.query(
    customerOrderTrackingSelect(`WHERE EXISTS (
      SELECT 1 FROM pos.orders raw
      JOIN json_to_recordset($1::json) AS guest_ref("orderId" text, "accessToken" text)
        ON guest_ref."orderId" = raw.source_id
       AND guest_ref."accessToken" = raw.guest_access_token
      WHERE raw.source_id = o."_id"
    )`),
    [JSON.stringify(references)],
  );
  return privateJson({ success: true, orders: result.rows });
});

const PORT = parseInt(process.env.BETTER_AUTH_PORT || "3001");
console.log(`⚡ Auth server running on http://localhost:${PORT}`);
serve({ fetch: app.fetch, port: PORT });
