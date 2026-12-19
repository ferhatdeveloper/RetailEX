-- Migration: Add color column to categories table
-- For beauty module category color display

-- Firma bazlı category tablolarına color kolonu ekle
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOR tbl IN 
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public' 
          AND table_name LIKE 'rex_%_categories'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS color VARCHAR(20) DEFAULT NULL',
            tbl
        );
    END LOOP;
END
$$;

-- Ortak categories tablosu varsa
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS color VARCHAR(20) DEFAULT NULL;
