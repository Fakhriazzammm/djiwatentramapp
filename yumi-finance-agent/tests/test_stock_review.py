import asyncio
import types
import unittest
from unittest.mock import AsyncMock, patch

import stock_review as sr

MAT = {"inventoryId": "inv_1", "name": "Kentang", "brand": "Avika", "unit": "pack", "quantity": 1, "status": "available"}


def item(**extra):
    base = {"linkId": "expense_link_" + "a" * 32, "txId": "t", "rawName": "Kentang", "quantity": 2, "unit": "pack",
            "status": "pending", "material": MAT, "options": [], "add": 2, "base": 1, "picked": None}
    return {**base, **extra}


def datas(view):
    return [b.callback_data for row in view[1].inline_keyboard for b in row]


class ViewTests(unittest.TestCase):
    def test_add_button_only_when_quantity_and_base_known(self):
        self.assertTrue(any(d.startswith("sr:c:") for d in datas(sr.card_view(item()))))
        for unclear in (item(add=None), item(base=None), item(material=None)):
            self.assertFalse(any(d.startswith("sr:c:") for d in datas(sr.card_view(unclear))))

    def test_ambiguous_item_offers_choices_without_selecting(self):
        view = sr.card_view(item(material=None, options=[MAT, {**MAT, "inventoryId": "inv_2", "brand": "Idaho"}]))
        self.assertIn("belum jelas", view[0])
        self.assertEqual(2, sum(d.startswith("sr:p:") for d in datas(view)))

    def test_callback_data_fits_telegram_limit(self):
        for view in (sr.card_view(item()), sr.card_view(item(material=None, options=[MAT])),
                     sr.list_view({"items": [item()], "total": 1, "pending": 1}, "t")):
            self.assertTrue(all(len(d.encode()) <= 64 for d in datas(view)))

    def test_done_item_can_be_undone(self):
        view = sr.card_view(item(status="ignored"))
        self.assertTrue(datas(view)[0].startswith("sr:u:"))

    def test_parsers(self):
        self.assertEqual(1500, sr.parse_quantity("1.500"))
        self.assertIsNone(sr.parse_quantity("2 pack"))
        self.assertEqual({"name": "Saos", "brand": "", "unit": "botol"}, sr.parse_new_material("Saos | - | botol"))
        self.assertIsNone(sr.parse_new_material("Saos botol"))
        self.assertEqual({"packUnit": "dus", "packSize": 12}, sr.parse_pack("dus 12"))
        self.assertIsNone(sr.parse_pack("dus"))


class FlowTests(unittest.TestCase):
    def update(self, data):
        query = types.SimpleNamespace(data=data, answer=AsyncMock(), edit_message_text=AsyncMock())
        return types.SimpleNamespace(callback_query=query)

    def test_unregistered_and_non_lead_are_refused(self):
        update = self.update("sr:c:abc")
        asyncio.run(sr.handle_callback(update, None, None))
        self.assertTrue(update.callback_query.answer.await_args.kwargs["show_alert"])
        update = self.update("sr:g:abc")
        with patch.object(sr, "is_lead", AsyncMock(return_value=False)), patch.object(sr, "rpc", AsyncMock()) as rpc:
            asyncio.run(sr.handle_callback(update, None, {"employee_user_id": "u", "employee_name": "U"}))
        rpc.assert_not_awaited()

    def test_only_direct_replies_are_consumed(self):
        sr._asks[(1, 2)] = {"kind": "qty", "link": "x", "prompt": 10, "until": 9e12}
        message = types.SimpleNamespace(chat_id=1, text="12", reply_to_message=None, reply_text=AsyncMock())
        update = types.SimpleNamespace(message=message, effective_user=types.SimpleNamespace(id=2))
        self.assertFalse(asyncio.run(sr.handle_text(update, None, None)))
        sr._asks.clear()


if __name__ == "__main__":
    unittest.main()
