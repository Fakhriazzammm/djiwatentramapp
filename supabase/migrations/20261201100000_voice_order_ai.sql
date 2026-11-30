-- Pesan suara pintar: pengaturan AI (Helipod AI Gateway) untuk edge function voice-order-ai.
-- Kunci disimpan di tabel ini (hanya service_role yang bisa membaca), bukan di repo.
CREATE TABLE IF NOT EXISTS pos.voice_ai_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  api_key text,
  model text NOT NULL DEFAULT 'gemini-3-1-flash-lite',
  base_url text NOT NULL DEFAULT 'https://ai.helipod.io/v1',
  daily_limit int NOT NULL DEFAULT 3000 CHECK (daily_limit >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO pos.voice_ai_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE pos.voice_ai_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pos.voice_ai_settings FROM PUBLIC, anon, authenticated;

-- Pemakaian harian untuk membatasi biaya.
CREATE TABLE IF NOT EXISTS pos.voice_ai_usage (
  day date PRIMARY KEY,
  calls int NOT NULL DEFAULT 0
);
ALTER TABLE pos.voice_ai_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pos.voice_ai_usage FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pos.voice_ai_take_quota() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, public AS $$
DECLARE v_limit int; v_calls int;
BEGIN
  SELECT daily_limit INTO v_limit FROM pos.voice_ai_settings WHERE id = 1;
  INSERT INTO pos.voice_ai_usage (day, calls) VALUES ((now() AT TIME ZONE 'Asia/Jakarta')::date, 1)
  ON CONFLICT (day) DO UPDATE SET calls = pos.voice_ai_usage.calls + 1 RETURNING calls INTO v_calls;
  RETURN v_calls <= coalesce(v_limit, 0);
END $$;
REVOKE ALL ON FUNCTION pos.voice_ai_take_quota() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pos.voice_ai_take_quota() TO service_role;
