-- 020_matthew_public_holidays.sql
-- Run once after 019. Safe to run more than once.
--
-- public_holidays: Singapore public holidays copied from the Ministry of Manpower's
--   dataset on data.gov.sg (utils/holidaySync.js refreshes it twice a day).
--   close_dojos is false when an admin chose to keep the dojos open that day.
-- holiday_settings: one row. auto_close turns automatic holiday closures on or off,
--   and the last_* columns record the most recent refresh.
-- dojo_closures.is_automatic marks closures made by the holiday sync.

BEGIN;

CREATE TABLE IF NOT EXISTS public_holidays (
    holiday_date  DATE PRIMARY KEY,
    name          VARCHAR(120) NOT NULL,
    close_dojos   BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS holiday_settings (
    id              INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    auto_close      BOOLEAN NOT NULL DEFAULT TRUE,
    last_synced_at  TIMESTAMPTZ,
    last_source     VARCHAR(40),
    last_error      TEXT
);
INSERT INTO holiday_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE dojo_closures ADD COLUMN IF NOT EXISTS is_automatic BOOLEAN NOT NULL DEFAULT FALSE;

COMMIT;
