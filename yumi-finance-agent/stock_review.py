"""Konfirmasi "item struk → stok" di Telegram.

Semua keputusan dan perubahan stok ada di database (RPC receipt_stock_*), sama
dengan yang dipakai Aplikasi Manager. Modul ini hanya menampilkan dan bertanya:
tidak ada pencocokan tebakan di sini.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from telegram import ForceReply, InlineKeyboardButton, InlineKeyboardMarkup

logger = logging.getLogger(__name__)

WIB = timezone(timedelta(hours=7))
UNITS = ("pcs", "pack", "botol", "kotak", "dus", "karton", "kg", "gram", "liter", "ml",
         "kaleng", "pouch", "sachet", "ikat", "buah", "butir", "galon", "karung", "tray", "box")
PAGE = 8
ASK_TTL = 15 * 60
_asks: dict[tuple[int, int], dict[str, Any]] = {}
_found: dict[str, list[dict]] = {}


class StockError(Exception):
    pass


async def rpc(name: str, args: dict) -> Any:
    url = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.environ["SUPABASE_KEY"]
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(f"{url}/rest/v1/rpc/{name}", json=args,
                                     headers={"apikey": key, "Authorization": f"Bearer {key}"})
    if response.status_code >= 400:
        try:
            message = response.json().get("message")
        except ValueError:
            message = None
        raise StockError(message or "Server stok tidak bisa dihubungi")
    return response.json()


async def act(link_id: str, action: str, emp: dict, data: dict | None = None) -> dict:
    return await rpc("receipt_stock_action", {
        "p_link_id": link_id, "p_action": action, "p_input": data or {},
        "p_actor_id": emp["employee_user_id"], "p_actor_name": emp["employee_name"],
    })


async def is_lead(emp: dict) -> bool:
    return bool(await rpc("receipt_stock_is_lead", {"p_user_id": emp["employee_user_id"]}))


# ── Teks ──────────────────────────────────────────────────────────

def short(link_id: str) -> str:
    return link_id.removeprefix("expense_link_")


def full(code: str) -> str:
    return code if code.startswith("expense_link") else f"expense_link_{code}"


def key_of(inventory_id: str) -> str:
    return hashlib.md5(inventory_id.encode()).hexdigest()[:10]


def label(material: dict) -> str:
    brand = material.get("brand")
    return f"{material['name']} ({brand})" if brand and brand.lower() not in material["name"].lower() else material["name"]


def stock_text(material: dict) -> str:
    if material.get("quantity") is not None:
        return f"{material['quantity']} {material['unit']}"
    return {"out": "habis", "available": "ada (belum dihitung)"}.get(material.get("status"), "belum diketahui")


def number(value) -> str:
    if value is None:
        return "?"
    value = float(value)
    return str(int(value)) if value.is_integer() else f"{value:g}"


def bought(item: dict) -> str:
    return f"{number(item.get('quantity'))} {item.get('unit') or '(satuan tidak terbaca)'}"


def line_state(item: dict) -> str:
    if item["status"] == "confirmed":
        result = item.get("result") or {}
        after = f"{result.get('quantity')} {result.get('unit')}" if result.get("quantity") is not None else "ada"
        return f"✅ {result.get('name', item['rawName'])}: {after}"
    if item["status"] == "ignored":
        return f"⏭ {item['rawName']}: bukan stok"
    material = item.get("material")
    if not material:
        return f"❓ {item['rawName']} · {bought(item)}: bahan belum jelas"
    if item.get("add") is None:
        return f"✏️ {item['rawName']} → {label(material)}: jumlah masuk belum jelas"
    return f"🟡 {item['rawName']} → {label(material)}: +{item['add']} {material['unit']}, menunggu konfirmasi"


def parse_quantity(text: str) -> int | None:
    value = text.strip().replace(".", "")
    return int(value) if value.isdigit() and len(value) <= 6 else None


async def unit_list() -> list[str]:
    """Satuan yang sama dengan dropdown di aplikasi (termasuk yang ditambahkan sendiri)."""
    try:
        return [u["value"] for u in (await rpc("stock_options", {}))["units"]]
    except Exception:
        return list(UNITS)


def parse_new_material(text: str, units=UNITS) -> dict | None:
    """Format: Nama | Brand | satuan   (brand boleh "-")."""
    parts = [part.strip() for part in text.split("|")]
    if len(parts) != 3 or len(parts[0]) < 2 or parts[2].lower() not in units:
        return None
    return {"name": parts[0], "brand": "" if parts[1] == "-" else parts[1], "unit": parts[2].lower()}


def parse_pack(text: str, units=UNITS) -> dict | None:
    """Format: dus 12   (1 dus berisi 12 satuan hitung)."""
    parts = text.lower().split()
    if parts == ["-"]:
        return {"packUnit": "", "packSize": None}
    if len(parts) != 2 or parts[0] not in units or not parts[1].isdigit() or int(parts[1]) < 2:
        return None
    return {"packUnit": parts[0], "packSize": int(parts[1])}


# ── Tampilan ──────────────────────────────────────────────────────

def button(text: str, data: str) -> InlineKeyboardButton:
    return InlineKeyboardButton(text[:60], callback_data=data)


def list_view(queue: dict, tx: str | None) -> tuple[str, InlineKeyboardMarkup]:
    items = queue.get("items", [])
    pending = queue.get("pending", 0)
    head = (f"📦 Stok dari struk: {pending} item perlu dicek" if pending else "📦 Semua item struk ini sudah diproses")
    if not tx:
        head = f"📦 Antrean struk: {pending} item belum diproses" if pending else "📦 Tidak ada item struk yang menunggu"
    lines = [head, "Stok baru berubah setelah dikonfirmasi.", ""]
    merchant = items[0].get("merchant") if items else None
    if tx:
        lines.insert(1, f"🏪 {merchant}" if merchant and merchant.lower() != "unknown" else "🏪 Toko belum terbaca")
    rows = []
    for index, item in enumerate(items[:PAGE], 1):
        lines.append(f"{index}. {line_state(item)}")
        rows.append([button(f"{index}. {item['rawName']}", f"sr:o:{short(item['linkId'])}")])
    if queue.get("total", 0) > PAGE:
        lines.append(f"… dan {queue['total'] - PAGE} item lagi (muncul setelah yang atas diproses, atau buka Manager)")
    if tx and items:
        rows.append([button("🏪 Isi / ubah toko", f"sr:m:{short(items[0]['linkId'])}"),
                     button("🔄 Segarkan", f"sr:l:{short(items[0]['linkId'])}")])
    return "\n".join(lines), InlineKeyboardMarkup(rows)


def card_view(item: dict) -> tuple[str, InlineKeyboardMarkup]:
    code = short(item["linkId"])
    back = [button("⬅️ Daftar", f"sr:l:{code}")]
    lines = [f"🧾 {item['rawName']}", f"Dibeli: {bought(item)}"]
    if item["status"] != "pending":
        lines += ["", line_state(item), f"Diproses oleh: {item.get('reviewedBy') or '-'}"]
        return "\n".join(lines), InlineKeyboardMarkup([[button("↩️ Urungkan", f"sr:u:{code}")], back])

    rows: list[list[InlineKeyboardButton]] = []
    material = item.get("material")
    if not material:
        lines += ["", "❓ Bahannya belum jelas. Pilih yang benar (Supervisor/Manager):"]
        for option in item.get("options", []):
            rows.append([button(f"{label(option)} · {stock_text(option)}", f"sr:p:{code}:{key_of(option['inventoryId'])}")])
        if not item.get("options"):
            lines.append("Tidak ada nama yang mirip. Pakai Cari atau Bahan baru.")
        rows.append([button("🔍 Cari", f"sr:f:{code}"), button("🆕 Bahan baru", f"sr:n:{code}")])
    else:
        why = "dipilih manual" if item.get("picked") else "nama cocok persis"
        lines += ["", f"→ {label(material)} ({why})", f"Sisa sekarang: {stock_text(material)}"]
        if material.get("packUnit") and material.get("packSize"):
            lines.append(f"Isi kemasan: 1 {material['packUnit']} = {material['packSize']} {material['unit']}")
        add, base, unit = item.get("add"), item.get("base"), material["unit"]
        if add is None:
            lines.append(f"✏️ Berapa {unit} yang masuk? Satuan struk tidak bisa dikonversi otomatis.")
        elif base is not None:
            rows.append([button(f"✅ Tambah +{add} → {base + add} {unit}", f"sr:c:{code}")])
        else:
            lines.append(f"Masuk +{add} {unit}, tetapi sisa lama belum diketahui. Isi sisa total sekarang.")
        if material.get("quantity") is None:
            rows.append([button("✅ Tandai ADA (tanpa angka)", f"sr:a:{code}")])
        rows.append([button("✏️ Jumlah masuk", f"sr:q:{code}"), button("🔢 Sisa total", f"sr:t:{code}")])
        rows.append([button("🔁 Ganti bahan", f"sr:g:{code}"), button("🆕 Bahan baru", f"sr:n:{code}")])
        rows.append([button("✏️ Nama", f"sr:en:{code}"), button("🏷 Brand", f"sr:eb:{code}")])
        rows.append([button("📏 Satuan", f"sr:eu:{code}"), button("📦 Isi kemasan", f"sr:ep:{code}")])
    rows.append([button("📝 Koreksi nama di struk", f"sr:r:{code}"), button("⏭ Bukan stok", f"sr:i:{code}")])
    rows.append(back)
    return "\n".join(lines), InlineKeyboardMarkup(rows)


def options_view(item: dict, options: list[dict], title: str) -> tuple[str, InlineKeyboardMarkup]:
    code = short(item["linkId"])
    rows = [[button(f"{label(o)} · {stock_text(o)}", f"sr:p:{code}:{key_of(o['inventoryId'])}")] for o in options]
    rows.append([button("🔍 Cari", f"sr:f:{code}"), button("🆕 Bahan baru", f"sr:n:{code}")])
    rows.append([button("⬅️ Kembali", f"sr:o:{code}")])
    text = f"{title}\n🧾 {item['rawName']}"
    if not options:
        text += "\nTidak ada bahan yang mirip."
    return text, InlineKeyboardMarkup(rows)


# ── Kirim antrean setelah struk tersimpan ─────────────────────────

async def send_queue(message, tx_id: str) -> None:
    """Kirim daftar item struk yang baru disimpan. Gagal di sini tidak membatalkan pencatatan uang."""
    try:
        queue = await rpc("receipt_stock_queue", {"p_tx_id": tx_id, "p_limit": PAGE})
        if not queue.get("total"):
            return
        text, keyboard = list_view(queue, tx_id)
        await message.reply_text(text, reply_markup=keyboard)
    except Exception as exc:
        logger.warning("Stock review message failed for %s: %s", tx_id, exc)
        try:
            await message.reply_text("⚠️ Daftar stok dari struk belum bisa dimuat. Ketik /cekstruk untuk membukanya.")
        except Exception:
            pass


async def _show(query, view: tuple[str, InlineKeyboardMarkup]) -> None:
    try:
        await query.edit_message_text(view[0], reply_markup=view[1])
    except Exception as exc:
        if "not modified" not in str(exc).lower():
            raise


async def _item(link_id: str) -> dict:
    item = await rpc("receipt_stock_item", {"p_link_id": link_id})
    if not item:
        raise StockError("Item struk tidak ditemukan")
    return item


async def _ask(query, context, kind: str, link_id: str, prompt: str) -> None:
    user = query.from_user
    mention = f"@{user.username}" if user.username else user.full_name
    sent = await query.message.reply_text(f"{mention} {prompt}\n\nBalas pesan ini. Ketik batal untuk membatalkan.",
                                          reply_markup=ForceReply(selective=True))
    _asks[(query.message.chat_id, user.id)] = {
        "kind": kind, "link": link_id, "prompt": sent.message_id,
        "list": query.message.message_id, "until": time.time() + ASK_TTL,
    }


ASK_PROMPTS = {
    "q": ("qty", "Berapa jumlah yang MASUK? Angka bulat dalam satuan hitung bahan."),
    "t": ("total", "Berapa SISA TOTAL sekarang, termasuk belanjaan ini? Angka bulat."),
    "f": ("find", "Ketik nama atau brand bahan yang dicari."),
    "n": ("new", "Bahan baru. Tulis: Nama | Brand | satuan\nContoh: Saos Tomat | Del Monte | botol\nTanpa brand tulis -"),
    "r": ("rename", "Tulis nama item yang benar sesuai struk."),
    "m": ("merchant", "Tulis nama toko."),
    "en": ("name", "Tulis nama bahan yang benar. Berlaku di semua aplikasi."),
    "eb": ("brand", "Tulis nama brand. Tulis - untuk mengosongkan."),
    "ep": ("pack", "Tulis isi kemasan, contoh: dus 12  (1 dus = 12 satuan hitung). Tulis - untuk menghapus."),
}
LEAD_ONLY = {"f", "n", "r", "g", "en", "eb", "eu", "ep"}


async def handle_callback(update, context, emp: dict | None) -> None:
    query = update.callback_query
    if not emp:
        await query.answer("Akun Telegram ini belum terdaftar sebagai karyawan.", show_alert=True)
        return
    parts = query.data.split(":")
    action, link_id = parts[1], full(parts[2])
    try:
        if action in LEAD_ONLY and not await is_lead(emp):
            await query.answer("Hanya Supervisor atau Manager. Minta mereka yang menekan.", show_alert=True)
            return
        if action in ASK_PROMPTS:
            await query.answer()
            kind, prompt = ASK_PROMPTS[action]
            await _ask(query, context, kind, link_id, prompt)
            return
        if action == "o":
            await _show(query, card_view(await _item(link_id)))
        elif action == "l":
            item = await _item(link_id)
            queue = await rpc("receipt_stock_queue", {"p_tx_id": item["txId"], "p_limit": PAGE})
            await _show(query, list_view(queue, item["txId"]))
        elif action == "g":
            item = await _item(link_id)
            await _show(query, options_view(item, item.get("options", []), "🔁 Pilih bahan yang benar"))
        elif action == "p":
            item = await _item(link_id)
            candidates = item.get("options", []) + _found.get(link_id, [])
            match = next((o for o in candidates if key_of(o["inventoryId"]) == parts[3]), None)
            if not match:
                raise StockError("Pilihan sudah kedaluwarsa. Cari lagi.")
            await _show(query, card_view(await act(link_id, "pick", emp, {"inventoryId": match["inventoryId"]})))
        elif action == "eu":
            code = short(link_id)
            units = await unit_list()
            rows = [[button(u, f"sr:su:{code}:{u}") for u in units[i:i + 4]] for i in range(0, len(units), 4)]
            rows.append([button("⬅️ Kembali", f"sr:o:{code}")])
            await _show(query, ("📏 Pilih satuan hitung. Setelah ini isi jumlah dalam satuan baru bila diminta.",
                                InlineKeyboardMarkup(rows)))
        elif action == "su":
            item = await _item(link_id)
            material = item.get("material") or {}
            unit = parts[3]
            if material.get("quantity") is not None and unit != material.get("unit"):
                # Sisa lama dalam satuan lama: jangan dikonversi diam-diam.
                await query.answer()
                await _ask(query, context, f"unit:{unit}", link_id,
                           f"Sisa sekarang {material['quantity']} {material['unit']}. Berapa dalam {unit}?")
                return
            await _show(query, card_view(await act(link_id, "edit_material", emp, {"unit": unit})))
        elif action == "c":
            await _show(query, card_view(await act(link_id, "confirm", emp)))
        elif action == "a":
            await _show(query, card_view(await act(link_id, "confirm", emp, {"markOnly": True})))
        elif action == "i":
            await _show(query, card_view(await act(link_id, "ignore", emp)))
        elif action == "u":
            await _show(query, card_view(await act(link_id, "undo", emp)))
        await query.answer()
    except StockError as exc:
        await query.answer(str(exc)[:190], show_alert=True)


async def handle_text(update, context, emp: dict | None) -> bool:
    """True bila teks ini jawaban atas pertanyaan bot soal stok."""
    message = update.message
    if not message or not update.effective_user:
        return False
    key = (message.chat_id, update.effective_user.id)
    ask = _asks.get(key)
    if not ask:
        return False
    if time.time() > ask["until"]:
        _asks.pop(key, None)
        return False
    # Hanya balasan langsung ke pertanyaan bot, supaya obrolan biasa tidak terpakai.
    if not message.reply_to_message or message.reply_to_message.message_id != ask["prompt"]:
        return False
    text = (message.text or "").strip()
    if text.lower() == "batal":
        _asks.pop(key, None)
        await message.reply_text("Dibatalkan.")
        return True
    if not emp:
        await message.reply_text("Akun Telegram ini belum terdaftar sebagai karyawan.")
        return True
    kind, link_id = ask["kind"], ask["link"]
    try:
        if kind in ("qty", "total") or kind.startswith("unit:"):
            value = parse_quantity(text)
            if value is None:
                await message.reply_text("Tulis angka bulat saja, contoh: 12. Balas pertanyaan tadi lagi.")
                return True
            if kind == "qty":
                item = await act(link_id, "qty", emp, {"add": value})
            elif kind == "total":
                item = await act(link_id, "confirm", emp, {"total": value})
            else:
                item = await act(link_id, "edit_material", emp, {"unit": kind.split(":", 1)[1], "quantity": value})
        elif kind == "find":
            result = await rpc("receipt_stock_match", {"p_text": text, "p_limit": 8})
            _found[link_id] = result.get("options", [])
            view = options_view(await _item(link_id), _found[link_id], f"🔍 Hasil cari: {text}")
            _asks.pop(key, None)
            await message.reply_text(view[0], reply_markup=view[1])
            return True
        elif kind == "merchant":
            item = await _item(link_id)
            if not await is_lead(emp) and (item.get("merchant") or "").lower() not in ("", "unknown"):
                raise StockError("Toko sudah terisi. Hanya Supervisor atau Manager yang mengubah.")
            await rpc("receipt_set_merchant", {"p_tx_id": item["txId"], "p_merchant": text})
            _asks.pop(key, None)
            await message.reply_text(f"🏪 Toko disimpan: {text}")
            return True
        elif kind == "new":
            units = await unit_list()
            data = parse_new_material(text, units)
            if not data:
                await message.reply_text("Format: Nama | Brand | satuan. Satuan: " + ", ".join(units) + ". Balas pertanyaan tadi lagi.")
                return True
            item = await act(link_id, "new_material", emp, data)
        elif kind == "rename":
            item = await act(link_id, "rename", emp, {"name": text})
        elif kind == "name":
            item = await act(link_id, "edit_material", emp, {"name": text})
        elif kind == "brand":
            item = await act(link_id, "edit_material", emp, {"brand": "" if text == "-" else text})
        elif kind == "pack":
            data = parse_pack(text, await unit_list())
            if data is None:
                await message.reply_text("Contoh: dus 12. Balas pertanyaan tadi lagi.")
                return True
            item = await act(link_id, "edit_material", emp, data)
        else:
            return False
        _asks.pop(key, None)
        view = card_view(item)
        await message.reply_text(view[0], reply_markup=view[1])
    except StockError as exc:
        _asks.pop(key, None)
        await message.reply_text(f"⚠️ {exc}")
    return True


# ── Perintah ──────────────────────────────────────────────────────

async def lookup_text(query: str) -> str:
    result = await rpc("receipt_stock_match", {"p_text": query, "p_limit": 8})
    options = result.get("options", [])
    if not options:
        return f"Tidak ada bahan yang mirip '{query}'."
    lines = [f"📦 Stok: {query}"]
    for option in options:
        lines.append(f"• {label(option)}: {stock_text(option)}")
    return "\n".join(lines)


async def summary_text() -> str | None:
    overview = await rpc("receipt_stock_overview", {})
    out, pending = overview.get("out", []), overview.get("pending", 0)
    if not out and not pending:
        return None
    lines = ["📊 Ringkasan stok hari ini", ""]
    if out:
        lines.append(f"🔴 Habis ({len(out)}):")
        lines += [f"• {label(item)}" for item in out[:25]]
        if len(out) > 25:
            lines.append(f"… dan {len(out) - 25} lagi")
    if pending:
        lines += ["", f"🟡 {pending} item struk belum dicek. Ketik /cekstruk"]
    return "\n".join(lines)


async def cmd_stok(update, context, emp: dict | None) -> None:
    if not emp:
        await update.message.reply_text("Akun Telegram ini belum terdaftar sebagai karyawan.")
        return
    query = " ".join(context.args or []).strip()
    try:
        text = await lookup_text(query) if query else (await summary_text() or "Tidak ada bahan habis atau struk menunggu.\nCari: /stok kentang")
    except StockError as exc:
        text = f"⚠️ {exc}"
    await update.message.reply_text(text)


async def cmd_cekstruk(update, context, emp: dict | None) -> None:
    if not emp:
        await update.message.reply_text("Akun Telegram ini belum terdaftar sebagai karyawan.")
        return
    try:
        queue = await rpc("receipt_stock_queue", {"p_tx_id": None, "p_limit": PAGE})
        text, keyboard = list_view(queue, None)
    except StockError as exc:
        await update.message.reply_text(f"⚠️ {exc}")
        return
    await update.message.reply_text(text, reply_markup=keyboard)


async def daily_summary_loop(bot, chat_id: str, state_file: str, hour: int = 20) -> None:
    """Kirim ringkasan sekali sehari (jam WIB). Tanggal terakhir disimpan agar restart tidak mengulang."""
    while True:
        try:
            now = datetime.now(WIB)
            try:
                with open(state_file) as handle:
                    last = json.load(handle).get("date")
            except (OSError, ValueError):
                last = None
            if now.hour == hour and last != now.date().isoformat():
                text = await summary_text()
                with open(state_file, "w") as handle:
                    json.dump({"date": now.date().isoformat()}, handle)
                if text:
                    await bot.send_message(chat_id=chat_id, text=text)
        except Exception as exc:
            logger.warning("Daily stock summary failed: %s", exc)
        await asyncio.sleep(300)
