-- Canonical reconciliation views. Apply the recipient schema migration first.
CREATE OR REPLACE VIEW `decisionforge-501312.gst_notices.reconciliation_matches` AS
WITH pr_source AS (
  SELECT *,
    NULLIF(UPPER(TRIM(client_gstin)), '') AS recipient_key,
    NULLIF(UPPER(TRIM(vendor_gstin)), '') AS vendor_key,
    NULLIF(UPPER(TRIM(invoice_number)), '') AS invoice_key
  FROM `decisionforge-501312.gst_notices.purchase_register_raw`
),
b_source AS (
  SELECT *,
    NULLIF(UPPER(TRIM(recipient_gstin)), '') AS recipient_key,
    NULLIF(UPPER(TRIM(vendor_gstin)), '') AS vendor_key,
    NULLIF(UPPER(TRIM(invoice_number)), '') AS invoice_key
  FROM `decisionforge-501312.gst_notices.gstr2b_raw`
),
pr_ranked AS (
  SELECT *,
    ROW_NUMBER() OVER (
      PARTITION BY recipient_key, vendor_key, invoice_key
      ORDER BY CASE WHEN taxable_value IS NULL OR total_itc_claimed IS NULL OR (
        (COALESCE(taxable_value > 0, FALSE) OR COALESCE(total_itc_claimed > 0, FALSE) OR COALESCE(cgst > 0, FALSE) OR COALESCE(sgst > 0, FALSE) OR COALESCE(igst > 0, FALSE))
        AND (COALESCE(taxable_value < 0, FALSE) OR COALESCE(total_itc_claimed < 0, FALSE) OR COALESCE(cgst < 0, FALSE) OR COALESCE(sgst < 0, FALSE) OR COALESCE(igst < 0, FALSE))
      ) THEN 1 ELSE 0 END,
      CASE WHEN source_row_number IS NULL THEN 1 ELSE 0 END, source_row_number, invoice_date, invoice_id
    ) AS pr_index,
    COUNT(*) OVER (PARTITION BY recipient_key, vendor_key, invoice_key) AS dup_count
  FROM pr_source
),
b_ranked AS (
  SELECT *,
    ROW_NUMBER() OVER (
      PARTITION BY recipient_key, vendor_key, invoice_key
      ORDER BY CASE WHEN taxable_value IS NULL OR itc_available IS NULL OR (
        (COALESCE(taxable_value > 0, FALSE) OR COALESCE(itc_available > 0, FALSE) OR COALESCE(cgst > 0, FALSE) OR COALESCE(sgst > 0, FALSE) OR COALESCE(igst > 0, FALSE))
        AND (COALESCE(taxable_value < 0, FALSE) OR COALESCE(itc_available < 0, FALSE) OR COALESCE(cgst < 0, FALSE) OR COALESCE(sgst < 0, FALSE) OR COALESCE(igst < 0, FALSE))
      ) THEN 1 ELSE 0 END,
      CASE WHEN source_row_number IS NULL THEN 1 ELSE 0 END, source_row_number, invoice_date, gstr2b_id
    ) AS b_index
  FROM b_source
),
paired AS (
  SELECT
    COALESCE(p.recipient_key, b.recipient_key) AS client_gstin,
    COALESCE(p.vendor_key, b.vendor_key) AS vendor_gstin,
    COALESCE(p.invoice_key, b.invoice_key) AS invoice_number,
    p.invoice_id, b.gstr2b_id, p.vendor_name, p.pr_index, b.b_index,
    p.source_row_number AS pr_source_row_number, b.source_row_number AS b_source_row_number,
    CASE WHEN p.pr_index IS NOT NULL THEN p.scored_at ELSE b.scored_at END AS scored_at,
    COALESCE(p.dup_count, 0) AS dup_count,
    p.invoice_date AS pr_invoice_date, b.invoice_date AS b_invoice_date,
    CASE
      WHEN COALESCE(REGEXP_CONTAINS(CAST(p.invoice_date AS STRING), r'^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'), FALSE)
      THEN FORMAT_DATE('%Y-%m', p.invoice_date)
    END AS pr_month,
    p.taxable_value AS pr_taxable_value, b.taxable_value AS b_taxable_value,
    p.cgst AS pr_cgst, b.cgst AS b_cgst, p.sgst AS pr_sgst, b.sgst AS b_sgst,
    p.igst AS pr_igst, b.igst AS b_igst,
    p.total_itc_claimed AS pr_total_itc_claimed, b.itc_available AS b_itc_available,
    TRIM(b.filing_period) AS filing_period,
    (COALESCE(p.taxable_value > 0, FALSE) OR COALESCE(p.total_itc_claimed > 0, FALSE) OR COALESCE(p.cgst > 0, FALSE) OR COALESCE(p.sgst > 0, FALSE) OR COALESCE(p.igst > 0, FALSE)) AS pr_has_pos,
    (COALESCE(p.taxable_value < 0, FALSE) OR COALESCE(p.total_itc_claimed < 0, FALSE) OR COALESCE(p.cgst < 0, FALSE) OR COALESCE(p.sgst < 0, FALSE) OR COALESCE(p.igst < 0, FALSE)) AS pr_has_neg,
    (COALESCE(b.taxable_value > 0, FALSE) OR COALESCE(b.itc_available > 0, FALSE) OR COALESCE(b.cgst > 0, FALSE) OR COALESCE(b.sgst > 0, FALSE) OR COALESCE(b.igst > 0, FALSE)) AS b_has_pos,
    (COALESCE(b.taxable_value < 0, FALSE) OR COALESCE(b.itc_available < 0, FALSE) OR COALESCE(b.cgst < 0, FALSE) OR COALESCE(b.sgst < 0, FALSE) OR COALESCE(b.igst < 0, FALSE)) AS b_has_neg
  FROM pr_ranked AS p
  FULL OUTER JOIN b_ranked AS b
    ON p.recipient_key = b.recipient_key
   AND p.vendor_key = b.vendor_key
   AND p.invoice_key = b.invoice_key
   AND p.pr_index = 1
   AND b.b_index = 1
   AND REGEXP_CONTAINS(p.recipient_key, r'^(0[1-9]|[12][0-9]|3[0-7])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
   AND REGEXP_CONTAINS(p.vendor_key, r'^(0[1-9]|[12][0-9]|3[0-7])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
),
facts AS (
  SELECT *,
    ROW_NUMBER() OVER (
      PARTITION BY client_gstin, vendor_gstin, invoice_number
      ORDER BY CASE WHEN pr_index IS NULL THEN 1 ELSE 0 END, pr_index, b_index
    ) AS occurrence_index,
    ABS(pr_taxable_value - b_taxable_value) AS taxable_diff,
    pr_total_itc_claimed - b_itc_available AS itc_variance,
    (pr_has_neg AND NOT pr_has_pos) AS pr_credit,
    (b_has_neg AND NOT b_has_pos) AS b_credit,
    ((pr_has_neg AND NOT pr_has_pos) OR (b_has_neg AND NOT b_has_pos))
      AND (pr_index IS NULL OR b_index IS NULL OR ((pr_has_neg AND NOT pr_has_pos) AND (b_has_neg AND NOT b_has_pos))) AS is_credit_adjustment,
    CASE
      WHEN NOT COALESCE(REGEXP_CONTAINS(vendor_gstin, r'^(0[1-9]|[12][0-9]|3[0-7])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'), FALSE) THEN 'INVALID_GSTIN'
      WHEN NOT COALESCE(REGEXP_CONTAINS(client_gstin, r'^(0[1-9]|[12][0-9]|3[0-7])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'), FALSE) THEN 'UNKNOWN_RECIPIENT'
      WHEN invoice_number IS NULL THEN 'UNKNOWN_INVOICE'
      WHEN (pr_index IS NOT NULL AND (pr_taxable_value IS NULL OR pr_total_itc_claimed IS NULL OR (pr_has_pos AND pr_has_neg)))
        OR (b_index IS NOT NULL AND (b_taxable_value IS NULL OR b_itc_available IS NULL OR (b_has_pos AND b_has_neg))) THEN 'UNKNOWN_AMOUNT'
      WHEN b_index IS NOT NULL AND (
        NOT COALESCE(REGEXP_CONTAINS(filing_period, r'^[0-9]{4}-(0[1-9]|1[0-2])$'), FALSE)
        OR SUBSTR(filing_period, 1, 4) = '0000'
        OR (pr_index IS NOT NULL AND pr_month IS NULL)
      ) THEN 'UNKNOWN_PERIOD'
    END AS flag_type
  FROM paired
),
classified AS (
  SELECT *,
    CASE
      WHEN flag_type IS NOT NULL OR is_credit_adjustment THEN NULL
      WHEN pr_index > 1 THEN 'DUPLICATE_CLAIM'
      WHEN b_index IS NULL THEN 'MISSING_IN_2B'
      WHEN pr_index IS NULL THEN 'MISSING_IN_REGISTER'
      WHEN taxable_diff > 100 OR ABS(itc_variance) > 100 OR (pr_credit != b_credit) THEN 'AMOUNT_MISMATCH'
      WHEN filing_period = pr_month THEN 'CLEAN_MATCH'
      ELSE 'TIMING_DIFFERENCE'
    END AS mismatch_type
  FROM facts
)
SELECT
  LOWER(TO_HEX(SHA256(TO_JSON_STRING([
    'source-v2', COALESCE(client_gstin, ''), COALESCE(vendor_gstin, ''), COALESCE(invoice_number, ''),
    CASE WHEN pr_index IS NOT NULL THEN 'PR' ELSE '2B' END,
    CASE
      WHEN pr_index IS NOT NULL AND NULLIF(TRIM(invoice_id), '') IS NOT NULL THEN 'id:' || TRIM(invoice_id)
      WHEN pr_index IS NULL AND NULLIF(TRIM(gstr2b_id), '') IS NOT NULL THEN 'id:' || TRIM(gstr2b_id)
      ELSE 'row:' || COALESCE(CAST(COALESCE(pr_source_row_number, b_source_row_number) AS STRING), '')
    END,
    CASE WHEN pr_index IS NOT NULL THEN COALESCE(pr_month, '') ELSE COALESCE(filing_period, '') END
  ])))) AS reconciliation_id,
  occurrence_index, client_gstin, vendor_gstin, invoice_number, invoice_id, gstr2b_id, vendor_name,
  pr_invoice_date, b_invoice_date, pr_taxable_value, b_taxable_value, scored_at,
  pr_cgst, b_cgst, pr_sgst, b_sgst, pr_igst, b_igst, pr_total_itc_claimed, b_itc_available, filing_period,
  dup_count, taxable_diff, ABS(itc_variance) AS tax_diff, itc_variance, mismatch_type,
  flag_type, flag_type IS NOT NULL AS is_data_quality_flag,
  is_credit_adjustment,
  CASE WHEN is_credit_adjustment AND pr_credit THEN pr_total_itc_claimed END AS pr_adjustment_itc,
  CASE WHEN is_credit_adjustment AND b_credit THEN b_itc_available END AS b_adjustment_itc,
  CASE WHEN mismatch_type IN ('MISSING_IN_2B', 'AMOUNT_MISMATCH', 'DUPLICATE_CLAIM') AND pr_total_itc_claimed > 0
       THEN pr_total_itc_claimed ELSE 0 END AS itc_at_risk,
  CASE
    WHEN mismatch_type = 'MISSING_IN_2B' AND pr_total_itc_claimed > 50000 THEN 'CRITICAL'
    WHEN mismatch_type = 'MISSING_IN_2B' OR (mismatch_type = 'AMOUNT_MISMATCH' AND pr_total_itc_claimed > 25000) THEN 'HIGH'
    WHEN mismatch_type IN ('AMOUNT_MISMATCH', 'DUPLICATE_CLAIM') THEN 'MEDIUM'
    WHEN mismatch_type IN ('TIMING_DIFFERENCE', 'MISSING_IN_REGISTER') THEN 'LOW'
    WHEN mismatch_type = 'CLEAN_MATCH' THEN 'NONE'
  END AS risk_label
FROM classified;

CREATE OR REPLACE VIEW `decisionforge-501312.gst_notices.reconciliation_risk_ranked` AS
SELECT *
FROM `decisionforge-501312.gst_notices.reconciliation_matches`
WHERE risk_label IS NOT NULL;

CREATE OR REPLACE VIEW `decisionforge-501312.gst_notices.reconciliation_summary_by_client` AS
SELECT
  client_gstin,
  COUNTIF(risk_label IS NOT NULL) AS total_invoice_count,
  COUNTIF(mismatch_type = 'CLEAN_MATCH') AS clean_match_count,
  COUNTIF(mismatch_type = 'TIMING_DIFFERENCE') AS timing_difference_count,
  COUNTIF(mismatch_type = 'MISSING_IN_2B') AS missing_in_2b_count,
  COUNTIF(mismatch_type = 'AMOUNT_MISMATCH') AS amount_mismatch_count,
  COUNTIF(mismatch_type = 'MISSING_IN_REGISTER') AS missing_in_register_count,
  COUNTIF(mismatch_type = 'DUPLICATE_CLAIM') AS duplicate_claim_count,
  COUNTIF(flag_type = 'INVALID_GSTIN') AS invalid_gstin_count,
  COUNTIF(is_credit_adjustment) AS credit_adjustment_count,
  SUM(pr_adjustment_itc) AS pr_adjustment_itc,
  SUM(b_adjustment_itc) AS b_adjustment_itc,
  SUM(itc_at_risk) AS total_itc_at_risk
FROM `decisionforge-501312.gst_notices.reconciliation_matches`
GROUP BY client_gstin;

CREATE OR REPLACE VIEW `decisionforge-501312.gst_notices.data_quality_flags` AS
SELECT
  reconciliation_id, flag_type, invoice_id, gstr2b_id, client_gstin, vendor_gstin, invoice_number,
  CASE flag_type
    WHEN 'INVALID_GSTIN' THEN 'Vendor GSTIN is missing or structurally invalid.'
    WHEN 'UNKNOWN_RECIPIENT' THEN 'Recipient GSTIN is missing or structurally invalid.'
    WHEN 'UNKNOWN_INVOICE' THEN 'Invoice number is missing.'
    WHEN 'UNKNOWN_AMOUNT' THEN 'Taxable value or ITC is missing or invalid on a present source row.'
    WHEN 'UNKNOWN_PERIOD' THEN 'The GSTR-2B filing period or Purchase Register invoice date is missing or invalid.'
  END AS validation_error,
  CASE WHEN invoice_id IS NOT NULL THEN 'purchase_register' ELSE 'gstr2b' END AS source,
  COALESCE(pr_invoice_date, b_invoice_date) AS invoice_date
FROM `decisionforge-501312.gst_notices.reconciliation_matches`
WHERE is_data_quality_flag;

CREATE OR REPLACE VIEW `decisionforge-501312.gst_notices.vendor_compliance_summary` AS
SELECT
  vendor_gstin, MAX(vendor_name) AS vendor_name, COUNT(*) AS total_invoices,
  COUNTIF(mismatch_type = 'CLEAN_MATCH') AS clean_matches,
  COUNTIF(mismatch_type = 'MISSING_IN_2B') AS missing_in_2b,
  COUNTIF(mismatch_type = 'AMOUNT_MISMATCH') AS amount_mismatches,
  COUNTIF(mismatch_type = 'TIMING_DIFFERENCE') AS timing_differences,
  COUNTIF(mismatch_type = 'DUPLICATE_CLAIM') AS duplicate_claims,
  ROUND(SUM(itc_at_risk), 2) AS total_itc_at_risk,
  ROUND(100.0 * COUNTIF(mismatch_type = 'CLEAN_MATCH') / COUNT(*), 1) AS match_rate
FROM `decisionforge-501312.gst_notices.reconciliation_risk_ranked`
GROUP BY vendor_gstin;
