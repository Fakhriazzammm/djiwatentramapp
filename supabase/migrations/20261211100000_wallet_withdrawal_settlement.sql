-- Penarikan saldo Djiwa Pay ke rekening bank, dengan settlement 3-7 hari kerja.
--
-- Alur status:
--   pending_review -> processing -> paid
--          \-> cancelled (oleh pemilik)     \-> failed (transfer gagal)
--          \-> rejected  (oleh admin)
-- Saldo DITAHAN saat permintaan dibuat (available -> held). Saat `paid` saldo ditahan
-- dipotong permanen; saat cancelled/rejected/failed saldo ditahan dikembalikan penuh.
-- Permintaan lama (held = false) dibuat sebelum penahanan ada: tidak pernah menahan saldo,
-- jadi hanya boleh ditutup tanpa pengembalian.
-- Idempotent dan aditif.

ALTER TABLE pos.customer_wallet_withdrawal_requests
  ADD COLUMN IF NOT EXISTS fee bigint NOT NULL DEFAULT 0 CHECK (fee >= 0),
  ADD COLUMN IF NOT EXISTS net_amount bigint,
  ADD COLUMN IF NOT EXISTS held boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS eta_from date,
  ADD COLUMN IF NOT EXISTS eta_to date,
  ADD COLUMN IF NOT EXISTS bank_reference text,
  ADD COLUMN IF NOT EXISTS processing_at timestamptz,
  ADD COLUMN IF NOT EXISTS processed_by text;

ALTER TABLE pos.customer_wallet_withdrawal_requests
  DROP CONSTRAINT IF EXISTS customer_wallet_withdrawal_requests_status_check;
ALTER TABLE pos.customer_wallet_withdrawal_requests
  ADD CONSTRAINT customer_wallet_withdrawal_requests_status_check
  CHECK (status IN ('pending_review', 'approved', 'processing', 'paid', 'failed', 'rejected', 'cancelled'));

-- Satu penarikan aktif per rekening dan nominal tidak dibatasi, tapi antrean admin perlu indeks status aktif.
CREATE INDEX IF NOT EXISTS idx_customer_wallet_withdrawal_open
  ON pos.customer_wallet_withdrawal_requests(created_at ASC)
  WHERE status IN ('pending_review', 'processing');

ALTER TABLE pos.customer_wallet_ledger
  DROP CONSTRAINT IF EXISTS customer_wallet_ledger_transaction_type_check;
ALTER TABLE pos.customer_wallet_ledger
  ADD CONSTRAINT customer_wallet_ledger_transaction_type_check CHECK (
    transaction_type = ANY (ARRAY[
      'topup_pending', 'topup_completed', 'wallet_hold', 'wallet_capture',
      'wallet_release', 'order_debit', 'transaction_reward', 'refund',
      'manual_credit', 'manual_debit', 'adjustment',
      'wallet_transfer_sent', 'wallet_transfer_received',
      'withdrawal_hold', 'withdrawal_refund'
    ])
  );

-- Tambah hari kerja (Sabtu dan Minggu dilewati; libur nasional belum dihitung).
CREATE OR REPLACE FUNCTION pos.add_business_days(p_from date, p_days int)
RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE d date := p_from; n int := 0;
BEGIN
  WHILE n < p_days LOOP
    d := d + 1;
    IF extract(isodow FROM d) < 6 THEN n := n + 1; END IF;
  END LOOP;
  RETURN d;
END;
$$;

DROP FUNCTION IF EXISTS pos.wallet_create_withdrawal_request(text, bigint, text, text, text, text, text);

CREATE OR REPLACE FUNCTION pos.wallet_create_withdrawal_request(
  p_customer_id text,
  p_amount bigint,
  p_bank_name text,
  p_account_number text,
  p_account_name text,
  p_note text,
  p_idempotency_key text,
  p_fee bigint,
  p_min_amount bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE
  v_wallet pos.customer_wallets;
  v_existing pos.customer_wallet_withdrawal_requests;
  v_request_id text := 'wdr_' || replace(gen_random_uuid()::text, '-', '');
  v_bank text := btrim(p_bank_name);
  v_account text := btrim(p_account_number);
  v_name text := btrim(p_account_name);
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 120), '');
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_from date; v_to date; v_balance bigint;
BEGIN
  IF coalesce(btrim(p_customer_id), '') = '' OR coalesce(btrim(p_idempotency_key), '') = '' THEN RAISE EXCEPTION 'Customer dan idempotency key wajib diisi'; END IF;
  IF p_fee < 0 OR p_min_amount < 10000 THEN RAISE EXCEPTION 'Aturan biaya penarikan tidak valid'; END IF;
  IF p_amount < p_min_amount OR p_amount > 10000000 OR p_amount <= p_fee THEN RAISE EXCEPTION 'Nominal withdrawal tidak valid'; END IF;
  IF length(v_bank) NOT BETWEEN 2 AND 80 OR v_account !~ '^[0-9]{6,30}$' OR length(v_name) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'Data rekening tidak valid'; END IF;

  SELECT * INTO v_existing FROM pos.customer_wallet_withdrawal_requests WHERE idempotency_key = btrim(p_idempotency_key);
  IF FOUND THEN RETURN jsonb_build_object('ok', true, 'dedup', true, 'request_id', v_existing.request_id, 'status', v_existing.status, 'amount', v_existing.amount, 'fee', v_existing.fee, 'net_amount', v_existing.net_amount, 'eta_from', v_existing.eta_from, 'eta_to', v_existing.eta_to); END IF;

  PERFORM pos.wallet_ensure(btrim(p_customer_id));
  SELECT * INTO v_wallet FROM pos.customer_wallets WHERE customer_id = btrim(p_customer_id) FOR UPDATE;
  IF v_wallet.status <> 'active' THEN RAISE EXCEPTION 'Wallet customer sedang diblokir'; END IF;
  IF v_wallet.available_balance < p_amount THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INSUFFICIENT_BALANCE', 'available_balance', v_wallet.available_balance, 'required', p_amount);
  END IF;

  v_from := pos.add_business_days(v_today, 3);
  v_to := pos.add_business_days(v_today, 7);
  v_balance := v_wallet.available_balance - p_amount;

  UPDATE pos.customer_wallets
     SET available_balance = v_balance, held_balance = held_balance + p_amount, updated_at = now()
   WHERE customer_id = btrim(p_customer_id);

  INSERT INTO pos.customer_wallet_withdrawal_requests(request_id, customer_id, amount, fee, net_amount, held, eta_from, eta_to, bank_name, account_number, account_name, note, idempotency_key, requested_balance)
  VALUES (v_request_id, btrim(p_customer_id), p_amount, p_fee, p_amount - p_fee, true, v_from, v_to, v_bank, v_account, v_name, v_note, btrim(p_idempotency_key), v_wallet.available_balance);

  INSERT INTO pos.customer_wallet_ledger(customer_id, amount, direction, balance_after, status, transaction_type, reference_type, reference_id, idempotency_key, note)
  VALUES (btrim(p_customer_id), p_amount, 'debit', v_balance, 'pending', 'withdrawal_hold', 'withdrawal', v_request_id, 'wdr_hold_' || btrim(p_idempotency_key), 'Penarikan ke ' || v_bank || ' ' || right(v_account, 4));

  RETURN jsonb_build_object('ok', true, 'dedup', false, 'request_id', v_request_id, 'status', 'pending_review', 'amount', p_amount, 'fee', p_fee, 'net_amount', p_amount - p_fee, 'eta_from', v_from, 'eta_to', v_to, 'available_balance', v_balance);
END;
$$;

-- Kembalikan saldo ditahan dan tutup permintaan. Dipakai cancel / reject / failed.
CREATE OR REPLACE FUNCTION pos.wallet_close_withdrawal(
  p_request_id text, p_status text, p_reason text, p_operator text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE
  v_req pos.customer_wallet_withdrawal_requests;
  v_wallet pos.customer_wallets;
  v_balance bigint;
BEGIN
  IF p_status NOT IN ('cancelled', 'rejected', 'failed') THEN RAISE EXCEPTION 'Status penutupan tidak valid'; END IF;
  SELECT * INTO v_req FROM pos.customer_wallet_withdrawal_requests WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); END IF;
  IF v_req.status = p_status THEN RETURN jsonb_build_object('ok', true, 'dedup', true, 'status', v_req.status); END IF;
  IF v_req.status NOT IN ('pending_review', 'approved', 'processing') THEN RETURN jsonb_build_object('ok', false, 'error', 'INVALID_STATE', 'status', v_req.status); END IF;
  -- Pemilik hanya boleh membatalkan sebelum admin mulai memproses transfer.
  IF p_status = 'cancelled' AND v_req.status <> 'pending_review' THEN RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_PROCESSING', 'status', v_req.status); END IF;
  -- Transfer yang belum jalan tidak bisa "gagal"; itu penolakan.
  IF p_status = 'failed' AND v_req.status <> 'processing' THEN RETURN jsonb_build_object('ok', false, 'error', 'INVALID_STATE', 'status', v_req.status); END IF;

  IF v_req.held THEN
    SELECT * INTO v_wallet FROM pos.customer_wallets WHERE customer_id = v_req.customer_id FOR UPDATE;
    v_balance := v_wallet.available_balance + v_req.amount;
    UPDATE pos.customer_wallets SET available_balance = v_balance, held_balance = held_balance - v_req.amount, updated_at = now() WHERE customer_id = v_req.customer_id;
    UPDATE pos.customer_wallet_ledger SET status = 'cancelled' WHERE reference_type = 'withdrawal' AND reference_id = p_request_id AND status = 'pending';
    INSERT INTO pos.customer_wallet_ledger(customer_id, amount, direction, balance_after, status, transaction_type, reference_type, reference_id, idempotency_key, note)
    VALUES (v_req.customer_id, v_req.amount, 'credit', v_balance, 'completed', 'withdrawal_refund', 'withdrawal', p_request_id, 'wdr_refund_' || p_request_id,
            CASE p_status WHEN 'cancelled' THEN 'Penarikan dibatalkan' WHEN 'rejected' THEN 'Penarikan ditolak' ELSE 'Transfer bank gagal, saldo dikembalikan' END);
  END IF;

  UPDATE pos.customer_wallet_withdrawal_requests
     SET status = p_status, rejection_reason = nullif(btrim(coalesce(p_reason, '')), ''), processed_by = p_operator, reviewed_at = now(), updated_at = now(), held = false
   WHERE request_id = p_request_id;
  RETURN jsonb_build_object('ok', true, 'dedup', false, 'status', p_status, 'refunded', v_req.held, 'amount', v_req.amount);
END;
$$;

-- Admin: pending_review -> processing, processing -> paid.
CREATE OR REPLACE FUNCTION pos.wallet_advance_withdrawal(
  p_request_id text, p_to text, p_reference text, p_operator text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE
  v_req pos.customer_wallet_withdrawal_requests;
  v_ref text := nullif(left(btrim(coalesce(p_reference, '')), 120), '');
BEGIN
  IF p_to NOT IN ('processing', 'paid') THEN RAISE EXCEPTION 'Status tujuan tidak valid'; END IF;
  SELECT * INTO v_req FROM pos.customer_wallet_withdrawal_requests WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); END IF;
  IF v_req.status = p_to THEN RETURN jsonb_build_object('ok', true, 'dedup', true, 'status', v_req.status); END IF;

  IF p_to = 'processing' THEN
    IF v_req.status NOT IN ('pending_review', 'approved') THEN RETURN jsonb_build_object('ok', false, 'error', 'INVALID_STATE', 'status', v_req.status); END IF;
    IF NOT v_req.held THEN RETURN jsonb_build_object('ok', false, 'error', 'LEGACY_REQUEST'); END IF;
    UPDATE pos.customer_wallet_withdrawal_requests SET status = 'processing', processing_at = now(), processed_by = p_operator, updated_at = now() WHERE request_id = p_request_id;
    RETURN jsonb_build_object('ok', true, 'dedup', false, 'status', 'processing');
  END IF;

  IF v_req.status <> 'processing' THEN RETURN jsonb_build_object('ok', false, 'error', 'INVALID_STATE', 'status', v_req.status); END IF;
  IF v_ref IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'REFERENCE_REQUIRED'); END IF;
  UPDATE pos.customer_wallets SET held_balance = held_balance - v_req.amount, total_debited = total_debited + v_req.amount, updated_at = now() WHERE customer_id = v_req.customer_id;
  UPDATE pos.customer_wallet_ledger SET status = 'completed' WHERE reference_type = 'withdrawal' AND reference_id = p_request_id AND status = 'pending';
  UPDATE pos.customer_wallet_withdrawal_requests SET status = 'paid', bank_reference = v_ref, paid_at = now(), processed_by = p_operator, held = false, updated_at = now() WHERE request_id = p_request_id;
  RETURN jsonb_build_object('ok', true, 'dedup', false, 'status', 'paid', 'amount', v_req.amount, 'net_amount', v_req.net_amount);
END;
$$;

REVOKE ALL ON FUNCTION pos.wallet_create_withdrawal_request(text, bigint, text, text, text, text, text, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION pos.wallet_close_withdrawal(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION pos.wallet_advance_withdrawal(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pos.wallet_create_withdrawal_request(text, bigint, text, text, text, text, text, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION pos.wallet_close_withdrawal(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION pos.wallet_advance_withdrawal(text, text, text, text) TO service_role;
