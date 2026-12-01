-- FSDP-113 (Check in with a code when the camera doesn't work).
-- Lets attendance.method also be 'code', for students who typed the 6-digit
-- code shown under the QR instead of scanning it.
-- Only the rule on this column changes: every existing row ('qr' or 'manual')
-- still passes, and no data is changed.

ALTER TABLE attendance DROP CONSTRAINT IF EXISTS attendance_method_check;
ALTER TABLE attendance ADD CONSTRAINT attendance_method_check
  CHECK (method IN ('qr', 'manual', 'code'));
