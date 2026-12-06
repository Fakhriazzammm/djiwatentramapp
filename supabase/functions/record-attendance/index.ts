import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { computeLatePenalty } from "../_shared/attendance-report.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function fail(code: string, message: string, status = 400) {
  return jsonResponse({ success: false, error: { code, message } }, status);
}

// ─── Time helpers ────────────────────────────────────────────────

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function nowWib(): number {
  return Date.now(); // We'll use UTC epoch ms — shift calc uses WIB offset
}

function currentMinWib(): number {
  const wib = new Date(Date.now() + WIB_OFFSET_MS);
  return wib.getUTCHours() * 60 + wib.getUTCMinutes();
}

function startOfDayWib(ts: number): number {
  const wib = new Date(ts + WIB_OFFSET_MS);
  return new Date(
    Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate(), 0, 0, 0, 0),
  ).getTime() - WIB_OFFSET_MS;
}

function makeDocId(): string {
  const hex = "abcdef0123456789";
  let rnd = "";
  for (let i = 0; i < 20; i++) rnd += hex[Math.floor(Math.random() * 16)];
  return `att_svc_${rnd}`;
}


// Shift terjadwal untuk karyawan hari ini (WIB), dipetakan ke nama shift di konfigurasi.
// Jadwal "PAGI" cocok dengan "Shift Pagi". Dipakai lebih dulu daripada tebakan jam,
// karena shift tumpang tindih (PAGI/MIDDLE/SORE) tidak bisa dibedakan dari jam saja.
function normShiftName(v: string): string {
  return v.toLowerCase().replace(/^shift\s+/, "").trim();
}

async function scheduledShiftName(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  userId: string,
): Promise<string> {
  try {
    const today = new Date(Date.now() + WIB_OFFSET_MS).toISOString().slice(0, 10);
    const { data: rows } = await supabase
      .schema("pos")
      .from("attendance_schedules")
      .select("shift_name,status,start_time")
      .eq("user_id", userId)
      .eq("date", today)
      .in("status", ["scheduled", "confirmed"])
      .order("start_time", { ascending: true });
    if (!rows?.length) return "";
    const { data: settings } = await supabase
      .schema("pos")
      .from("site_settings")
      .select("raw")
      .limit(1)
      .single();
    const schedules =
      ((settings?.raw as Record<string, unknown>)?.shiftSettings as Record<string, unknown>)
        ?.shiftSchedules as Array<Record<string, unknown>> ?? [];
    for (const r of rows as Array<Record<string, unknown>>) {
      const want = normShiftName(String(r.shift_name ?? ""));
      if (!want) continue;
      const hit = schedules.find((x) =>
        normShiftName(String(x.name ?? x.shiftName ?? x.shift_name ?? "")) === want
      );
      if (hit) return String(hit.name ?? hit.shiftName ?? hit.shift_name);
    }
  } catch {
    // tanpa jadwal: pakai deteksi berdasarkan jam
  }
  return "";
}

// ─── Main handler ─────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return fail("METHOD_NOT_ALLOWED", "Method not allowed", 405);
  }

  try {
    const payload = await req.json();
    const {
      userId,
      type,
      source = "api",
      shiftName,
      notes,
      roleName,
    } = payload as {
      userId: string;
      type: "check_in" | "check_out";
      source: string;
      shiftName?: string;
      notes?: string;
      roleName?: string;
    };

    // Absen lewat bot Telegram HRD sudah dinonaktifkan: gunakan Aplikasi Karyawan.
    if (source === "telegram_hrd") {
      return fail("BOT_ATTENDANCE_DISABLED", "Absen lewat bot Telegram sudah tidak digunakan. Buka https://karyawan.djiwatentram.web.id untuk absen.", 410);
    }

    // ── Validation ──────────────────────────────────────────────
    if (!userId || !type) {
      return fail("VALIDATION_ERROR", "userId and type are required");
    }
    if (!["check_in", "check_out"].includes(type)) {
      return fail("VALIDATION_ERROR", "type must be 'check_in' or 'check_out'");
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !supabaseKey) {
      return fail("CONFIG_ERROR", "Supabase not configured", 500);
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const now = nowWib();
    const todayStart = startOfDayWib(now);
    const todayEnd = todayStart + 86400000;

    // ── Sequence validation ────────────────────────────────────
    // Get today's logs for this user
    const { data: todayLogs } = await supabase
      .from("pos_attendance_logs")
      .select("type, timestamp")
      .eq("userId", userId)
      .gte("timestamp", todayStart)
      .lt("timestamp", todayEnd)
      .order("timestamp", { ascending: false })
      .limit(1);

    const lastLog = todayLogs?.[0];

    if (type === "check_in" && lastLog?.type === "check_in") {
      return fail("SEQUENCE_ERROR", "Already checked in. Please check out first before checking in again.");
    }
    if (type === "check_out" && lastLog?.type !== "check_in") {
      return fail("SEQUENCE_ERROR", "Not checked in today. Please check in first.");
    }

    // If check-out, validate minimum 30 minutes
    if (type === "check_out" && lastLog) {
      const checkInTs = Number(lastLog.timestamp ?? 0);
      const elapsed = (now - checkInTs) / 60000;
      if (elapsed < 30) {
        return fail(
          "TOO_EARLY",
          `Minimal 30 menit sejak absen masuk. (${Math.round(elapsed)} menit sejak check-in)`,
        );
      }
      // This check is primarily for bot-based check-outs.
      // Web app closing page may skip this (user has to do opname).
    }

    // ── Auto-detect shift (if not provided, only for check_in) ──
    let finalShiftName = shiftName ?? "";
    if (!finalShiftName && (type === "check_in" || type === "check_out")) {
      finalShiftName = await scheduledShiftName(supabase, userId);
    }
    if (type === "check_in" && !finalShiftName) {
      try {
        const { data: settings } = await supabase
          .schema("pos")
          .from("site_settings")
          .select("raw")
          .limit(1)
          .single();

        const schedules =
          ((settings?.raw as Record<string, unknown>)?.shiftSettings as Record<string, unknown>)
            ?.shiftSchedules as Array<Record<string, unknown>> ?? [];

        const currentMin = currentMinWib();
        const matches: Array<{ name: string; openMin: number }> = [];

        for (const s of schedules) {
          const ot = String(s.openTime ?? s.open_time ?? "");
          const ct = String(s.closeTime ?? s.close_time ?? "");
          const name = String(s.name ?? s.shiftName ?? s.shift_name ?? "");
          if (!ot || !ct || !name) continue;

          const [oh, om] = ot.split(":").map(Number);
          const [ch, cm] = ct.split(":").map(Number);
          if (isNaN(oh) || isNaN(om) || isNaN(ch) || isNaN(cm)) continue;

          const openMin = oh * 60 + om;
          const closeMin = ch * 60 + cm;
          let inWindow = false;

          if (openMin <= closeMin) {
            if (currentMin >= (openMin - 60) && currentMin < closeMin) inWindow = true;
          } else {
            if (currentMin >= openMin || currentMin < closeMin) inWindow = true;
          }
          if (inWindow) matches.push({ name, openMin });
        }

        if (matches.length > 0) {
          matches.sort((a, b) => b.openMin - a.openMin);
          finalShiftName = matches[0].name;
        }
      } catch {
        // ignore
      }
    }

    // ── Close-time validation for check_out ─────────────────
    if (type === "check_out") {
      try {
        // Auto-detect shift for check_out too if not provided
        if (!finalShiftName) {
          const { data: settings } = await supabase
            .schema("pos")
            .from("site_settings")
            .select("raw")
            .limit(1)
            .single();

          const schedules =
            ((settings?.raw as Record<string, unknown>)?.shiftSettings as Record<string, unknown>)
              ?.shiftSchedules as Array<Record<string, unknown>> ?? [];

          const currentMin = currentMinWib();
          const matches: Array<{ name: string; openMin: number; closeMin: number }> = [];

          for (const s of schedules) {
            const ot = String(s.openTime ?? s.open_time ?? "");
            const ct = String(s.closeTime ?? s.close_time ?? "");
            const name = String(s.name ?? s.shiftName ?? s.shift_name ?? "");
            if (!ot || !ct || !name) continue;

            const [oh, om] = ot.split(":").map(Number);
            const [ch, cm] = ct.split(":").map(Number);
            if (isNaN(oh) || isNaN(om) || isNaN(ch) || isNaN(cm)) continue;

            const openMin = oh * 60 + om;
            const closeMin = ch * 60 + cm;

            if (openMin <= closeMin) {
              if (currentMin >= (openMin - 60) && currentMin <= closeMin) matches.push({ name, openMin, closeMin });
            } else {
              if (currentMin >= openMin || currentMin <= closeMin) matches.push({ name, openMin, closeMin });
            }
          }

          if (matches.length > 0) {
            matches.sort((a, b) => b.openMin - a.openMin);
            finalShiftName = matches[0].name;
          }
        }

        // Now validate closeTime
        if (finalShiftName) {
          const { data: settings } = await supabase
            .schema("pos")
            .from("site_settings")
            .select("raw")
            .limit(1)
            .single();

          const schedules =
            ((settings?.raw as Record<string, unknown>)?.shiftSettings as Record<string, unknown>)
              ?.shiftSchedules as Array<Record<string, unknown>> ?? [];

          let openTime = "";
          let closeTime = "";
          for (const s of schedules) {
            const name = String(s.name ?? s.shiftName ?? s.shift_name ?? "");
            if (name.trim().toUpperCase() === finalShiftName.trim().toUpperCase()) {
              openTime = String(s.openTime ?? s.open_time ?? "");
              closeTime = String(s.closeTime ?? s.close_time ?? "");
              break;
            }
          }

          if (closeTime) {
            const [ch, cm] = closeTime.split(":").map(Number);
            if (!isNaN(ch) && !isNaN(cm)) {
              const closeMin = ch * 60 + cm;
              const currentMin = currentMinWib();

              const [openHourText, openMinuteText] = openTime.split(":");
              const openMin = openTime
                ? Number(openHourText ?? "") * 60 + Number(openMinuteText ?? "")
                : -1;
              const isOvernight = openMin >= 0 && openMin > closeMin;
              const beforeClose = isOvernight
                ? currentMin >= openMin || currentMin < closeMin
                : currentMin < closeMin;

              if (beforeClose) {
                const closeHour = String(ch).padStart(2, "0");
                const closeMinStr = String(cm).padStart(2, "0");
                return fail(
                  "BEFORE_CLOSE_TIME",
                  `Absen keluar belum bisa. Shift ${finalShiftName} tutup pukul ${closeHour}.${closeMinStr} WIB. Silakan tunggu sampai jam tutup.`,
                );
              }
            }
          }
        }
      } catch {
        // If validation fails (e.g. no schedules configured), allow
      }
    }

    // ── Denda telat (hanya absen masuk): dicatat di log agar rekap dan slip sama untuk semua jalur (bot, app) ──
    let lateMinutes = 0;
    let penaltyAmount = 0;
    if (type === "check_in" && finalShiftName) {
      try {
        const { data: settings } = await supabase.schema("pos").from("site_settings").select("raw").limit(1).single();
        const schedules = ((settings?.raw as Record<string, unknown>)?.shiftSettings as Record<string, unknown>)?.shiftSchedules as Array<Record<string, unknown>> ?? [];
        const sched = schedules.find((x) => String(x.name ?? x.shiftName ?? x.shift_name ?? "").trim().toUpperCase() === finalShiftName.trim().toUpperCase());
        const ot = String(sched?.openTime ?? sched?.open_time ?? "");
        const ct = String(sched?.closeTime ?? sched?.close_time ?? "");
        if (ot) {
          const pen = await computeLatePenalty(supabase, userId, ot, ct, now);
          lateMinutes = pen.lateMinutes;
          penaltyAmount = pen.penaltyAmount;
        }
      } catch { /* tanpa denda bila gagal */ }
    }

    // ── Write to legacy_mirror ──────────────────────────────────
    const doc: Record<string, unknown> = {
      userId,
      type,
      timestamp: now,
      source: source || "api",
    };
    if (finalShiftName) doc.shiftName = finalShiftName;
    if (roleName) doc.roleName = roleName;
    if (notes) doc.notes = notes;
    if (type === "check_in") { doc.lateMinutes = lateMinutes; doc.penaltyAmount = penaltyAmount; }

    const { error: writeError } = await supabase
      .schema("legacy_mirror")
      .from("documents")
      .insert({
        table_name: "attendance",
        document_id: makeDocId(),
        creation_time: now,
        document: doc,
      });

    if (writeError) {
      console.error("[record-attendance] Write error:", writeError);
      return fail("DB_ERROR", "Failed to record attendance", 500);
    }

    return jsonResponse({
      success: true,
      log: {
        userId,
        type,
        timestamp: now,
        shiftName: finalShiftName,
        source: source || "api",
      },
    });
  } catch (err) {
    console.error("[record-attendance] Error:", err);
    return jsonResponse(
      { success: false, error: { code: "INTERNAL_ERROR", message: String(err) } },
      500,
    );
  }
});
