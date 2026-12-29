-- ============================================================================
-- 227: GL şema catch-up (kiracıda 225 başka dosyaya ait olabilir)
-- ============================================================================
-- Kart:  rex_{firm}_gl_accounts
-- Hareket: rex_{firm}_{period}_gl_journal_headers + _gl_journal_lines
-- TDHP seed: temel hesaplar (100,102,120,153,320,600,730…)
--
-- Faz 1: şema + mizan sorgusu. Otomatik yevmiye bridge (POS/fatura → GL) sonra.
-- Idempotent. Catch-up döngüleri psql / db:migrate ile çalışır.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- INIT: firma kartı gl_accounts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.INIT_GL_FIRM_TABLES(p_firm_nr VARCHAR)
RETURNS void AS $$
DECLARE
  v_firm TEXT := lower(trim(p_firm_nr));
  v_tbl  TEXT;
BEGIN
  IF length(v_firm) <= 3 THEN
    v_firm := lpad(v_firm, 3, '0');
  END IF;

  v_tbl := 'rex_' || v_firm || '_gl_accounts';

  EXECUTE format($sql$
    CREATE TABLE IF NOT EXISTS public.%I (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      firm_nr       VARCHAR(10) NOT NULL,
      code          VARCHAR(50) NOT NULL,
      name          VARCHAR(255) NOT NULL,
      parent_code   VARCHAR(50),
      account_type  VARCHAR(20) NOT NULL,
      level         INTEGER NOT NULL DEFAULT 1,
      balance_type  VARCHAR(10) NOT NULL DEFAULT 'debit',
      is_detail     BOOLEAN NOT NULL DEFAULT true,
      is_active     BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (firm_nr, code)
    )
  $sql$, v_tbl);

  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (firm_nr, parent_code)',
    v_tbl || '_parent_idx', v_tbl
  );
  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (firm_nr, account_type, is_active)',
    v_tbl || '_type_idx', v_tbl
  );

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon', v_tbl);
  END IF;

  PERFORM public.SEED_GL_TDHP(v_firm);
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- TDHP temel seed (ON CONFLICT DO NOTHING)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.SEED_GL_TDHP(p_firm_nr VARCHAR)
RETURNS void AS $$
DECLARE
  v_firm TEXT := lower(trim(p_firm_nr));
  v_tbl  TEXT;
BEGIN
  IF length(v_firm) <= 3 THEN
    v_firm := lpad(v_firm, 3, '0');
  END IF;

  v_tbl := 'rex_' || v_firm || '_gl_accounts';
  IF to_regclass('public.' || v_tbl) IS NULL THEN
    RETURN;
  END IF;

  -- account_type: asset|liability|equity|income|expense
  -- balance_type: debit|credit
  EXECUTE format($sql$
    INSERT INTO public.%I
      (firm_nr, code, name, parent_code, account_type, level, balance_type, is_detail, is_active)
    VALUES
      (%L, '100',   'KASA',                              NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '101',   'ALINAN ÇEKLER',                     NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '102',   'BANKALAR',                          NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '108',   'KREDİ KARTI ALACAKLARI',            NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '120',   'ALICILAR (MÜŞTERİLER)',             NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '121',   'VERİLEN ÇEK VE SENETLER',           NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '136',   'PERSONEL BORÇLANMALARI (AVANSLAR)', NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '153',   'TİCARİ MALLAR',                     NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '180',   'GELECEK AYLARA AİT GİDERLER',       NULL,  'asset',     1, 'debit',  true,  true),
      (%L, '300',   'BANKA KREDİLERİ',                   NULL,  'liability', 1, 'credit', true,  true),
      (%L, '320',   'SATICILAR',                         NULL,  'liability', 1, 'credit', true,  true),
      (%L, '335',   'ORTAKLAR (ŞİRKET ORTAKLARI)',       NULL,  'liability', 1, 'credit', false, true),
      (%L, '335.10','Ana Ortak (Sermaye)',               '335', 'liability', 2, 'credit', true,  true),
      (%L, '335.20','Diğer Ortaklar',                    '335', 'liability', 2, 'credit', true,  true),
      (%L, '360',   'ÖDENECEK VERGİLER',                 NULL,  'liability', 1, 'credit', true,  true),
      (%L, '500',   'SERMAYE',                           NULL,  'equity',    1, 'credit', true,  true),
      (%L, '570',   'GEÇMİŞ YIL KARLARI',                NULL,  'equity',    1, 'credit', true,  true),
      (%L, '580',   'GEÇMİŞ YIL ZARARLARI',              NULL,  'equity',    1, 'debit',  true,  true),
      (%L, '590',   'DÖNEM NET KARI',                    NULL,  'equity',    1, 'credit', true,  true),
      (%L, '591',   'DÖNEM NET ZARARI',                  NULL,  'equity',    1, 'debit',  true,  true),
      (%L, '600',   'YURTİÇİ SATIŞLAR',                  NULL,  'income',    1, 'credit', true,  true),
      (%L, '601',   'YURTDIŞI SATIŞLAR',                 NULL,  'income',    1, 'credit', true,  true),
      (%L, '602',   'HİZMET GELİRLERİ',                  NULL,  'income',    1, 'credit', true,  true),
      (%L, '610',   'SATIŞ İSKONTOLARI (-)',             NULL,  'income',    1, 'debit',  true,  true),
      (%L, '611',   'SATIŞ İADELERİ (-)',                NULL,  'income',    1, 'debit',  true,  true),
      (%L, '640',   'FAİZ GELİRLERİ',                    NULL,  'income',    1, 'credit', true,  true),
      (%L, '642',   'KUR FARKI GELİRLERİ',               NULL,  'income',    1, 'credit', true,  true),
      (%L, '710',   'TİCARİ MALLAR ALIŞ BEDELİ',         NULL,  'expense',   1, 'debit',  true,  true),
      (%L, '720',   'ALIŞ İSKONTOLARI (-)',              NULL,  'expense',   1, 'credit', true,  true),
      (%L, '730',   'GENEL YÖNETİM GİDERLERİ',           NULL,  'expense',   1, 'debit',  true,  true),
      (%L, '740',   'PAZARLAMA GİDERLERİ',               NULL,  'expense',   1, 'debit',  true,  true),
      (%L, '750',   'PERSONEL GİDERLERİ',                NULL,  'expense',   1, 'debit',  true,  true),
      (%L, '760',   'KİRA GİDERLERİ',                    NULL,  'expense',   1, 'debit',  true,  true),
      (%L, '770',   'ELEKTRİK SU GAZ GİDERLERİ',         NULL,  'expense',   1, 'debit',  true,  true),
      (%L, '780',   'FAİZ GİDERLERİ',                    NULL,  'expense',   1, 'debit',  true,  true),
      (%L, '781',   'KUR FARKI GİDERLERİ',               NULL,  'expense',   1, 'debit',  true,  true)
    ON CONFLICT (firm_nr, code) DO NOTHING
  $sql$,
    v_tbl,
    v_firm, v_firm, v_firm, v_firm, v_firm, v_firm, v_firm, v_firm, v_firm,
    v_firm, v_firm, v_firm, v_firm, v_firm, v_firm,
    v_firm, v_firm, v_firm, v_firm, v_firm,
    v_firm, v_firm, v_firm, v_firm, v_firm, v_firm, v_firm,
    v_firm, v_firm, v_firm, v_firm, v_firm, v_firm, v_firm, v_firm, v_firm
  );
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- INIT: dönem yevmiye header + lines
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.INIT_GL_PERIOD_TABLES(
  p_firm_nr VARCHAR,
  p_period_nr VARCHAR
)
RETURNS void AS $$
DECLARE
  v_firm   TEXT := lower(trim(p_firm_nr));
  v_period TEXT := lower(trim(p_period_nr));
  v_prefix TEXT;
  v_hdr    TEXT;
  v_line   TEXT;
BEGIN
  IF length(v_firm) <= 3 THEN
    v_firm := lpad(v_firm, 3, '0');
  END IF;
  IF length(v_period) <= 2 THEN
    v_period := lpad(v_period, 2, '0');
  END IF;

  v_prefix := 'rex_' || v_firm || '_' || v_period;
  v_hdr := v_prefix || '_gl_journal_headers';
  v_line := v_prefix || '_gl_journal_lines';

  EXECUTE format($sql$
    CREATE TABLE IF NOT EXISTS public.%I (
      id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      firm_nr        VARCHAR(10) NOT NULL,
      period_nr      VARCHAR(10) NOT NULL,
      fiche_no       VARCHAR(50),
      fiche_date     DATE NOT NULL DEFAULT CURRENT_DATE,
      fiche_type     VARCHAR(30) NOT NULL DEFAULT 'normal',
      description    TEXT,
      total_debit    DECIMAL(15,2) NOT NULL DEFAULT 0,
      total_credit   DECIMAL(15,2) NOT NULL DEFAULT 0,
      is_balanced    BOOLEAN NOT NULL DEFAULT false,
      status         VARCHAR(20) NOT NULL DEFAULT 'posted',
      source_module  VARCHAR(50),
      source_id      UUID,
      created_by     VARCHAR(100),
      created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT %I CHECK (total_debit >= 0 AND total_credit >= 0),
      CONSTRAINT %I CHECK (
        status <> 'posted'
        OR (is_balanced = true AND total_debit = total_credit)
      )
    )
  $sql$,
    v_hdr,
    v_hdr || '_amt_chk',
    v_hdr || '_bal_chk'
  );

  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (firm_nr, period_nr, fiche_date)',
    v_hdr || '_date_idx', v_hdr
  );
  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (status, fiche_type)',
    v_hdr || '_status_idx', v_hdr
  );
  EXECUTE format(
    'CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I (firm_nr, period_nr, fiche_no) WHERE fiche_no IS NOT NULL',
    v_hdr || '_fiche_uidx', v_hdr
  );

  EXECUTE format($sql$
    CREATE TABLE IF NOT EXISTS public.%I (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      header_id     UUID NOT NULL REFERENCES public.%I(id) ON DELETE CASCADE,
      line_no       INTEGER NOT NULL DEFAULT 1,
      account_code  VARCHAR(50) NOT NULL,
      account_name  VARCHAR(255),
      debit         DECIMAL(15,2) NOT NULL DEFAULT 0,
      credit        DECIMAL(15,2) NOT NULL DEFAULT 0,
      description   TEXT,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT %I CHECK (debit >= 0 AND credit >= 0),
      CONSTRAINT %I CHECK (NOT (debit > 0 AND credit > 0))
    )
  $sql$,
    v_line, v_hdr,
    v_line || '_amt_chk',
    v_line || '_side_chk'
  );

  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (header_id, line_no)',
    v_line || '_hdr_idx', v_line
  );
  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (account_code)',
    v_line || '_acct_idx', v_line
  );

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon', v_hdr);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon', v_line);
  END IF;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- CREATE_FIRM_TABLES sarmalayıcı — yeni firmada gl_accounts
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'create_firm_tables__impl'
  ) AND EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'create_firm_tables'
       AND pg_get_function_identity_arguments(p.oid) = 'p_firm_nr character varying'
  ) THEN
    ALTER FUNCTION public.create_firm_tables(character varying)
      RENAME TO create_firm_tables__impl;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_firm_tables(p_firm_nr VARCHAR)
RETURNS void AS $$
DECLARE
  v_firm TEXT := lower(trim(p_firm_nr));
  v_tbl  TEXT;
BEGIN
  IF to_regprocedure('public.create_firm_tables__impl(character varying)') IS NOT NULL THEN
    PERFORM public.create_firm_tables__impl(p_firm_nr);
  END IF;

  IF length(v_firm) <= 3 THEN
    v_firm := lpad(v_firm, 3, '0');
  END IF;

  -- Önceki sarmalayıcı garantileri (151 plu_code + 217 safe_stock)
  v_tbl := 'rex_' || v_firm || '_products';
  IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS plu_code VARCHAR(20)',
      v_tbl
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS safe_stock DECIMAL(15,2) DEFAULT 0',
      v_tbl
    );
  END IF;

  PERFORM public.INIT_GL_FIRM_TABLES(v_firm);
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- CREATE_PERIOD_TABLES sarmalayıcı — yeni dönemde yevmiye tabloları
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'create_period_tables__impl'
  ) AND EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'create_period_tables'
       AND pg_get_function_identity_arguments(p.oid) =
           'p_firm_nr character varying, p_period_nr character varying'
  ) THEN
    ALTER FUNCTION public.create_period_tables(character varying, character varying)
      RENAME TO create_period_tables__impl;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_period_tables(
  p_firm_nr VARCHAR,
  p_period_nr VARCHAR
)
RETURNS void AS $$
DECLARE
  v_firm   TEXT := lower(trim(p_firm_nr));
  v_period TEXT := lower(trim(p_period_nr));
  v_tbl    TEXT;
BEGIN
  IF to_regprocedure('public.create_period_tables__impl(character varying, character varying)') IS NOT NULL THEN
    PERFORM public.create_period_tables__impl(p_firm_nr, p_period_nr);
  END IF;

  IF length(v_firm) <= 3 THEN
    v_firm := lpad(v_firm, 3, '0');
  END IF;
  IF length(v_period) <= 2 THEN
    v_period := lpad(v_period, 2, '0');
  END IF;

  -- Önceki sarmalayıcı garantisi (151 sale_items.item_type)
  v_tbl := 'rex_' || v_firm || '_' || v_period || '_sale_items';
  IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS item_type VARCHAR(20) DEFAULT %L',
      v_tbl,
      'Malzeme'
    );
  END IF;

  PERFORM public.INIT_GL_PERIOD_TABLES(v_firm, v_period);
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- Catch-up: mevcut firmalar (products kartı varsa)
-- ---------------------------------------------------------------------------
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT DISTINCT
      (regexp_match(tablename, '^rex_([0-9a-z]+)_products$'))[1] AS firm_nr
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename ~ '^rex_[0-9a-z]+_products$'
  LOOP
    IF r.firm_nr IS NOT NULL THEN
      PERFORM public.INIT_GL_FIRM_TABLES(r.firm_nr);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Catch-up: mevcut dönemler (cash_lines / sales)
-- ---------------------------------------------------------------------------
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT DISTINCT
      (regexp_match(tablename, '^rex_([0-9a-z]+)_([0-9a-z]+)_cash_lines$'))[1] AS firm_nr,
      (regexp_match(tablename, '^rex_([0-9a-z]+)_([0-9a-z]+)_cash_lines$'))[2] AS period_nr
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename ~ '^rex_[0-9a-z]+_[0-9a-z]+_cash_lines$'
  LOOP
    IF r.firm_nr IS NOT NULL AND r.period_nr IS NOT NULL THEN
      PERFORM public.INIT_GL_PERIOD_TABLES(r.firm_nr, r.period_nr);
    END IF;
  END LOOP;

  FOR r IN
    SELECT DISTINCT
      (regexp_match(tablename, '^rex_([0-9a-z]+)_([0-9a-z]+)_sales$'))[1] AS firm_nr,
      (regexp_match(tablename, '^rex_([0-9a-z]+)_([0-9a-z]+)_sales$'))[2] AS period_nr
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename ~ '^rex_[0-9a-z]+_[0-9a-z]+_sales$'
  LOOP
    IF r.firm_nr IS NOT NULL AND r.period_nr IS NOT NULL THEN
      PERFORM public.INIT_GL_PERIOD_TABLES(r.firm_nr, r.period_nr);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
