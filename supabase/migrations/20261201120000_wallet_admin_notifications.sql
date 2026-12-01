-- Customer-facing notifications for admin wallet adjustments.
-- Before this, `pos.wallet_admin_adjust` moved money silently: the ledger
-- recorded the entry but the customer app had nothing to show. Admin credits
-- and debits now create a dedicated notification in the same transaction, so a
-- failed notification can never leave the balance and the inbox out of sync.

ALTER TABLE public.pos_notifications
  DROP CONSTRAINT IF EXISTS pos_notifications_notification_type_check;

ALTER TABLE public.pos_notifications
  ADD CONSTRAINT pos_notifications_notification_type_check CHECK (
    notification_type = ANY (ARRAY[
      'order_cashier_pending', 'order_mayar_pending', 'order_paid',
      'order_payment_failed', 'order_cancelled',
      'admin_info', 'admin_briefing',
      'wallet_transfer_sent', 'wallet_transfer_received',
      'wallet_admin_credit', 'wallet_admin_debit',
      'jumat_berkah_paid', 'jumat_berkah_admin', 'jumat_berkah_report',
      'djuni_bakery_paid', 'djuni_bakery_admin', 'djuni_bakery_ready', 'djuni_bakery_completed'
    ])
  );

-- The customer inbox query filters by target + wallet type; keep the partial
-- index in step with the new admin-adjustment types.
DROP INDEX IF EXISTS public.pos_notifications_wallet_target_idx;

CREATE INDEX IF NOT EXISTS pos_notifications_wallet_target_idx
  ON public.pos_notifications (target_user_id, created_at DESC)
  WHERE notification_type IN (
    'wallet_transfer_sent', 'wallet_transfer_received',
    'wallet_admin_credit', 'wallet_admin_debit'
  );

CREATE OR REPLACE FUNCTION pos.wallet_admin_adjust(
  p_customer_id text,
  p_amount bigint,
  p_direction text,
  p_note text,
  p_created_by text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_wallet pos.customer_wallets; v_balance bigint; v_amount_label text;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Nominal adjustment tidak valid'; END IF;
  IF p_direction NOT IN ('credit', 'debit') THEN RAISE EXCEPTION 'Arah adjustment tidak valid'; END IF;
  IF coalesce(trim(p_note), '') = '' THEN RAISE EXCEPTION 'Alasan adjustment wajib diisi'; END IF;
  IF coalesce(trim(p_created_by), '') = '' THEN RAISE EXCEPTION 'Operator wajib diisi'; END IF;
  IF EXISTS (SELECT 1 FROM pos.customer_wallet_ledger WHERE idempotency_key = p_idempotency_key) THEN
    RETURN jsonb_build_object('ok', true, 'dedup', true);
  END IF;
  PERFORM pos.wallet_ensure(p_customer_id);
  SELECT * INTO v_wallet FROM pos.customer_wallets WHERE customer_id = p_customer_id FOR UPDATE;
  IF v_wallet.status <> 'active' THEN RAISE EXCEPTION 'Wallet sedang diblokir'; END IF;
  IF p_direction = 'debit' AND v_wallet.available_balance < p_amount THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INSUFFICIENT_BALANCE');
  END IF;
  v_balance := CASE WHEN p_direction = 'credit' THEN v_wallet.available_balance + p_amount ELSE v_wallet.available_balance - p_amount END;
  v_amount_label := 'Rp' || translate(to_char(p_amount, 'FM999G999G999G999G999'), ',', '.');
  UPDATE pos.customer_wallets
  SET available_balance = v_balance,
      total_credited = total_credited + CASE WHEN p_direction = 'credit' THEN p_amount ELSE 0 END,
      total_debited = total_debited + CASE WHEN p_direction = 'debit' THEN p_amount ELSE 0 END,
      updated_at = now()
  WHERE customer_id = p_customer_id;
  INSERT INTO pos.customer_wallet_ledger(customer_id, amount, direction, balance_after, status, transaction_type, reference_type, reference_id, idempotency_key, note, created_by)
  VALUES (p_customer_id, p_amount, p_direction, v_balance, 'completed', 'adjustment', 'admin', p_created_by, p_idempotency_key, p_note, p_created_by);

  -- Same transaction as the balance change: the customer inbox can never show
  -- a movement that did not happen, and a retry cannot duplicate the message.
  INSERT INTO public.pos_notifications(
    notification_type, priority, title, message, target_user_id, dedupe_key,
    action_type, action_payload, created_by, source, source_app, source_module,
    entity_type, is_active
  ) VALUES (
    CASE WHEN p_direction = 'credit' THEN 'wallet_admin_credit' ELSE 'wallet_admin_debit' END,
    'normal',
    CASE WHEN p_direction = 'credit' THEN 'Saldo Djiwa Pay kamu bertambah' ELSE 'Saldo Djiwa Pay kamu berkurang' END,
    CASE WHEN p_direction = 'credit'
      THEN format('Admin Djiwa Tentram menambahkan saldo %s ke dompet Djiwa Pay kamu. Buka menu Saldo untuk melihat saldo terbaru.', v_amount_label)
      ELSE format('Admin Djiwa Tentram mengurangi saldo %s dari dompet Djiwa Pay kamu. Buka menu Saldo untuk melihat rinciannya.', v_amount_label)
    END,
    p_customer_id,
    'wallet-admin-' || p_direction || ':' || p_idempotency_key,
    'open_wallet_transaction',
    jsonb_build_object('route', '/saldo'),
    p_created_by,
    'admin',
    'customer',
    'wallet',
    'wallet_ledger',
    true
  )
  ON CONFLICT (dedupe_key) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'dedup', false, 'balance', v_balance);
END;
$$;

GRANT EXECUTE ON FUNCTION pos.wallet_admin_adjust(text, bigint, text, text, text, text) TO service_role;
