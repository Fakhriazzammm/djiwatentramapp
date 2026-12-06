import os
import logging
import asyncio
import json
import tempfile
import uuid
import io
from datetime import datetime, timezone, timedelta
import hmac
import hashlib

import httpx
from dotenv import load_dotenv
from telegram import Update, Bot, ReplyKeyboardMarkup, ReplyKeyboardRemove, KeyboardButton, InlineKeyboardButton, InlineKeyboardMarkup, WebAppInfo
from telegram.ext import Application, CommandHandler, ContextTypes, MessageHandler, filters
from telegram.request import HTTPXRequest

load_dotenv()

BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN")
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
# Server-side bot traffic must stay on the local Supabase/Kong path.
# The public hostname resolves back to this VPS and can hairpin-timeout.
SUPABASE_INTERNAL_URL = os.getenv("SUPABASE_INTERNAL_URL", SUPABASE_URL).rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
# Group where attendance notifications are broadcast (overrides yumi-ai-bot behavior)
REPORT_CHAT_ID = int(os.getenv("TELEGRAM_REPORT_CHAT_ID", "-1003991897388"))
CHANNEL_ID = int(os.getenv("BROADCAST_CHANNEL_ID", "-1003534335147"))
ATTENDANCE_HMAC_SECRET = os.getenv("ATTENDANCE_HMAC_SECRET", "")

WIB = timezone(timedelta(hours=7))
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

# ── Supabase helpers ──

def _headers():
    return {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
    }

def _svc_headers():
    return {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
        "Content-Type": "application/json",
    }

async def _fetch(table: str, query: str = "") -> list[dict]:
    url = f"{SUPABASE_INTERNAL_URL}/rest/v1/{table}"
    if query:
        url = f"{url}?{query}"
    async with httpx.AsyncClient() as client:
        r = await client.get(url, headers=_headers(), timeout=15)
        r.raise_for_status()
        return r.json() if isinstance(r.json(), list) else []

async def _post(table: str, payload: dict) -> dict:
    url = f"{SUPABASE_INTERNAL_URL}/rest/v1/{table}"
    async with httpx.AsyncClient() as client:
        r = await client.post(url, json=payload, headers={**_headers(), "Prefer": "return=representation"}, timeout=15)
        r.raise_for_status()
        data = r.json()
        return data[0] if isinstance(data, list) and data else {}

async def _patch(table: str, query: str, payload: dict) -> dict:
    url = f"{SUPABASE_INTERNAL_URL}/rest/v1/{table}?{query}"
    async with httpx.AsyncClient() as client:
        r = await client.patch(url, json=payload, headers={**_headers(), "Prefer": "return=representation"}, timeout=15)
        r.raise_for_status()
        data = r.json()
        return data[0] if isinstance(data, list) and data else {}

async def _post_legacy_mirror(payload: dict) -> dict:
    url = f"{SUPABASE_INTERNAL_URL}/rest/v1/documents"
    headers = {**_svc_headers(), "Accept-Profile": "legacy_mirror", "Content-Profile": "legacy_mirror", "Prefer": "return=representation"}
    async with httpx.AsyncClient() as client:
        r = await client.post(url, json=payload, headers=headers, timeout=15)
        r.raise_for_status()
        data = r.json()
        return data[0] if isinstance(data, list) and data else {}

async def _claim_channel_dm_delivery(channel_id: int, message_id: int, telegram_user_id: int, employee_name: str) -> bool:
    payload = {
        "channel_id": channel_id,
        "channel_message_id": message_id,
        "telegram_user_id": telegram_user_id,
        "employee_name": employee_name,
        "status": "pending",
    }
    try:
        await _post("telegram_channel_dm_deliveries", payload)
        return True
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 409:
            return False
        raise


async def _mark_channel_dm_delivery(channel_id: int, message_id: int, telegram_user_id: int, status: str, dm_message_id: int | None = None, error_message: str | None = None) -> None:
    payload = {"status": status}
    if dm_message_id is not None:
        payload["dm_message_id"] = dm_message_id
        payload["sent_at"] = datetime.now(timezone.utc).isoformat()
    if error_message:
        payload["error_message"] = error_message[:1000]
    await _patch(
        "telegram_channel_dm_deliveries",
        f"channel_id=eq.{channel_id}&channel_message_id=eq.{message_id}&telegram_user_id=eq.{telegram_user_id}",
        payload,
    )


async def handle_channel_post(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    post = update.channel_post
    if not post or post.chat.id != CHANNEL_ID:
        return
    recipients = await _fetch(
        "employee_telegram_links",
        "select=telegram_user_id,employee_name&is_active=eq.true&limit=500",
    )
    sent = 0
    skipped = 0
    failed = 0
    for recipient in recipients:
        telegram_user_id = int(recipient.get("telegram_user_id") or 0)
        if not telegram_user_id:
            continue
        claimed = await _claim_channel_dm_delivery(
            post.chat.id,
            post.message_id,
            telegram_user_id,
            str(recipient.get("employee_name") or "Karyawan"),
        )
        if not claimed:
            skipped += 1
            continue
        try:
            copied = await context.bot.copy_message(
                chat_id=telegram_user_id,
                from_chat_id=post.chat.id,
                message_id=post.message_id,
            )
            await _mark_channel_dm_delivery(
                post.chat.id,
                post.message_id,
                telegram_user_id,
                "sent",
                dm_message_id=copied.message_id,
            )
            sent += 1
        except Exception as exc:
            message = str(exc)
            status = "blocked" if any(token in message.lower() for token in ("blocked", "chat not found", "forbidden")) else "failed"
            try:
                await _mark_channel_dm_delivery(post.chat.id, post.message_id, telegram_user_id, status, error_message=message)
            except Exception:
                logger.exception("Failed to persist channel DM delivery error for %s", telegram_user_id)
            failed += 1
        await asyncio.sleep(0.15)
    logger.info(
        "Channel post relay complete: channel=%s message=%s recipients=%s sent=%s skipped=%s failed=%s",
        post.chat.id,
        post.message_id,
        len(recipients),
        sent,
        skipped,
        failed,
    )


# ── Time helpers ──

def _now_wib() -> datetime:
    return datetime.now(timezone.utc).astimezone(WIB)

def _start_of_day_ms(dt: datetime) -> int:
    return int(datetime(dt.year, dt.month, dt.day, tzinfo=WIB).timestamp() * 1000)

def _format_time_hm(ts_ms) -> str:
    ts = int(float(ts_ms) / 1000) if isinstance(ts_ms, (int, float, str)) else int(ts_ms)
    return datetime.fromtimestamp(ts, tz=WIB).strftime("%H:%M")

def _minutes_to_human(mins: int) -> str:
    h = mins // 60
    m = mins % 60
    if h > 0:
        return f"{h} jam {m} menit"
    return f"{m} menit"

# ── Attendance helpers ──

async def _find_employee_by_telegram(telegram_id: int) -> dict | None:
    rows = await _fetch("employee_telegram_links",
        f"select=employee_user_id,employee_name,is_active"
        f"&telegram_user_id=eq.{telegram_id}"
        f"&is_active=eq.true&limit=1")
    return rows[0] if rows else None

async def _require_employee(update: Update) -> dict | None:
    if not update.effective_user:
        if update.message:
            await update.message.reply_text("❌ Tidak dapat mengidentifikasi user.")
        return None
    emp = await _find_employee_by_telegram(update.effective_user.id)
    if not emp:
        if update.message:
            await update.message.reply_text(
                    "❌ *Kamu belum terdaftar!*\n\n"
                    "Untuk menggunakan bot ini:\n\n"
                    "1️⃣ Buka *profil karyawan* di website\n"
                    "2️⃣ Cari *Kode Registrasi* (contoh: `DT-6MOI`)\n"
                    "3️⃣ Klik tombol **🔑 Daftar / Hubungkan** di bawah\n"
                    "4️⃣ Ketik kode registrasi kamu\n\n"
                    "Atau ketik `/start` untuk panduan lengkap.",
                parse_mode="Markdown",
                reply_markup=_main_keyboard(is_registered=False))
    return emp

async def _has_today_attendance(employee_user_id: str, att_type: str) -> tuple[bool, dict | None]:
    today_start = _start_of_day_ms(_now_wib())
    today_end = today_start + 86400000
    rows = await _fetch("pos_attendance_logs",
        f"select=timestamp,type,shiftName"
        f"&userId=eq.{employee_user_id}"
        f"&type=eq.{att_type}"
        f"&timestamp=gte.{today_start}"
        f"&timestamp=lt.{today_end}"
        f"&order=timestamp.desc&limit=1")
    if rows:
        return True, rows[0]
    return False, None

async def _insert_attendance(employee_user_id: str, att_type: str, notes: str = "",
                              shift_name: str = "", shift_open_time: str = "") -> bool:
    now = int(_now_wib().timestamp() * 1000)
    payload = {
        "userId": employee_user_id,
        "type": att_type,
        "source": "telegram_hrd",
        "notes": notes,
    }
    if shift_name:
        payload["shiftName"] = shift_name
    try:
        url = f"{SUPABASE_INTERNAL_URL}/functions/v1/record-attendance"
        headers = {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            "Content-Type": "application/json",
        }
        async with httpx.AsyncClient() as client:
            r = await client.post(url, json=payload, headers=headers, timeout=15)
            if r.status_code >= 400:
                logger.error("_insert_attendance rejected (%s): %s", r.status_code, r.text[:1000])
            r.raise_for_status()
        # Read-after-write verification: HTTP 2xx alone is not sufficient.
        verify_from = now - 120000
        verify_to = now + 120000
        rows = await _fetch(
            "pos_attendance_logs",
            f"select=userId,type,timestamp,shiftName"
            f"&userId=eq.{employee_user_id}&type=eq.{att_type}"
            f"&timestamp=gte.{verify_from}&timestamp=lte.{verify_to}"
            f"&order=timestamp.desc&limit=1",
        )
        if not rows:
            logger.error("Attendance write returned 2xx but read-after-write found no row for %s", employee_user_id)
            return False
        logger.info("Attendance write verified in DB: user=%s type=%s timestamp=%s", employee_user_id, att_type, rows[0].get("timestamp"))
        return True
    except Exception as e:
        logger.error("_insert_attendance via edge function failed: %s", e)
        return False


async def _notify_attendance_group(emp: dict, att_type: str, now_dt,
                                   shift_name: str = "", notes: str = "") -> bool:
    """Broadcast an attendance event to the [Report] Djiwa Tentram group.

    Format (matches the HR report style):
        🚶‍➡️ Absen Masuk — 08/07 12:43
        👤 Muhamad Taofikurohman • BARISTA
        🕐 12:43 WIB
        📌 Shift Pagi (07:30 - 14:30)
        ⚠️ Terlambat 313 menit
        💰 Potongan shift: Rp36,667

    Includes photo (if any) + late penalty calculation.
    """
    if not REPORT_CHAT_ID:
        logger.error("Attendance report notification skipped: REPORT_CHAT_ID is empty")
        return False

    emp_name = emp.get("employee_name", "Karyawan")
    emp_id = emp.get("employee_user_id", "")
    role_name = ""

    # Fetch role + rate for penalty calculation
    base_shift_rate = 0
    try:
        staff = await _fetch("pos_staff_users",
            f"select=roleName,roleId&_id=eq.{emp_id}&limit=1")
        if staff:
            role_name = staff[0].get("roleName", "")
            role_id = staff[0].get("roleId", "")
            if role_id:
                roles = await _fetch("pos_staff_roles",
                    f"select=raw&_id=eq.{role_id}&limit=1")
                if roles:
                    raw = roles[0].get("raw")
                    if isinstance(raw, dict):
                        base_shift_rate = int(raw.get("baseShiftRate", 0))
    except Exception as e:
        logger.warning("notify role fetch: %s", e)

    date_str = now_dt.strftime("%d/%m")
    time_str = now_dt.strftime("%H:%M")
    icon = "🚶‍➡️" if att_type == "check_in" else "📤"
    label = "Absen Masuk" if att_type == "check_in" else "Absen Keluar"

    lines = [
        f"{icon} {label} — {date_str} {time_str}",
        f"👤 {emp_name}" + (f" • {role_name}" if role_name else ""),
        f"🕐 {time_str} WIB",
    ]

    # Shift schedule + lateness (only meaningful for check-in)
    if att_type == "check_in":
        try:
            ss = await _fetch("pos_site_settings", "select=raw&limit=1")
            schedules = []
            if ss:
                raw = ss[0].get("raw", {})
                if isinstance(raw, dict):
                    schedules = raw.get("shiftSettings", {}).get("shiftSchedules", [])
            if not shift_name and schedules:
                # Auto-detect shift from check-in time
                check_min = now_dt.hour * 60 + now_dt.minute
                matches = []
                for s in schedules:
                    ot = s.get("openTime", "")
                    ct = s.get("closeTime", "")
                    name = s.get("name", s.get("shiftName", ""))
                    if not ot or not ct or not name:
                        continue
                    try:
                        oh, om = int(ot.split(":")[0]), int(ot.split(":")[1])
                        ch, cm = int(ct.split(":")[0]), int(ct.split(":")[1])
                    except (ValueError, IndexError):
                        continue
                    open_min = oh * 60 + om
                    close_min = ch * 60 + cm
                    in_window = False
                    if open_min <= close_min:
                        if (open_min - 60) <= check_min < close_min:
                            in_window = True
                    else:
                        if check_min >= open_min or check_min < close_min:
                            in_window = True
                    if in_window:
                        matches.append({"name": name, "open_min": open_min})
                if matches:
                    matches.sort(key=lambda x: x["open_min"], reverse=True)
                    shift_name = matches[0]["name"]

            if shift_name and schedules:
                sched = next((s for s in schedules
                              if s.get("name") == shift_name or s.get("shiftName") == shift_name), None)
                if sched:
                    open_t = sched.get("openTime", "")
                    close_t = sched.get("closeTime", "")
                    lines.append(f"📌 {shift_name} ({open_t} - {close_t})")

                    # Lateness
                    if open_t and close_t:
                        oh, om = int(open_t.split(":")[0]), int(open_t.split(":")[1])
                        ch, cm = int(close_t.split(":")[0]), int(close_t.split(":")[1])
                        open_min = oh * 60 + om
                        close_min = ch * 60 + cm
                        check_min = now_dt.hour * 60 + now_dt.minute
                        late_mins = check_min - open_min
                        tolerance = 5
                        if late_mins > tolerance:
                            shift_duration = close_min - open_min or 480
                            penalty_mins = late_mins - tolerance
                            lines.append(f"⚠️ Terlambat {late_mins} menit")
                            if base_shift_rate > 0 and shift_duration > 0:
                                denda = int((penalty_mins / shift_duration) * base_shift_rate)
                                lines.append(f"💰 Potongan shift: Rp{denda:,}")
                        else:
                            lines.append("✅ Tepat waktu")
                else:
                    lines.append(f"📌 {shift_name}")
            elif shift_name:
                lines.append(f"📌 {shift_name}")
        except Exception as e:
            logger.warning("notify shift calc: %s", e)

    msg = "\n".join(lines)

    # Photo (if present in notes)
    photo_bytes = None
    if notes:
        import re
        m = re.search(r"foto:\s*(\S+)", notes)
        if m:
            foto_url = m.group(1)
            # Fetch through the VPS-local Supabase route. The public origin may
            # be unreachable from this host even though storage is healthy.
            foto_fetch_url = foto_url.replace(SUPABASE_URL, SUPABASE_INTERNAL_URL, 1)
            try:
                async with httpx.AsyncClient() as client:
                    resp = await client.get(foto_fetch_url, timeout=15)
                    if resp.status_code == 200:
                        photo_bytes = resp.content
            except Exception as e:
                logger.warning("notify photo fetch: %s", e)

    try:
        from telegram import Bot as _Bot
        bot = _Bot(token=BOT_TOKEN)
        if photo_bytes:
            sent = await bot.send_photo(chat_id=REPORT_CHAT_ID, photo=photo_bytes,
                                        caption=msg, parse_mode="Markdown")
        else:
            sent = await bot.send_message(chat_id=REPORT_CHAT_ID, text=msg, parse_mode="Markdown")
        if not sent or not getattr(sent, "message_id", None):
            logger.error("Attendance broadcast returned no message_id for group %s", REPORT_CHAT_ID)
            return False
        logger.info("Attendance broadcast verified: group=%s message_id=%s employee=%s", REPORT_CHAT_ID, sent.message_id, emp_name)
        return True
    except Exception as e:
        logger.exception("attendance group notify failed: %s", e)
        return False


async def _find_shift_at_time(timestamp_ms: int, emp_id: str = "") -> dict:
    """Uses time-based detection from shiftSchedules config (same logic as web app).
    When shifts overlap, picks the one with the LATEST openTime (most recently started).
    This fixes the bug where Shift Pagi (07:30-14:30) was always returned 
    instead of Shift Sore (13:00-21:00) during overlap 13:00-14:30.
    """
    try:
        rows = await _fetch("pos_site_settings", "select=raw&limit=1")
        if not rows:
            return {}
        raw = rows[0].get("raw", {})
        if not isinstance(raw, dict):
            return {}
        ss = raw.get("shiftSettings", {})
        if not isinstance(ss, dict):
            return {}
        schedules = ss.get("shiftSchedules", [])
        if not isinstance(schedules, list) or not schedules:
            return {}

        now = datetime.fromtimestamp(timestamp_ms / 1000, tz=WIB)
        current_minutes = now.hour * 60 + now.minute

        # Shift terjadwal hari ini lebih dulu (PAGI/MIDDLE/SORE tumpang tindih, jam saja ambigu).
        if emp_id:
            try:
                sched_rows = await _fetch(
                    "pos_attendance_schedules",
                    f"select=shiftName,startTime&userId=eq.{emp_id}&date=eq.{now.strftime('%Y-%m-%d')}"
                    "&status=in.(scheduled,confirmed)&order=startTime.asc",
                )
                def _norm(v: str) -> str:
                    v = (v or "").lower().strip()
                    return v[6:].strip() if v.startswith("shift ") else v
                for row in sched_rows:
                    want = _norm(row.get("shiftName", ""))
                    for s in schedules:
                        cfg = s.get("name", s.get("shiftName", ""))
                        if want and _norm(cfg) == want:
                            return {"shift_name": cfg}
            except Exception as e:
                logger.warning("scheduled shift lookup failed: %s", e)

        matches: list[dict] = []
        for s in schedules:
            ot = s.get("openTime", "")
            ct = s.get("closeTime", "")
            name = s.get("name", s.get("shiftName", ""))
            if not ot or not ct or not name:
                continue
            try:
                oh, om = int(ot.split(":")[0]), int(ot.split(":")[1])
                ch, cm = int(ct.split(":")[0]), int(ct.split(":")[1])
            except (ValueError, IndexError):
                continue
            open_min = oh * 60 + om
            close_min = ch * 60 + cm

            in_window = False
            if open_min <= close_min:
                if current_minutes >= (open_min - 60) and current_minutes < close_min:
                    in_window = True
            else:
                # Overnight shift (e.g., 21:00 - 05:00)
                if current_minutes >= open_min or current_minutes < close_min:
                    in_window = True

            if in_window:
                matches.append({"shift_name": name, "open_min": open_min})

        if matches:
            # When multiple shifts match (overlap), pick the latest-starting one
            matches.sort(key=lambda x: x["open_min"], reverse=True)
            return {"shift_name": matches[0]["shift_name"]}

        # No current shift matches → pick closest upcoming
        closest = None
        min_delta = 9999
        for s in schedules:
            ot = s.get("openTime", "")
            name = s.get("name", s.get("shiftName", ""))
            if not ot or not name:
                continue
            try:
                oh, om = int(ot.split(":")[0]), int(ot.split(":")[1])
            except (ValueError, IndexError):
                continue
            open_min = oh * 60 + om
            delta = open_min - current_minutes
            if delta < 0:
                delta += 1440
            if delta < min_delta:
                min_delta = delta
                closest = {"shift_name": name}

        return closest or {}

    except Exception as e:
        logger.warning("find_shift_at_time failed: %s", e)
    return {}

# ── Keyboard helpers ──

def _main_keyboard(is_registered: bool = True) -> ReplyKeyboardMarkup:
    if is_registered:
        return ReplyKeyboardMarkup(
            [["📱 Buka Aplikasi Karyawan"], ["📋 Status Saya", "📊 Rekap Bulanan"], ["📅 Jadwal Saya"]],
            resize_keyboard=True,
        )
    return ReplyKeyboardMarkup(
        [["🔑 Daftar / Hubungkan"]],
        resize_keyboard=True,
    )


KARYAWAN_APP_URL = "https://karyawan.djiwatentram.web.id"

ABSEN_MOVED_TEXT = (
    "📱 *Absen sekarang lewat Aplikasi Karyawan*\n\n"
    "Absen masuk & keluar lewat bot ini sudah *tidak bisa dipakai lagi*.\n"
    "Pakai web app agar lokasi, wajah/PIN, dan laporan ke grup tercatat otomatis.\n\n"
    "*Cara absen masuk:*\n"
    "1️⃣ Buka " + KARYAWAN_APP_URL + "\n"
    "2️⃣ Masuk (nama + PIN, atau Google)\n"
    "3️⃣ Ketuk tombol hijau di tengah bawah\n"
    "4️⃣ Izinkan lokasi → pastikan di area toko\n"
    "5️⃣ Verifikasi wajah atau PIN → selesai ✅\n\n"
    "*Cara absen keluar:*\n"
    "Ketuk tombol merah di tengah → isi closing shift → verifikasi → selesai.\n\n"
    "Pertama kali? Aplikasi akan menampilkan panduan langkah demi langkah."
)

async def _absen_moved(update: Update):
    """Absen lewat bot dinonaktifkan: arahkan ke Aplikasi Karyawan."""
    if not update.message:
        return
    await update.message.reply_text(
        ABSEN_MOVED_TEXT,
        parse_mode="Markdown",
        disable_web_page_preview=True,
        reply_markup=InlineKeyboardMarkup([[InlineKeyboardButton("📱 Buka Aplikasi Karyawan", url=KARYAWAN_APP_URL)]]),
    )

def _location_keyboard() -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        [[KeyboardButton("📍 Kirim Lokasi", request_location=True)]],
        resize_keyboard=True,
        one_time_keyboard=False,
        is_persistent=True,
        input_field_placeholder="Tekan 📍 Kirim Lokasi",
    )

async def cmd_employee_app(update: Update, context: ContextTypes.DEFAULT_TYPE):
    emp = await _require_employee(update)
    if not emp or not update.message:
        return
    emp_id = str(emp.get("employee_user_id") or "")
    if not emp_id:
        await update.message.reply_text("❌ Identitas karyawan belum lengkap. Hubungi admin.", reply_markup=_main_keyboard())
        return
    ts = int(_now_wib().timestamp() * 1000)
    sig = hmac.new(
        ATTENDANCE_HMAC_SECRET.encode(),
        f"{emp_id}:{ts}".encode(),
        hashlib.sha256,
    ).hexdigest()
    mini_url = (
        "https://karyawan.djiwatentram.web.id/absen-keluar-mini"
        f"?uid={emp_id}&t={ts}&sig={sig}&mode=home"
    )
    try:
        await update.message.reply_text(
            "📱 Buka Aplikasi Karyawan untuk mengakses jadwal, absensi, izin, notifikasi, profil, dan payroll.",
            reply_markup=InlineKeyboardMarkup([[
                InlineKeyboardButton("📱 Buka Aplikasi Karyawan", web_app=WebAppInfo(url=mini_url)),
            ]]),
        )
    except Exception:
        logger.exception("Failed opening employee workspace Mini App for %s", emp_id)
        await update.message.reply_text(
            "⚠️ Aplikasi Karyawan belum bisa dibuka. Silakan coba lagi.",
            reply_markup=_main_keyboard(),
        )


# ── State machine untuk flow clockin ──
_user_states: dict[int, dict] = {}

def _set_state(telegram_id: int, state: str, **data):
    _user_states[telegram_id] = {"state": state, **data}

def _get_state(telegram_id: int) -> dict | None:
    return _user_states.get(telegram_id)

def _clear_state(telegram_id: int):
    _user_states.pop(telegram_id, None)

# ── Haversine distance ──
import math
def _haversine_km(lat1, lon1, lat2, lon2):
    R = 6371
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat/2)**2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon/2)**2
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))
    return R * c

async def _get_attendance_radius() -> tuple[float, float, float] | None:
    """Return (lat, lng, radius_m) from site settings, or None."""
    try:
        url = f"{SUPABASE_INTERNAL_URL}/rest/v1/site_settings?select=raw&limit=1"
        headers = _headers()
        headers["Accept-Profile"] = "pos"
        async with httpx.AsyncClient() as client:
            r = await client.get(url, headers=headers, timeout=15)
            r.raise_for_status()
            rows = r.json()
        if rows:
            raw = rows[0].get("raw", {})
            lat = raw.get("attendanceLat")
            lng = raw.get("attendanceLng")
            radius = raw.get("attendanceRadius", 100)
            if lat and lng:
                return (float(lat), float(lng), float(radius))
    except Exception as e:
        logger.warning("get_attendance_radius failed: %s", e)
    return None

async def _upload_photo_to_storage(employee_id: str, photo_bytes: bytes) -> str | None:
    """Upload photo ke Supabase storage, return public URL or None."""
    try:
        ext = "jpg"
        object_name = f"attendance/{employee_id}/{int(_now_wib().timestamp() * 1000)}.{ext}"
        url = f"{SUPABASE_INTERNAL_URL}/storage/v1/object/attendance-photos/{object_name}"
        headers = {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            "Content-Type": "image/jpeg",
        }
        async with httpx.AsyncClient() as client:
            r = await client.post(url, content=photo_bytes, headers=headers, timeout=30)
            if r.status_code in (200, 201):
                return f"{SUPABASE_URL}/storage/v1/object/public/attendance-photos/{object_name}"
            logger.warning("upload_photo failed: %d %s", r.status_code, r.text[:200])
    except Exception as e:
        logger.error("upload_photo error: %s", e)
    return None

# ── Command Handlers ──

async def cmd_start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Handle /start onboarding and deep-link attendance actions."""
    # Telegram deep-link `?start=checkin|checkout` arrives here as context.args.
    # Dispatch it to the same verified location/photo flow as the reply keyboard;
    # otherwise the Mini App only opens the generic welcome message.
    tg_id = update.effective_user.id if update.effective_user else 0
    if tg_id:
        # /start is a safe reset point for an interrupted location/photo flow.
        _clear_state(tg_id)
    action = (context.args[0].strip().lower() if context.args else "")
    if action == "checkin":
        await cmd_clockin(update, context)
        return
    if action == "checkout":
        await cmd_clockout(update, context)
        return

    # Cek apakah user sudah terdaftar
    emp = None
    if update.effective_user:
        emp = await _find_employee_by_telegram(update.effective_user.id)

    if emp:
        # ── Registered user ──
        name = emp.get("employee_name", "Karyawan")
        await update.message.reply_text(
            f"👋 *Selamat datang kembali, {name}!*\n\n"
            f"📱 *Absen masuk & keluar sekarang lewat Aplikasi Karyawan:*\n{KARYAWAN_APP_URL}\n"
            f"Bot ini tidak lagi dipakai untuk absen.\n\n"
            f"📌 *Tombol yang tersedia:*\n"
            f"📋 *Status Saya* — Cek absensi hari ini\n"
            f"📊 *Log Hari Ini* — Detail absensi, denda & bonus",
            parse_mode="Markdown",
            reply_markup=_main_keyboard())
    else:
        # ── New user: onboarding ──
        await update.message.reply_text(
            "👋 *Selamat datang di Yumi HRD Bot!*\n\n"
            "Bot ini membantu kamu **absen kerja** via Telegram dengan mudah.\n\n"
            "━━━ *LANGKAH 1 — Dapatkan Kode* ━━━\n"
            "🔑 Buka *profil karyawan* di website\n"
            "   Cari bagian *\"Kode Registrasi\"* (contoh: `DT-6MOI`)\n\n"
            "━━━ *LANGKAH 2 — Daftarkan Akun* ━━━\n"
            "📝 Klik tombol **🔑 Daftar / Hubungkan** di bawah\n"
            "   Lalu ketik kode registrasi kamu\n\n"
            "━━━ *LANGKAH 3 — Mulai Absen* ━━━\n"
            "✅ Setelah terdaftar, kamu bisa langsung:\n"
            "   • 📋 Cek status, jadwal, dan rekap\n"
            "   • 📱 Absen masuk/keluar dilakukan di Aplikasi Karyawan\n\n"
            "💡 *Tips:* Kode unik hanya kamu yang punya — jangan bagikan ke orang lain!",
            parse_mode="Markdown",
            reply_markup=_main_keyboard(is_registered=False))

async def cmd_help(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        "📖 *Bantuan Yumi HRD Bot*\n\n"
        "1️⃣ *Daftar*\n"
        "   Klik tombol 🔑 Daftar / Hubungkan lalu ketik kode.\n"
        "   Kode ada di profil karyawan website.\n\n"
        "2️⃣ *Absen Masuk & Keluar*\n"
        "   Sudah pindah ke Aplikasi Karyawan: " + KARYAWAN_APP_URL + "\n"
        "   Ketuk tombol di tengah bawah, ikuti langkahnya.\n\n"
        "4️⃣ *Cek Status*\n"
        "   Tekan tombol 📋 Status Saya\n\n"
        "5️⃣ *Rekap Bulanan*\n"
        "   Tekan tombol 📊 Rekap Bulanan — Lihat detail denda & bonus\n\n"
        "❓ Ada masalah? Hubungi admin.",
        parse_mode="Markdown",
        reply_markup=_main_keyboard())

async def cmd_daftar(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Handle /daftar slash command (backward compat) or button press."""
    if not context.args:
        # Button press or /daftar without args → enter registration flow
        tg_id = update.effective_user.id if update.effective_user else 0
        if not tg_id:
            await update.message.reply_text("❌ Tidak dapat mengidentifikasi user.")
            return

        # Cek apakah sudah terdaftar
        existing = await _find_employee_by_telegram(tg_id)
        if existing:
            await update.message.reply_text(
                f"✅ Kamu sudah terdaftar sebagai *{existing.get('employee_name','')}*.\n"
                f"Gunakan tombol di bawah untuk absen.",
                parse_mode="Markdown",
                reply_markup=_main_keyboard(True))
            return

        _set_state(tg_id, "awaiting_registration")
        await update.message.reply_text(
            "🔑 *Hubungkan Akun Telegram*\n\n"
            "Ketikkan *kode registrasi* kamu yang ada di halaman profil website.\n\n"
            "Contoh: `DT-6MOI`\n\n"
            "Ketik /batal untuk membatalkan.",
            parse_mode="Markdown")
        return

    # With args — original /daftar KODE logic
    code = context.args[0].strip().upper()
    telegram_id = update.effective_user.id if update.effective_user else 0
    if not telegram_id:
        await update.message.reply_text("❌ Tidak dapat mengidentifikasi user.")
        return

    staff = await _fetch("pos_staff_users",
        f"select=_id,name,\"roleName\",telegram_code&isActive=eq.true&telegram_code=eq.{code}&limit=1")
    if not staff:
        await update.message.reply_text(
            f"❌ Kode \"{code}\" tidak valid.\n"
            "Periksa kembali kode registrasi di profil kamu.")
        return

    emp = staff[0]
    emp_id = emp.get("_id")
    emp_name = emp.get("name", "")
    emp_role = emp.get("roleName", "")
    emp_code = emp.get("telegram_code", "")

    existing = await _fetch("employee_telegram_links",
        f"select=_id&employee_user_id=eq.{emp_id}&limit=1")
    if existing:
        await update.message.reply_text(
            f"⚠️ Akun {emp_name} sudah terdaftar di Telegram.\n"
            "Hubungi admin jika ingin mengganti akun Telegram.")
        return

    existing_tg = await _fetch("employee_telegram_links",
        f"select=_id&telegram_user_id=eq.{telegram_id}&limit=1")
    if existing_tg:
        await update.message.reply_text(
            "⚠️ Akun Telegram ini sudah terdaftar dengan karyawan lain.")
        return

    now = int(_now_wib().timestamp() * 1000)
    try:
        await _post("employee_telegram_links", {
            "telegram_user_id": telegram_id,
            "employee_user_id": emp_id,
            "employee_name": emp_name,
            "registered_at": now,
            "is_active": True,
        })
    except Exception as e:
        logger.error("daftar failed: %s", e)
        await update.message.reply_text("❌ Gagal mendaftar. Coba lagi.")
        return

    await update.message.reply_text(
        f"✅ *Registrasi Berhasil!*\n\n"
        f"👤 *{emp_name}*\n"
        f"📌 *{emp_role}*\n"
        f"🔑 Kode: {emp_code}\n\n"
        f"✅ *Langkah Selanjutnya:*\n"
        f"📱 Absen masuk & keluar dilakukan di *Aplikasi Karyawan*:\n{KARYAWAN_APP_URL}\n\n"
        f"📌 Tombol yang tersedia:\n"
        f"   • 📋 Status Saya — Cek absensi hari ini\n"
        f"   • 📊 Rekap Bulanan — Rekap absensi bulan ini, denda & bonus, estimasi gaji\n\n"
        f"Selamat bekerja! 🎯",
        parse_mode="Markdown",
        reply_markup=_main_keyboard())

async def cmd_clockin(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await _absen_moved(update)
    return
    # --- jalur lama (dinonaktifkan) ---
    emp = await _require_employee(update)
    if not emp:
        return
    emp_id = emp["employee_user_id"]
    emp_name = emp["employee_name"]

    # Cek apakah masih dalam keadaan "check_in" (belum check_out)
    today_start = _start_of_day_ms(_now_wib())
    today_end = today_start + 86400000
    today_logs = await _fetch("pos_attendance_logs",
        f"select=type,timestamp"
        f"&userId=eq.{emp_id}"
        f"&timestamp=gte.{today_start}"
        f"&timestamp=lt.{today_end}"
        f"&order=timestamp.desc&limit=5")
    last_log = today_logs[0] if today_logs else None
    if last_log and last_log.get("type") == "check_in":
        ts = int(float(last_log.get("timestamp", 0)))
        t = _format_time_hm(ts) if ts else "?"
        await update.message.reply_text(
            f"⚠️ *{emp_name}*, kamu masih dalam status *Absen Masuk* jam {t} WIB.\n\n"
            f"Gunakan tombol 📤 Absen Keluar dulu sebelum absen masuk lagi.",
            parse_mode="Markdown",
            reply_markup=_main_keyboard())
        return

    # Step 1: Minta lokasi
    tg_id = update.effective_user.id if update.effective_user else 0
    _set_state(tg_id, "awaiting_location", emp=emp, intent="check_in")
    await update.message.reply_text(
        f"📍 *Langkah 1/2 — Kirim Lokasi*\n\n"
        f"Halo *{emp_name}*! Sebelum absen masuk, kirim lokasi kamu untuk verifikasi.\n\n"
        f"Tekan tombol **📍 Kirim Lokasi** di bawah.",
        parse_mode="Markdown",
        reply_markup=_location_keyboard())

async def cmd_clockout(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await _absen_moved(update)
    return
    # --- jalur lama (dinonaktifkan) ---
    emp = await _require_employee(update)
    if not emp:
        return
    emp_id = emp["employee_user_id"]
    emp_name = emp["employee_name"]
    if not update.message:
        return

    # Semua karyawan menyelesaikan closing melalui Mini App. BAR/KITCHEN
    # mendapat Stock Opname + Kebersihan, role lain mendapat Kebersihan.
    # PTB membutuhkan WebAppInfo object; mengirim URL string membuat helper
    # melempar exception dan sebelumnya diam-diam jatuh ke flow checkout lama.
    ts = int(_now_wib().timestamp() * 1000)
    sig = hmac.new(
        ATTENDANCE_HMAC_SECRET.encode(),
        f"{emp_id}:{ts}".encode(),
        hashlib.sha256,
    ).hexdigest()
    mini_url = (
        f"https://karyawan.djiwatentram.web.id/absen-keluar-mini"
        f"?uid={emp_id}&t={ts}&sig={sig}&mode=closing"
    )
    try:
        await update.message.reply_text(
            "🔄 Silakan buka form Absen Keluar melalui tombol di bawah.",
            reply_markup=InlineKeyboardMarkup([[
                InlineKeyboardButton(
                    "📋 Buka Form Absen Keluar",
                    web_app=WebAppInfo(url=mini_url),
                ),
            ]]),
        )
        logger.info("Opening checkout Mini App for %s (%s)", emp_name, emp_id)
        return
    except Exception:
        logger.exception("Failed opening checkout Mini App for %s", emp_id)
        await update.message.reply_text(
            "⚠️ Mini App sedang gagal dibuka. Silakan tekan Absen Keluar lagi beberapa saat lagi.",
            reply_markup=_main_keyboard(),
        )
        return

    exists_in, log_in = await _has_today_attendance(emp_id, "check_in")
    if not exists_in:
        await update.message.reply_text(
            f"⚠️ *{emp_name}*, kamu belum absen masuk hari ini.\n\n"
            f"Tekan tombol ✅ Absen Masuk untuk absen masuk.",
            parse_mode="Markdown",
            reply_markup=_main_keyboard())
        return

    exists_out, _ = await _has_today_attendance(emp_id, "check_out")
    if exists_out:
        await update.message.reply_text(
            f"⚠️ *{emp_name}*, kamu sudah absen keluar hari ini.",
            parse_mode="Markdown",
            reply_markup=_main_keyboard())
        return

    if not log_in:
        await update.message.reply_text(
            f"⚠️ *{emp_name}*, data absen masuk hari ini belum terbaca. Coba lagi beberapa detik.",
            parse_mode="Markdown",
            reply_markup=_main_keyboard(),
        )
        return

    check_in_ts = int(float(log_in.get("timestamp", 0)))
    now_ms = int(_now_wib().timestamp() * 1000)
    elapsed = (now_ms - check_in_ts) // 60000
    if elapsed < 30:
        await update.message.reply_text(
            f"⏳ Minimal 30 menit sejak absen masuk. ({elapsed} menit sejak check-in)\n"
            "Coba lagi nanti.",
            reply_markup=_main_keyboard())
        return

    # Checkout must use the shift recorded at check-in. Detecting the shift
    # from the current clock is wrong when a morning shift checks out after
    # the afternoon shift window has opened.
    check_in_shift = str(log_in.get("shiftName") or "")
    ok = await _insert_attendance(emp_id, "check_out",
                                   notes="Absen via Telegram HRD",
                                   shift_name=check_in_shift)
    if not ok:
        await update.message.reply_text("❌ Gagal absen keluar. Coba lagi.",
            reply_markup=_main_keyboard())
        return

    # Broadcast to report group
    now_dt = _now_wib()
    await _notify_attendance_group(emp, "check_out", now_dt)

    duration_min = (now_ms - check_in_ts) // 60000
    now = _now_wib()
    date_str = now.strftime("%d/%m")
    time_str = now.strftime("%H:%M")
    await update.message.reply_text(
        f"✅ *Absen Keluar — {date_str} {time_str}*\n\n"
        f"👤 *{emp_name}*\n"
        f"🕐 {time_str} WIB\n"
        f"⏱️ Durasi: {_minutes_to_human(duration_min)}\n\n"
        f"Shift selesai! Selamat istirahat 🎉",
        parse_mode="Markdown",
        reply_markup=_main_keyboard())

    # Personal order recap
    if update.effective_user:
        try:
            await _send_order_recap(context.bot, update.effective_user.id, emp_name)
        except Exception:
            pass

async def cmd_status(update: Update, context: ContextTypes.DEFAULT_TYPE):
    emp = await _require_employee(update)
    if not emp:
        return
    emp_id = emp["employee_user_id"]
    emp_name = emp["employee_name"]

    staff_rows = await _fetch("pos_staff_users",
        f"select=name,\"roleName\"&_id=eq.{emp_id}&limit=1")
    role = staff_rows[0].get("roleName", "") if staff_rows else ""
    role_line = f" • {role}" if role else ""

    today_start = _start_of_day_ms(_now_wib())
    today_end = today_start + 86400000
    logs = await _fetch("pos_attendance_logs",
        f"select=type,timestamp"
        f"&userId=eq.{emp_id}"
        f"&timestamp=gte.{today_start}"
        f"&timestamp=lt.{today_end}"
        f"&order=timestamp.asc&limit=10")

    now = _now_wib()
    date_str = now.strftime("%d/%m/%Y")
    lines = [f"📋 *Status Absensi — {date_str}*",
             "────────────────────",
             f"👤 *{emp_name}*{role_line}", ""]

    check_in_ts = None
    check_out_ts = None
    for log in logs:
        if log.get("type") == "check_in":
            check_in_ts = int(float(log.get("timestamp", 0)))
        elif log.get("type") == "check_out":
            check_out_ts = int(float(log.get("timestamp", 0)))

    if not check_in_ts:
        lines.extend(["⏳ *Belum absen masuk*", "", "Tekan tombol ✅ Absen Masuk untuk absen masuk."])
        await update.message.reply_text("\n".join(lines), parse_mode="Markdown", reply_markup=_main_keyboard())
        return

    lines.append(f"✅ Absen Masuk: *{_format_time_hm(check_in_ts)} WIB*")
    if check_out_ts:
        lines.append(f"✅ Absen Keluar: *{_format_time_hm(check_out_ts)} WIB*")
        dur = (check_out_ts - check_in_ts) // 60000
        lines.append(f"⏱️ Durasi: *{_minutes_to_human(dur)}*")
        lines.extend(["", "Shift selesai! 🎉"])
    else:
        now_ms = int(_now_wib().timestamp() * 1000)
        dur = (now_ms - check_in_ts) // 60000
        lines.append(f"⏳ Absen Keluar: *Belum*")
        lines.append(f"⏱️ Durasi: *{_minutes_to_human(dur)}* (berjalan)")
        lines.extend(["", "Tekan tombol 📤 Absen Keluar untuk absen keluar."])

    await update.message.reply_text("\n".join(lines), parse_mode="Markdown", reply_markup=_main_keyboard())

# ── Rekap Bulanan (denda & bonus) ──

async def cmd_mylog(update: Update, context: ContextTypes.DEFAULT_TYPE):
    emp = await _require_employee(update)
    if not emp:
        return
    emp_id = emp["employee_user_id"]
    emp_name = emp["employee_name"]

    # ── 1) Dapatkan role, bonus config, & payroll rates ──
    role_name = ""
    bonus_amount = 0
    bonus_basis = "shift"
    bonus_tiers_raw = []
    base_shift_rate = 0
    daily_allowance = 0
    monthly_fixed_salary = 0
    overtime_rate = 0
    try:
        staff = await _fetch("pos_staff_users",
            f"select=\"roleName\",\"roleId\"&_id=eq.{emp_id}&limit=1")
        if staff:
            role_name = staff[0].get("roleName", "")
            role_id = staff[0].get("roleId", "")
            if role_id:
                roles = await _fetch("pos_staff_roles",
                    f"select=name,\"bonusTargetConfig\",raw&_id=eq.{role_id}&limit=1")
                if roles:
                    r = roles[0]
                    raw = r.get("raw")
                    if isinstance(raw, dict):
                        base_shift_rate = int(raw.get("baseShiftRate", 0))
                        daily_allowance = int(raw.get("dailyAllowance", 0))
                        monthly_fixed_salary = int(raw.get("monthlyFixedSalary", 0))
                        overtime_rate = int(raw.get("overtimeBonusPerHour") or raw.get("overtimeRatePerHour") or 0)
                    btc = r.get("bonusTargetConfig")
                    if btc and isinstance(btc, dict):
                        bonus_basis = str(btc.get("basis", "shift"))
                        tiers = btc.get("tiers", [])
                        bonus_tiers_raw = tiers if isinstance(tiers, list) else []
                        if bonus_tiers_raw:
                            first = bonus_tiers_raw[0]
                            if isinstance(first, dict):
                                bonus_amount = int(first.get("bonusAmount", 0))
    except Exception as e:
        logger.warning("mylog role fetch: %s", e)

    # ── 2) Shift schedules lookup ──
    shift_open_map: dict[str, str] = {}
    try:
        ss_rows = await _fetch("pos_site_settings", "select=raw&limit=1")
        if ss_rows:
            raw = ss_rows[0].get("raw", {})
            if isinstance(raw, dict):
                ss_raw = raw.get("shiftSettings", {})
                for sch in (ss_raw.get("shiftSchedules", []) if isinstance(ss_raw, dict) else []):
                    name = sch.get("name", "")
                    ot = sch.get("openTime", "")
                    if name and ot:
                        shift_open_map[name] = ot
    except Exception as e:
        logger.warning("mylog site_settings: %s", e)

    # ── 3) Ambil log absensi bulan ini ──
    now = _now_wib()
    month_start = _start_of_day_ms(datetime(now.year, now.month, 1, tzinfo=WIB))
    month_end = _start_of_day_ms(datetime(now.year, now.month + 1, 1, tzinfo=WIB)) if now.month < 12 \
                else _start_of_day_ms(datetime(now.year + 1, 1, 1, tzinfo=WIB))
    month_name = now.strftime("%B %Y")

    logs = await _fetch("pos_attendance_logs",
        f"select=type,timestamp,\"shiftName\",\"shiftOpenTimeSnapshot\""
        f"&userId=eq.{emp_id}"
        f"&timestamp=gte.{month_start}"
        f"&timestamp=lt.{month_end}"
        f"&order=timestamp.asc&limit=200")

    if not logs:
        await update.message.reply_text(
            f"📊 *Rekap Absensi — {month_name}*\n"
            "────────────────────\n"
            f"👤 *{emp_name}*\n\n"
            f"📭 *Belum ada data absensi bulan ini.*\n\n"
            f"Tekan tombol ✅ Absen Masuk untuk memulai.",
            parse_mode="Markdown", reply_markup=_main_keyboard())
        return

    # ── 4) Kelompokkan per hari ──
    # Struktur: { date_str: { check_ins: [...], check_outs: [...] } }
    days: dict[str, dict] = {}
    for log in logs:
        ts = int(float(log.get("timestamp", 0)))
        dt = datetime.fromtimestamp(ts / 1000, tz=WIB)
        date_key = dt.strftime("%d/%m")
        if date_key not in days:
            days[date_key] = {"check_ins": [], "check_outs": [], "date_dt": dt}
        if log.get("type") == "check_in":
            days[date_key]["check_ins"].append(log)
        elif log.get("type") == "check_out":
            days[date_key]["check_outs"].append(log)

    sorted_dates = sorted(days.keys(), key=lambda d: days[d]["date_dt"])

    # ── 5) Hitung statistik ──
    total_denda = 0
    total_durasi_min = 0
    total_sesi = 0
    total_hari = 0
    total_late_min = 0
    total_overtime_hours = 0.0

    # Detail per hari
    day_lines: list[str] = []

    for date_key in sorted_dates:
        day = days[date_key]
        cis = day["check_ins"]
        cos = day["check_outs"]
        co_pool = list(cos)
        hari_late = 0
        hari_durasi = 0
        hari_sesi = 0

        day_detail_parts = []

        for ci in cis:
            ci_ts = int(float(ci.get("timestamp", 0)))
            ci_time = _format_time_hm(ci_ts)
            shift_name = ci.get("shiftName") or ""
            shift_open = ci.get("shiftOpenTimeSnapshot") or ""
            shift_short = ""
            if "Pagi" in shift_name:
                shift_short = "Pagi"
            elif "Sore" in shift_name:
                shift_short = "Sore"
            elif "Malam" in shift_name:
                shift_short = "Malam"

            # Cari check_out
            co_ts = None
            for co in co_pool:
                co_t = int(float(co.get("timestamp", 0)))
                if co_t > ci_ts:
                    co_ts = co_t
                    co_pool.remove(co)
                    break

            # Hitung late
            late_min = 0
            open_time_str = shift_open or shift_open_map.get(shift_name, "")
            if open_time_str:
                try:
                    parts = open_time_str.split(":")
                    oh, om = int(parts[0]), int(parts[1])
                    ci_dt = datetime.fromtimestamp(ci_ts / 1000, tz=WIB)
                    ci_min = ci_dt.hour * 60 + ci_dt.minute
                    open_min = oh * 60 + om
                    if ci_min > open_min:
                        late_min = ci_min - open_min
                except (ValueError, IndexError):
                    pass

            hari_late += late_min
            total_late_min += late_min
            total_denda += late_min * 1000
            hari_sesi += 1
            total_sesi += 1

            # Durasi
            has_checkout = False
            if co_ts:
                dur = (co_ts - ci_ts) // 60000
                co_time = _format_time_hm(co_ts)
                has_checkout = True
            else:
                dur = 0  # Sesi tanpa check_out jangan dihitung ke statistik
                co_time = "?"

            if has_checkout:
                hari_durasi += dur
                total_durasi_min += dur

            # Compact line per sesi: "Pagi ✅07:15→16:20 (9j5m)"
            late_tag = f"⚠️{late_min}m" if late_min > 0 else ""
            if co_time != "?":
                part = f"{shift_short} ✅{ci_time}→{co_time} ({_minutes_to_human(dur)}) {late_tag}".strip()
            else:
                part = f"{shift_short} ✅{ci_time}→? ⏳menunggu checkout {late_tag}".strip()
            day_detail_parts.append(part)

        if hari_sesi > 0:
            total_hari += 1
            # Gabung sesi dalam 1 hari: "📅 05/07 → Pagi ✅07:15→16:20 | Sore ✅17:30→?"
            joined = " | ".join(day_detail_parts)
            day_lines.append(f"📅 *{date_key}* → {joined}")

    # ── 6) Overtime ──
    total_jam = total_durasi_min / 60
    overtime_hours = 0.0
    overtime_bonus = 0
    if overtime_rate > 0:
        overtime_hours = max(0, total_jam - (total_sesi * 8))
        overtime_bonus = int(overtime_hours * overtime_rate)

    # ── 7) Hitung bonus ──
    if bonus_basis == "shift" and bonus_amount > 0:
        total_bonus = total_sesi * bonus_amount
    elif bonus_basis == "monthly" and bonus_amount > 0:
        total_bonus = bonus_amount
    else:
        total_bonus = 0

    # ── 8) Payroll estimate ──
    total_shift_salary = total_sesi * base_shift_rate
    total_allowance = total_hari * daily_allowance

    net_salary = (monthly_fixed_salary + total_shift_salary + total_allowance
                  + overtime_bonus + total_bonus - total_denda)

    # ── 9) Build message ──
    lines = [
        f"📊 *Rekap Absensi — {month_name}*",
        "────────────────────",
        f"👤 *{emp_name}*" + (f" | {role_name}" if role_name else ""),
        "",
        "📅 *Ringkasan Bulanan*",
        f"   ✅ Hadir: *{total_hari} hari* ({total_sesi} sesi)",
        f"   ⏱️ Total jam: *{total_jam:.1f} jam*",
        f"   ⏱️ Rata-rata: *{total_jam / max(total_hari, 1):.1f} jam/hari*",
        f"",
    ]

    if total_late_min > 0:
        lines.append(f"   ⚠️ Terlambat: *{total_late_min} menit* (total denda Rp {total_denda:,})")
    else:
        lines.append(f"   ✅ Tepat waktu — tidak ada keterlambatan")

    lines.append("")

    # ── Detail per hari (max 15) ──
    MAX_DAY_LINES = 15
    shown_days = day_lines[:MAX_DAY_LINES]
    hidden = len(day_lines) - MAX_DAY_LINES
    for dl in shown_days:
        lines.append(dl)
    if hidden > 0:
        lines.append(f"   ... dan {hidden} hari lainnya")

    lines.append("")
    lines.append("💵 *Estimasi Kompensasi*")

    has_any_payroll = False
    if monthly_fixed_salary > 0:
        has_any_payroll = True
        lines.append(f"   💰 Gaji tetap: Rp {monthly_fixed_salary:,}/bln")
    if base_shift_rate > 0:
        has_any_payroll = True
        lines.append(f"   💰 Gaji shift: {total_sesi} × Rp {base_shift_rate:,} = Rp {total_shift_salary:,}")
    if daily_allowance > 0:
        has_any_payroll = True
        lines.append(f"   🍱 Tunjangan: {total_hari} × Rp {daily_allowance:,} = Rp {total_allowance:,}")
    if overtime_rate > 0 and overtime_hours > 0:
        has_any_payroll = True
        lines.append(f"   ⏰ Lembur: {overtime_hours:.1f} jam × Rp {overtime_rate:,} = Rp {overtime_bonus:,}")
    if total_bonus > 0:
        has_any_payroll = True
        if bonus_basis == "shift":
            lines.append(f"   🎯 Bonus: {total_sesi} × Rp {bonus_amount:,} = Rp {total_bonus:,}")
        else:
            lines.append(f"   🎯 Bonus bulanan: Rp {total_bonus:,}")
    if total_denda > 0:
        has_any_payroll = True
        lines.append(f"   ❌ Denda: -Rp {total_denda:,}")

    if has_any_payroll:
        lines.append(f"   ─────────────────────")
        lines.append(f"   💵 *Estimasi bersih: Rp {net_salary:,}*")
    else:
        lines.append(f"   ℹ️ Belum ada konfigurasi gaji untuk role ini.")

    await update.message.reply_text(
        "\n".join(lines), parse_mode="Markdown", reply_markup=_main_keyboard())

# ── Location Handler ──

async def handle_location(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await _absen_moved(update)
    return
    # --- jalur lama (dinonaktifkan) ---
    tg_id = update.effective_user.id if update.effective_user else 0
    state = _get_state(tg_id)
    if not state or state.get("state") != "awaiting_location":
        return

    emp = state.get("emp")
    loc = update.message.location
    if not emp or not loc:
        _clear_state(tg_id)
        await update.message.reply_text("❌ Gagal membaca lokasi. Coba lagi.",
            reply_markup=_main_keyboard())
        return

    emp_id = emp["employee_user_id"]
    emp_name = emp["employee_name"]

    # Cek radius
    radius_info = await _get_attendance_radius()
    if radius_info:
        cafe_lat, cafe_lng, radius_m = radius_info
        dist_km = _haversine_km(loc.latitude, loc.longitude, cafe_lat, cafe_lng)
        dist_m = dist_km * 1000
        if dist_m > radius_m:
            _clear_state(tg_id)
            await update.message.reply_text(
                f"❌ *Lokasi di luar radius!*\n\n"
                f"📍 Jarak kamu: *{dist_m:.0f}m* dari kafe\n"
                f"⚠️ Maksimal radius: *{radius_m:.0f}m*\n\n"
                f"Absen masuk hanya bisa dilakukan dari area kafe.",
                parse_mode="Markdown",
                reply_markup=_main_keyboard())
            return

    # Lokasi valid → simpan state, minta foto
    _set_state(tg_id, "awaiting_photo", emp=emp, intent="check_in",
               lat=loc.latitude, lng=loc.longitude)
    await update.message.reply_text(
        f"📍 *Langkah 2/2 — Kirim Foto Selfie*\n\n"
        f"Lokasi valid ✅\n\n"
        f"Sekarang kirim **foto selfie** kamu untuk verifikasi absen masuk.",
        parse_mode="Markdown",
        reply_markup=_main_keyboard())

# ── Photo Handler ──

async def handle_photo(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await _absen_moved(update)
    return
    # --- jalur lama (dinonaktifkan) ---
    tg_id = update.effective_user.id if update.effective_user else 0
    state = _get_state(tg_id)
    if not state or state.get("state") != "awaiting_photo":
        return

    emp = state.get("emp")
    intent = state.get("intent", "check_in")
    lat = state.get("lat")
    lng = state.get("lng")
    if not emp:
        _clear_state(tg_id)
        return

    emp_id = emp["employee_user_id"]
    emp_name = emp["employee_name"]

    # Acknowledge immediately so Telegram users never see a silent upload.
    await update.message.reply_text(
        "📸 Foto diterima. Sedang menyimpan foto dan memproses absensi…"
    )
    _clear_state(tg_id)

    # Download photo
    photo_file = await update.message.photo[-1].get_file()
    photo_bytes_io = io.BytesIO()
    await asyncio.wait_for(photo_file.download_to_memory(photo_bytes_io), timeout=30)
    photo_bytes = photo_bytes_io.getvalue()

    # Upload to storage
    photo_url = await _upload_photo_to_storage(emp_id, photo_bytes)
    if not photo_url:
        await update.message.reply_text(
            "⚠️ Foto tidak tersimpan, tapi absen tetap diproses.",
            parse_mode="Markdown")

    # Record attendance
    now = _now_wib()
    now_ms = int(now.timestamp() * 1000)
    shift = await _find_shift_at_time(now_ms, emp_id)
    shift_name = shift.get("shift_name", "")

    notes = "Absen via Telegram HRD"
    if photo_url:
        notes += f" | foto: {photo_url}"
    if lat and lng:
        notes += f" | lokasi: {lat},{lng}"

    ok = await _insert_attendance(emp_id, intent,
                                   notes=notes,
                                   shift_name=shift_name)
    if not ok:
        await update.message.reply_text("❌ Gagal absen. Coba lagi.",
            reply_markup=_main_keyboard())
        return

    # Broadcast to report group and expose delivery status to the employee.
    report_notified = await _notify_attendance_group(emp, intent, now, shift_name, notes)

    date_str = now.strftime("%d/%m")
    time_str = now.strftime("%H:%M")
    loc_line = f"📍 {lat},{lng}" if lat and lng else ""

    if intent == "check_in":
        await update.message.reply_text(
            f"✅ *Absen Masuk — {date_str} {time_str}*\n\n"
            f"👤 *{emp_name}*\n"
            f"🕐 {time_str} WIB\n"
            f"{f'📌 {shift_name}' if shift_name else ''}\n"
            f"{loc_line}\n"
            f"{'📸 Foto tersimpan ✅' if photo_url else '⚠️ Foto tidak tersimpan'}\n"
            f"{'📣 Notifikasi grup report terkirim ✅' if report_notified else '⚠️ Notifikasi grup report gagal — admin perlu cek'}\n\n"
            f"Jangan lupa 📤 Absen Keluar nanti.",
            parse_mode="Markdown",
            reply_markup=_main_keyboard())
    else:
        await update.message.reply_text(
            f"✅ *Absen Keluar — {date_str} {time_str}*\n\n"
            f"👤 *{emp_name}*\n"
            f"🕐 {time_str} WIB\n\n"
            f"📣 {'Notifikasi grup report terkirim ✅' if report_notified else 'Notifikasi grup report gagal — admin perlu cek'}\n\n"
            f"Shift selesai! Selamat istirahat 🎉",
            parse_mode="Markdown",
            reply_markup=_main_keyboard())

    # ── Send personal order recap after check-out ──
    if intent == "check_out":
        try:
            await _send_order_recap(context.bot, tg_id, emp_name)
        except Exception:
            pass


# ── Personal order recap (after clock-out) ──

async def _send_order_recap(bot: Bot, tg_id: int, emp_name: str):
    """Query today's Dibuat/Selesai by this staff and send personal recap."""
    try:
        now = datetime.now(timezone.utc)
        today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        today_end = today_start + timedelta(days=1)
        start_iso = today_start.isoformat().replace("+00:00", "Z")
        end_iso = today_end.isoformat().replace("+00:00", "Z")

        # 1st attempt: query by telegram_user_id
        rows = await _fetch("pos_order_status",
            f"select=status,order_no,dibuat_by,selesai_by"
            f"&telegram_user_id=eq.{tg_id}"
            f"&created_at=gte.{start_iso}"
            f"&created_at=lt.{end_iso}"
            f"&order=created_at.asc")

        # 2nd attempt (fallback): query by normalized name
        if not rows and emp_name:
            name_norm = emp_name.lower().replace(" ", "")
            rows = await _fetch("pos_order_status",
                f"select=status,order_no,dibuat_by,selesai_by"
                f"&or=(dibuat_by.eq.{name_norm},selesai_by.eq.{name_norm})"
                f"&created_at=gte.{start_iso}"
                f"&created_at=lt.{end_iso}"
                f"&order=created_at.asc")

        if not rows:
            # Still no rows — send friendly zero message
            await bot.send_message(
                chat_id=tg_id,
                text=(
                    f"📊 *Rekap Order Hari Ini \u2014 {emp_name}*\n\n"
                    f"Belum ada order yang tercatat atas nama kamu hari ini.\n"
                    f"Kalau ada yang perlu dibantu, tanya aja ya! 🙌"
                ),
                parse_mode="Markdown",
            )
            logger.info("Order recap (zero) sent to %s (tg=%s)", emp_name, tg_id)
            return

        total = len(rows)
        dibuat = sum(1 for r in rows if r.get("dibuat_by") and r.get("status") in ("dibuat", "selesai"))
        selesai = sum(1 for r in rows if r.get("selesai_by") and r.get("status") == "selesai")

        msg = (
            f"📊 *Rekap Order Hari Ini \u2014 {emp_name}*\n\n"
            f"📋 Total order: {total}\n"
            f"✅ Dibuat: {dibuat}\n"
            f"🏁 Selesai: {selesai}\n\n"
            f"Terima kasih kerja kerasnya hari ini! 🙌"
        )

        await bot.send_message(chat_id=tg_id, text=msg, parse_mode="Markdown")
        logger.info("Order recap sent to %s (tg=%s): %d orders", emp_name, tg_id, total)
    except Exception as e:
        logger.warning("Failed to send order recap for %s: %s", emp_name, e)


# ── Background: 30-min shift-end reminder ──

_REMINDER_STATE_FILE = os.path.join(
    os.path.dirname(__file__), ".runtime", "yumi-hrd-agent", "shift_end_reminders.json"
)


def _load_reminder_state() -> set[str]:
    try:
        with open(_REMINDER_STATE_FILE, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        return {str(value) for value in data.get("sent", [])} if isinstance(data, dict) else set()
    except (FileNotFoundError, OSError, json.JSONDecodeError, AttributeError):
        return set()


def _save_reminder_state(sent: set[str]) -> None:
    state_dir = os.path.dirname(_REMINDER_STATE_FILE)
    os.makedirs(state_dir, exist_ok=True)
    fd, temp_path = tempfile.mkstemp(prefix="shift_end_reminders.", suffix=".tmp", dir=state_dir)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"sent": sorted(sent)}, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.replace(temp_path, _REMINDER_STATE_FILE)
    finally:
        if os.path.exists(temp_path):
            os.unlink(temp_path)


_reminder_sent = _load_reminder_state()


async def _shift_end_reminder_loop(app: Application):
    """Remind employees 30 min before their shift ends (runs inside bot process)."""
    await asyncio.sleep(30)  # Give bot time to start
    logger.info("Shift-end reminder loop started (every 60s)")
    while True:
        try:
            now = datetime.now(WIB)
            date_str = now.strftime("%Y-%m-%d")
            now_min = now.hour * 60 + now.minute

            # 1. Get shift schedules
            rows = await _fetch("pos_site_settings", "select=raw&limit=1")
            schedules = []
            if rows and isinstance(rows[0].get("raw"), dict):
                ss = rows[0]["raw"].get("shiftSettings", {})
                if isinstance(ss, dict):
                    schedules = ss.get("shiftSchedules", [])

            if not schedules:
                await asyncio.sleep(60)
                continue

            # 2. Get today's attendance
            today_start = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)
            attendance_from = today_start - 86400000  # supports overnight shifts
            today_end = today_start + 86400000
            checkins = await _fetch("pos_attendance_logs",
                f"select=userId,timestamp,shiftName&type=eq.check_in&timestamp=gte.{attendance_from}&timestamp=lt.{today_end}&order=timestamp.desc&limit=500")
            checkouts = await _fetch("pos_attendance_logs",
                f"select=userId,timestamp&type=eq.check_out&timestamp=gte.{attendance_from}&timestamp=lt.{today_end}&order=timestamp.desc&limit=500")
            latest_checkout_by_user = {}
            for checkout in checkouts:
                uid = str(checkout.get("userId") or "")
                if uid and uid not in latest_checkout_by_user:
                    latest_checkout_by_user[uid] = int(float(checkout.get("timestamp") or 0))

            # 3. For each shift, check if we're within 30 min of closeTime
            for sched in schedules:
                ct = sched.get("closeTime", "")
                name = sched.get("name", sched.get("shiftName", ""))
                ot = sched.get("openTime", "")
                if not ct or not name or not ot:
                    continue
                try:
                    oh, om = int(ot.split(":")[0]), int(ot.split(":")[1])
                    ch, cm = int(ct.split(":")[0]), int(ct.split(":")[1])
                except (ValueError, IndexError):
                    continue

                open_min = oh * 60 + om
                close_min = ch * 60 + cm
                time_remaining = close_min - now_min

                # Handle overnight shifts (close_min < open_min)
                if close_min < open_min:
                    if now_min >= open_min:
                        time_remaining = (1440 - now_min) + close_min
                    elif now_min < close_min:
                        time_remaining = close_min - now_min
                    else:
                        continue
                else:
                    if now_min < open_min or now_min >= close_min:
                        continue  # Not in this shift's range
                    time_remaining = close_min - now_min

                # Only remind if 0-30 minutes remaining
                if not (0 <= time_remaining <= 30):
                    continue

                # 4. Find employees on this shift (based on check-in time window)
                for ci in checkins:
                    uid = str(ci.get("userId") or "")
                    if not uid:
                        continue

                    # Check if user was on this shift based on check-in time
                    ci_ts = int(float(ci["timestamp"]))
                    ci_dt = datetime.fromtimestamp(ci_ts / 1000, tz=WIB)
                    latest_checkout = latest_checkout_by_user.get(uid, 0)
                    if latest_checkout > ci_ts:
                        continue
                    ci_min = ci_dt.hour * 60 + ci_dt.minute

                    # Check if check-in falls within shift window (with tolerance)
                    in_window = False
                    if open_min <= close_min:
                        if (open_min - 60) <= ci_min < close_min:
                            in_window = True
                    else:
                        if ci_min >= open_min or ci_min < close_min:
                            in_window = True

                    if not in_window:
                        continue

                    reminder_key = f"{uid}|{name}|{ci_dt.strftime('%Y-%m-%d')}|{ct}"
                    if reminder_key in _reminder_sent:
                        continue

                    # 5. Send reminder
                    emp = await _fetch("employee_telegram_links",
                        f"select=employee_name,telegram_user_id&employee_user_id=eq.{uid}&is_active=eq.true&limit=1")
                    if not emp:
                        continue

                    tg_id = emp[0]["telegram_user_id"]
                    emp_name = emp[0]["employee_name"]
                    ci_str = ci_dt.strftime("%H:%M")

                    msg = (
                        f"⏰ 30 Menit Lagi!\n\n"
                        f"Halo *{emp_name}*, tinggal 30 menit lagi nih\n"
                        f"shift (*{name}*) kamu selesai.\n\n"
                        f"🕐 {ci_str} → ⏳ {ct}\n\n"
                        f"📝 Sebelum pulang, jangan lupa:\n"
                        f"  ✅ Isi Stock Opname\n"
                        f"  ✅ Cek kebersihan area\n"
                        f"  ✅ Jangan lupa absen keluar!\n\n"
                        f"Makasih ya udah kerja keras hari ini!\n"
                        f"Istirahat yang cukup, sampai ketemu besok! 🙌✨"
                    )

                    await app.bot.send_message(chat_id=tg_id, text=msg, parse_mode="Markdown")
                    _reminder_sent.add(reminder_key)
                    _save_reminder_state(_reminder_sent)
                    logger.info("Shift-end reminder sent to %s (%s — %s)", emp_name, name, ct)
                    await asyncio.sleep(0.3)  # Rate limit

            # 6. Clean up old day entries
            stale_before = (now - timedelta(days=7)).strftime("%Y-%m-%d")
            stale_keys = {key for key in _reminder_sent if key.split("|")[2] < stale_before}
            if stale_keys:
                _reminder_sent.difference_update(stale_keys)
                _save_reminder_state(_reminder_sent)

        except Exception as e:
            logger.warning("Shift-end reminder loop error: %s", e)
            await asyncio.sleep(5)

        await asyncio.sleep(60)


# ── Jadwal Saya ──

async def cmd_jadwal(update: Update, context: ContextTypes.DEFAULT_TYPE):
    emp = await _require_employee(update)
    if not emp:
        return
    emp_id = emp["employee_user_id"]
    emp_name = emp["employee_name"]

    # Fetch user role
    staff_rows = await _fetch("pos_staff_users",
        f"select=\\\"roleName\\\"&_id=eq.{emp_id}&limit=1")
    role = staff_rows[0].get("roleName", "") if staff_rows else ""
    role_line = f" ({role})" if role else ""

    # Determine current month
    now = _now_wib()
    year, month = now.year, now.month
    month_str = ["Januari", "Februari", "Maret", "April", "Mei", "Juni",
                 "Juli", "Agustus", "September", "Oktober", "November", "Desember"][month - 1]
    start_date = f"{year}-{month:02d}-01"
    if month == 12:
        end_date = f"{year + 1}-01-01"
    else:
        end_date = f"{year}-{month + 1:02d}-01"

    rows = await _fetch("pos_attendance_schedules",
        f"select=date,shiftName,startTime,endTime,status"
        f"&userId=eq.{emp_id}"
        f"&date=gte.{start_date}"
        f"&date=lt.{end_date}"
        f"&order=date.asc")

    if not rows:
        await update.message.reply_text(
            f"📅 *Jadwal — {month_str} {year}*\n\n"
            f"👤 *{emp_name}*{role_line}\n\n"
            f"Tidak ada jadwal untuk bulan ini.",
            parse_mode="Markdown", reply_markup=_main_keyboard())
        return

    # Header
    lines = [
        f"📅 *Jadwal — {month_str} {year}*",
        f"👤 *{emp_name}*{role_line}",
        "────────────────────",
    ]

    # Today's index for highlighting
    today_str = now.strftime("%Y-%m-%d")
    today_day = now.day

    # Show today + upcoming (up to 14 days ahead)
    upcoming = [r for r in rows if r["date"] >= today_str][:14]

    if upcoming:
        today_marker = False
        for r in upcoming:
            dt = r["date"]
            shift = r["shiftName"]
            start = r.get("startTime") or "-"
            end = r.get("endTime") or "-"
            status = r["status"]

            # Determine icon
            if dt == today_str:
                marker = "🟡 *HARI INI* — "
                today_marker = True
            else:
                marker = ""

            # Format shift name
            day_name = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"][
                datetime.strptime(dt, "%Y-%m-%d").weekday()]

            if status == "off":
                icon = "⚪"
                shift_display = "OFF"
            else:
                icon = "🟢"
                shift_display = f"{shift} {start}-{end}" if start != "-" else shift

            lines.append(f"{marker}{icon} {day_name} {dt[-2:]} — {shift_display}")

        if not today_marker:
            lines.append("")
            lines.append("💡 Tidak ada jadwal untuk hari ini.")
    else:
        lines.append("")
        lines.append("📭 Tidak ada jadwal tersisa untuk bulan ini.")

    # Summary
    total_kerja = sum(1 for r in rows if r["status"] != "off" and r["date"] <= today_str)
    lines.extend([
        "",
        f"📊 *Ringkasan:* {total_kerja} shift kerja bulan ini",
    ])

    await update.message.reply_text(
        "\n".join(lines), parse_mode="Markdown", reply_markup=_main_keyboard())


# ── Text Message Handlers (buttons) ──

async def handle_text(update: Update, context: ContextTypes.DEFAULT_TYPE):
    tg_id = update.effective_user.id if update.effective_user else 0
    text = (update.message.text or "").strip()

    state = _get_state(tg_id)
    if state and state.get("state") == "awaiting_location" and (
        text.casefold() in {"kirim lokasi", "📍 kirim lokasi", "/lokasi"}
    ):
        await update.message.reply_text(
            "📍 Silakan tekan tombol *📍 Kirim Lokasi* di bawah.\n"
            "Jika tombol belum terlihat, buka panel keyboard Telegram lalu tekan ulang.",
            parse_mode="Markdown",
            reply_markup=_location_keyboard(),
        )
        return

    # ── Handle /batal ──
    if text.lower() in ("/batal", "/cancel", "batal"):
        state = _get_state(tg_id)
        if state:
            _clear_state(tg_id)
        await update.message.reply_text(
            "✅ Dibatalakan. Silakan pilih menu di bawah.",
            reply_markup=_main_keyboard())
        return

    # Main keyboard actions must always remain reachable. If a user abandoned
    # location/photo/registration, do not let that stale state swallow a new
    # button press such as Absen Masuk or Status Saya.
    main_action = (
        "Daftar" in text or "Hubungkan" in text or
        "Absen Masuk" in text or "Absen Keluar" in text or
        "Status Saya" in text or "Status" in text or
        "Rekap Bulanan" in text or "Log" in text or
        "Jadwal" in text or "Buka Aplikasi Karyawan" in text
    )
    if main_action:
        _clear_state(tg_id)

    # ── Check state machine ──
    state = _get_state(tg_id)
    if state:
        s = state.get("state")

        if s == "awaiting_registration":
            # User is in registration flow — process the code
            code = text.upper().strip()
            # Validate format: should be like DT-XXXX
            if not code or len(code) < 3:
                await update.message.reply_text(
                    "❌ Kode tidak valid. Masukkan kode registrasi yang ada di profil website.\n\n"
                    "Ketik /batal untuk membatalkan.")
                return

            # Cek apakah sudah terdaftar
            existing = await _find_employee_by_telegram(tg_id)
            if existing:
                _clear_state(tg_id)
                await update.message.reply_text(
                    f"✅ Kamu sudah terdaftar sebagai *{existing.get('employee_name','')}*.\n"
                    "Gunakan tombol di bawah untuk absen.",
                    parse_mode="Markdown",
                    reply_markup=_main_keyboard(True))
                return

            # Look up staff by telegram_code
            staff = await _fetch("pos_staff_users",
                f'select=_id,name,"roleName",telegram_code&isActive=eq.true&telegram_code=eq.{code}&limit=1')
            if not staff:
                await update.message.reply_text(
                    f"❌ Kode *{code}* tidak valid.\n"
                    "Periksa kembali kode registrasi di profil kamu.\n\n"
                    "Ketik /batal untuk membatalkan.",
                    parse_mode="Markdown")
                return

            emp = staff[0]
            emp_id = emp.get("_id")
            emp_name = emp.get("name", "")
            emp_role = emp.get("roleName", "")

            # Check if already linked
            existing_link = await _fetch("employee_telegram_links",
                f"select=_id&employee_user_id=eq.{emp_id}&limit=1")
            if existing_link:
                _clear_state(tg_id)
                await update.message.reply_text(
                    f"⚠️ Akun {emp_name} sudah terdaftar di Telegram lain.\n"
                    "Hubungi admin jika ingin mengganti akun Telegram.")
                return

            # Check if this Telegram ID already used
            existing_tg = await _fetch("employee_telegram_links",
                f"select=_id&telegram_user_id=eq.{tg_id}&limit=1")
            if existing_tg:
                _clear_state(tg_id)
                await update.message.reply_text(
                    "⚠️ Akun Telegram ini sudah terdaftar dengan karyawan lain.")
                return

            # Register
            now = int(_now_wib().timestamp() * 1000)
            try:
                await _post("employee_telegram_links", {
                    "telegram_user_id": tg_id,
                    "employee_user_id": emp_id,
                    "employee_name": emp_name,
                    "registered_at": now,
                    "is_active": True,
                })
            except Exception as e:
                logger.error("daftar button failed: %s", e)
                await update.message.reply_text("❌ Gagal mendaftar. Coba lagi.")
                return

            _clear_state(tg_id)
            await update.message.reply_text(
                f"✅ *Registrasi Berhasil!*\n\n"
                f"👤 *{emp_name}*\n"
                f"📌 *{emp_role}*\n"
                f"🔑 Kode: {code}\n\n"
                f"✅ Sekarang kamu bisa absen langsung dari tombol di bawah!",
                parse_mode="Markdown",
                reply_markup=_main_keyboard(True))
            return

        # Unknown state → clear
        _clear_state(tg_id)
        await update.message.reply_text(
            "❌ Proses sebelumnya dibatalkan.\n"
            "Silakan mulai lagi dengan menekan tombol di bawah.",
            reply_markup=_main_keyboard())
        return

    # ── No state: handle button text ──
    if "Daftar" in text or "Hubungkan" in text:
        await cmd_daftar(update, context)
    elif "Absen Masuk" in text:
        await cmd_clockin(update, context)
    elif "Absen Keluar" in text:
        await cmd_clockout(update, context)
    elif "Status Saya" in text or "Status" in text:
        await cmd_status(update, context)
    elif "Rekap Bulanan" in text or "Log" in text or "rekap" in text.lower():
        await cmd_mylog(update, context)
    elif "Jadwal" in text:
        await cmd_jadwal(update, context)
    elif "Buka Aplikasi Karyawan" in text:
        await cmd_employee_app(update, context)
    else:
        # Check if not registered → show registration prompt
        emp = await _find_employee_by_telegram(tg_id)
        if not emp:
            await _require_employee(update)
        else:
            await update.message.reply_text(
                "❌ Perintah tidak dikenali.\n"
                "Gunakan tombol di bawah atau /help untuk bantuan.",
                reply_markup=_main_keyboard(True))

# ── Main ──

async def post_init(app):
    me = await app.bot.get_me()
    logger.info("Yumi HRD Agent started: @%s", me.username)
    # Start background shift-end reminder loop
    asyncio.create_task(_shift_end_reminder_loop(app))

async def error_handler(update: object, context: ContextTypes.DEFAULT_TYPE):
    """Never swallow handler failures; make the failure visible to the user."""
    logger.exception("Unhandled Telegram update error", exc_info=context.error)
    message = getattr(update, "effective_message", None)
    if message:
        try:
            await message.reply_text(
                "⚠️ Proses absensi gagal diproses. Silakan kirim foto sekali lagi "
                "atau ketik /start untuk mengulang."
            )
        except Exception:
            logger.exception("Failed sending visible attendance error")


def main():
    req = HTTPXRequest(read_timeout=10.0, write_timeout=10.0, connect_timeout=10.0, pool_timeout=5.0)
    app = Application.builder().token(BOT_TOKEN).request(req).post_init(post_init).build()
    app.add_handler(CommandHandler("start", cmd_start))
    app.add_handler(CommandHandler("help", cmd_help))
    app.add_handler(CommandHandler("daftar", cmd_daftar))
    app.add_handler(MessageHandler(filters.UpdateType.CHANNEL_POST, handle_channel_post))
    app.add_handler(MessageHandler(filters.LOCATION, handle_location))
    app.add_handler(MessageHandler(filters.PHOTO, handle_photo))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, handle_text))
    app.add_error_handler(error_handler)
    logger.info("Yumi HRD Agent starting...")
    # Explicitly reset Telegram allowed_updates after channel-only probes;
    # otherwise Telegram can keep delivering only channel_post and silently
    # drop normal DM messages/buttons.
    app.run_polling(timeout=1, drop_pending_updates=False, allowed_updates=Update.ALL_TYPES)

if __name__ == "__main__":
    main()
