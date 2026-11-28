-- Apply before the canonical views. Populate this column from authoritative
-- statement metadata before switching live reconciliation to those views.
ALTER TABLE `decisionforge-501312.gst_notices.gstr2b_raw`
ADD COLUMN IF NOT EXISTS recipient_gstin STRING;

-- Optional ordinals preserve first source occurrence within a known import.
ALTER TABLE `decisionforge-501312.gst_notices.purchase_register_raw`
ADD COLUMN IF NOT EXISTS source_row_number INT64;
ALTER TABLE `decisionforge-501312.gst_notices.gstr2b_raw`
ADD COLUMN IF NOT EXISTS source_row_number INT64;

-- Populate only from an actual scoring job and only for the associated source snapshot.
ALTER TABLE `decisionforge-501312.gst_notices.purchase_register_raw`
ADD COLUMN IF NOT EXISTS scored_at TIMESTAMP;
ALTER TABLE `decisionforge-501312.gst_notices.gstr2b_raw`
ADD COLUMN IF NOT EXISTS scored_at TIMESTAMP;
