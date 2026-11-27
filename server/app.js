const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const os = require('node:os');
const { spawnSync } = require('child_process');
const multer = require('multer');
const crypto = require('crypto');
const { getFallbackExplanation, getFallbackCommunication, generateCommunicationDraft } = require('../pipeline/aiService.js');

const { demoMode, tagDemoResponses, unavailable, benchmark } = require('./data-source.js');

const { createReadCache, demoIdentity, GSTIN, RISK_ORDER } = require('./read-contract.js');
const viewContract = require('./view-contract.json');
const columns = view => viewContract[view].join(', ');
const ROOT = path.join(__dirname, '..');
const ORDER = "CASE risk_label WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 WHEN 'LOW' THEN 4 ELSE 5 END, itc_at_risk DESC, reconciliation_id";

function createApp() {
  const app = express();
  const routes = express.Router();
  const project = process.env.BIGQUERY_PROJECT_ID || 'decisionforge-501312';
  const dataset = process.env.BIGQUERY_DATASET || 'gst_notices';
  if (!/^[A-Za-z0-9-]+$/.test(project) || !/^[A-Za-z0-9_]+$/.test(dataset)) {
    throw new Error('Invalid BigQuery project or dataset identifier.');
  }
  const tableName = table => '`' + [project, dataset, table].join('.') + '`';
  const rankedView = tableName('reconciliation_risk_ranked');
  const dataDir = process.env.DECISIONFORGE_DATA_DIR || path.join(ROOT, 'data');

  app.use(tagDemoResponses);
  app.use(cors());
  app.use(express.json());

  const cache = createReadCache(demoMode);
  routes.use(cache.middleware);
  const clearCache = cache.clear;
  let activeDrafts = 0;

  function readQuery(client, options) {
    return client.query({ maximumBytesBilled: '1073741824', jobTimeoutMs: 15000, ...options });
  }

  function withExplanation(row) {
    return { ...row, explanation: getFallbackExplanation({
      ...row,
      purchase_register_amount: row.pr_total_itc_claimed,
      gstr2b_amount: row.b_itc_available,
    }) };
  }

  let bigqueryClientInstance = null;
  function getBigQueryClient() {
    if (demoMode()) return null;
    if (bigqueryClientInstance) return bigqueryClientInstance;
    if (!process.env.BIGQUERY_CREDENTIALS && process.env.VERCEL) {
      return null;
    }
    try {
      const { BigQuery } = require('@google-cloud/bigquery');
      const options = { projectId: project };
      if (process.env.BIGQUERY_CREDENTIALS) {
        options.credentials = JSON.parse(process.env.BIGQUERY_CREDENTIALS);
      }
      bigqueryClientInstance = new BigQuery(options);
      return bigqueryClientInstance;
    } catch (err) {
      console.warn('BigQuery init failed:', err.message);
      return null;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────────
  // ROW FORMATTER
  // BigQuery DATE columns arrive as { value: 'YYYY-MM-DD' } objects.
  // Flatten them to plain strings before sending to the React frontend,
  // otherwise React throws "Objects are not valid as a React child".
  // ──────────────────────────────────────────────────────────────────────────────
  function formatBqRow(row) {
    if (!row) return row;
    const formatted = { ...row };
    for (const key in formatted) {
      const val = formatted[key];
      if (val !== null && typeof val === 'object' && val.value !== undefined) {
        formatted[key] = val.value;
      }
    }
    return formatted;
  }

  function normalizeClientRow(row) {
    if (!row) return row;
    const formatted = formatBqRow(row);
    const mapped = { ...formatted };

    if (mapped.total_invoices !== undefined) {
      mapped.total_invoice_count = mapped.total_invoices;
    }
    if (mapped.clean_matches !== undefined) {
      mapped.clean_match_count = mapped.clean_matches;
    }
    if (mapped.timing_differences !== undefined) {
      mapped.timing_difference_count = mapped.timing_differences;
    }
    if (mapped.missing_in_2b !== undefined) {
      mapped.missing_in_2b_count = mapped.missing_in_2b;
    }
    if (mapped.amount_mismatches !== undefined) {
      mapped.amount_mismatch_count = mapped.amount_mismatches;
    }
    if (mapped.missing_in_register !== undefined) {
      mapped.missing_in_register_count = mapped.missing_in_register;
    }
    if (mapped.duplicate_claims !== undefined) {
      mapped.duplicate_claim_count = mapped.duplicate_claims;
    }
    if (mapped.invalid_gstins !== undefined) {
      mapped.invalid_gstin_count = mapped.invalid_gstins;
    }

    return mapped;
  }


  // ──────────────────────────────────────────────────────────────────────────────
  // DEMO FIXTURES
  // ──────────────────────────────────────────────────────────────────────────────
  const MOCK_CLIENTS = [
    { client_gstin: '07FTCJJ3204D7Z5', total_invoice_count: 2478, clean_match_count: 1203, timing_difference_count: 746, missing_in_2b_count: 259, amount_mismatch_count: 170, missing_in_register_count: 0, duplicate_claim_count: 100, invalid_gstin_count: 3, total_itc_at_risk: 3567438.79 },
    { client_gstin: '09LVEJR7606R4ZA', total_invoice_count: 2523, clean_match_count: 1228, timing_difference_count: 763, missing_in_2b_count: 254, amount_mismatch_count: 174, missing_in_register_count: 0, duplicate_claim_count: 104, invalid_gstin_count: 2, total_itc_at_risk: 3806975.66 },
    { client_gstin: '09TLPJZ1478E3ZR', total_invoice_count: 2315, clean_match_count: 1166, timing_difference_count: 678, missing_in_2b_count: 215, amount_mismatch_count: 168, missing_in_register_count: 0, duplicate_claim_count: 88,  invalid_gstin_count: 1, total_itc_at_risk: 3510076.90 },
    { client_gstin: '09VQWPS0220H2ZO', total_invoice_count: 2448, clean_match_count: 1171, timing_difference_count: 742, missing_in_2b_count: 263, amount_mismatch_count: 188, missing_in_register_count: 0, duplicate_claim_count: 84,  invalid_gstin_count: 0, total_itc_at_risk: 3415792.41 },
    { client_gstin: '19LMSRZ0438H4ZC', total_invoice_count: 2509, clean_match_count: 1221, timing_difference_count: 752, missing_in_2b_count: 258, amount_mismatch_count: 172, missing_in_register_count: 0, duplicate_claim_count: 106, invalid_gstin_count: 0, total_itc_at_risk: 3179785.51 },
  ];

  const MOCK_RECONCILIATION = demoIdentity([
    { invoice_id: 'pr-1', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '27AAAAA1234A1Z1', vendor_name: 'Reliance Industries Ltd',    invoice_number: 'INV-2026-001', pr_invoice_date: '2026-03-10', b_invoice_date: null,         pr_taxable_value: 500000, b_taxable_value: null,   pr_cgst: 45000, b_cgst: null,  pr_sgst: 45000, b_sgst: null,  pr_igst: 0, b_igst: null, pr_total_itc_claimed: 90000, b_itc_available: null,  filing_period: null,      mismatch_type: 'MISSING_IN_2B',    itc_at_risk: 90000, risk_label: 'CRITICAL', explanation: 'Invoice INV-2026-001 claims Rs.90,000 ITC for client 07FTCJJ3204D7Z5 but has no corresponding entry in vendor GSTR-2B filing.' },
    { invoice_id: 'pr-2', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '27BBBBB5678B1Z2', vendor_name: 'Tata Consultancy Services', invoice_number: 'TCS-99812',    pr_invoice_date: '2026-03-12', b_invoice_date: null,         pr_taxable_value: 300000, b_taxable_value: null,   pr_cgst: 27000, b_cgst: null,  pr_sgst: 27000, b_sgst: null,  pr_igst: 0, b_igst: null, pr_total_itc_claimed: 54000, b_itc_available: null,  filing_period: null,      mismatch_type: 'MISSING_IN_2B',    itc_at_risk: 54000, risk_label: 'CRITICAL', explanation: 'Invoice TCS-99812 claims Rs.54,000 ITC but has no corresponding entry in vendor GSTR-2B filing.' },
    { invoice_id: 'pr-3', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '29CCCCC2222C1Z8', vendor_name: 'Infosys Limited',            invoice_number: 'INF-8871',    pr_invoice_date: '2026-03-15', b_invoice_date: '2026-03-15', pr_taxable_value: 200000, b_taxable_value: 200000, pr_cgst: 18000, b_cgst: 15000, pr_sgst: 18000, b_sgst: 15000, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 36000, b_itc_available: 30000, filing_period: '2026-03', mismatch_type: 'AMOUNT_MISMATCH',   itc_at_risk: 36000, risk_label: 'HIGH',     explanation: 'Amount mismatch: PR claims Rs.36,000 tax but GSTR-2B reports Rs.30,000 available. Difference: Rs.6,000.' },
    { invoice_id: 'pr-4', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '24DDDDD3333D1Z9', vendor_name: 'Adani Enterprises',          invoice_number: 'ADA-091A',    pr_invoice_date: '2026-03-18', b_invoice_date: '2026-03-18', pr_taxable_value: 150000, b_taxable_value: 150000, pr_cgst: 13500, b_cgst: 13500, pr_sgst: 13500, b_sgst: 13500, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 27000, b_itc_available: 27000, filing_period: '2026-04', mismatch_type: 'TIMING_DIFFERENCE', itc_at_risk: 0,     risk_label: 'LOW',      explanation: 'Invoice ADA-091A was filed in GSTR-2B under period 2026-04 instead of 2026-03 (1 month timing difference).' },
    { invoice_id: 'pr-5', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '27EEEEE4444E1Z4', vendor_name: 'HDFC Bank Corp',             invoice_number: 'HDF-7761',    pr_invoice_date: '2026-03-20', b_invoice_date: '2026-03-20', pr_taxable_value: 80000,  b_taxable_value: 80000,  pr_cgst: 7200,  b_cgst: 7200,  pr_sgst: 7200,  b_sgst: 7200,  pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 14400, b_itc_available: 14400, filing_period: '2026-03', mismatch_type: 'CLEAN_MATCH',       itc_at_risk: 0,     risk_label: 'NONE',     explanation: 'Invoice HDF-7761 from vendor 27EEEEE4444E1Z4 reconciles perfectly.' },
    { invoice_id: 'pr-6', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '27EEEEE4444E1Z4', vendor_name: 'HDFC Bank Corp',             invoice_number: 'HDF-7761',    pr_invoice_date: '2026-03-20', b_invoice_date: '2026-03-20', pr_taxable_value: 80000,  b_taxable_value: 80000,  pr_cgst: 7200,  b_cgst: 7200,  pr_sgst: 7200,  b_sgst: 7200,  pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 14400, b_itc_available: 14400, filing_period: '2026-03', mismatch_type: 'DUPLICATE_CLAIM',   itc_at_risk: 14400, risk_label: 'MEDIUM',   explanation: 'Invoice number HDF-7761 is claimed multiple times in the Purchase Register.' },
    { invoice_id: 'pr-7', client_gstin: '09LVEJR7606R4ZA', vendor_gstin: '06FFFFF5555F1Z3', vendor_name: 'Wipro Technologies',         invoice_number: 'WIP-33201',   pr_invoice_date: '2026-03-08', b_invoice_date: null,         pr_taxable_value: 420000, b_taxable_value: null,   pr_cgst: 37800, b_cgst: null,  pr_sgst: 37800, b_sgst: null,  pr_igst: 0, b_igst: null, pr_total_itc_claimed: 75600, b_itc_available: null,  filing_period: null,      mismatch_type: 'MISSING_IN_2B',    itc_at_risk: 75600, risk_label: 'CRITICAL', explanation: 'Invoice WIP-33201 claims Rs.75,600 ITC but vendor has not filed GSTR-1 for this period.' },
    { invoice_id: 'pr-8', client_gstin: '09LVEJR7606R4ZA', vendor_gstin: '07GGGGG6666G1Z8', vendor_name: 'L&T Finance Holdings',       invoice_number: 'LTF-0092',    pr_invoice_date: '2026-03-11', b_invoice_date: '2026-03-11', pr_taxable_value: 350000, b_taxable_value: 340000, pr_cgst: 31500, b_cgst: 30600, pr_sgst: 31500, b_sgst: 30600, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 63000, b_itc_available: 61200, filing_period: '2026-03', mismatch_type: 'AMOUNT_MISMATCH',   itc_at_risk: 63000, risk_label: 'HIGH',     explanation: 'Amount mismatch: PR claims Rs.63,000 tax, GSTR-2B reports Rs.61,200. Difference: Rs.1,800.' },
    { invoice_id: 'pr-9', client_gstin: '09TLPJZ1478E3ZR', vendor_gstin: '19HHHHH7777H1Z2', vendor_name: 'SBI Cards & Payment',        invoice_number: 'SBI-44110',   pr_invoice_date: '2026-03-09', b_invoice_date: null,         pr_taxable_value: 280000, b_taxable_value: null,   pr_cgst: 25200, b_cgst: null,  pr_sgst: 25200, b_sgst: null,  pr_igst: 0, b_igst: null, pr_total_itc_claimed: 50400, b_itc_available: null,  filing_period: null,      mismatch_type: 'MISSING_IN_2B',    itc_at_risk: 50400, risk_label: 'CRITICAL', explanation: 'Invoice SBI-44110 claims Rs.50,400 ITC but vendor SBI Cards has not filed the corresponding GSTR-1.' },
    { invoice_id: 'pr-10', client_gstin: '09VQWPS0220H2ZO', vendor_gstin: '24IIIII8888I1Z7', vendor_name: 'Bajaj Finserv Ltd',         invoice_number: 'BAJ-6612',    pr_invoice_date: '2026-03-14', b_invoice_date: '2026-03-14', pr_taxable_value: 190000, b_taxable_value: 190000, pr_cgst: 17100, b_cgst: 17100, pr_sgst: 17100, b_sgst: 17100, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 34200, b_itc_available: 34200, filing_period: '2026-03', mismatch_type: 'CLEAN_MATCH',       itc_at_risk: 0,     risk_label: 'NONE',     explanation: 'Invoice BAJ-6612 reconciles perfectly.' },
    { invoice_id: 'pr-11', client_gstin: '19LMSRZ0438H4ZC', vendor_gstin: '29JJJJJ9999J1Z1', vendor_name: 'Mahindra & Mahindra',       invoice_number: 'MM-9900',     pr_invoice_date: '2026-03-17', b_invoice_date: '2026-04-02', pr_taxable_value: 240000, b_taxable_value: 240000, pr_cgst: 21600, b_cgst: 21600, pr_sgst: 21600, b_sgst: 21600, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 43200, b_itc_available: 43200, filing_period: '2026-04', mismatch_type: 'TIMING_DIFFERENCE', itc_at_risk: 0,     risk_label: 'LOW',      explanation: 'Invoice MM-9900 filed in GSTR-2B under 2026-04 instead of 2026-03. 16-day timing delay.' },
    { invoice_id: 'pr-12', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '27KKKKK1111K1Z5', vendor_name: 'Asian Paints Ltd',          invoice_number: 'AP-7712',     pr_invoice_date: '2026-03-21', b_invoice_date: null,         pr_taxable_value: 95000,  b_taxable_value: null,   pr_cgst: 8550,  b_cgst: null,  pr_sgst: 8550,  b_sgst: null,  pr_igst: 0, b_igst: null, pr_total_itc_claimed: 17100, b_itc_available: null,  filing_period: null,      mismatch_type: 'MISSING_IN_2B',    itc_at_risk: 17100, risk_label: 'HIGH',     explanation: 'Invoice AP-7712 claims Rs.17,100 ITC but no matching entry found in GSTR-2B.' },
    { invoice_id: 'pr-13', client_gstin: '09LVEJR7606R4ZA', vendor_gstin: '27LLLLL2222L1Z9', vendor_name: 'ITC Limited',               invoice_number: 'ITC-0441',    pr_invoice_date: '2026-03-22', b_invoice_date: '2026-03-22', pr_taxable_value: 320000, b_taxable_value: 320000, pr_cgst: 28800, b_cgst: 28800, pr_sgst: 28800, b_sgst: 28800, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 57600, b_itc_available: 57600, filing_period: '2026-03', mismatch_type: 'CLEAN_MATCH',       itc_at_risk: 0,     risk_label: 'NONE',     explanation: 'Invoice ITC-0441 reconciles perfectly.' },
    { invoice_id: 'pr-14', client_gstin: '09TLPJZ1478E3ZR', vendor_gstin: '19MMMMM3333M1Z4', vendor_name: 'Cipla Limited',             invoice_number: 'CIP-8871',    pr_invoice_date: '2026-03-25', b_invoice_date: '2026-03-25', pr_taxable_value: 160000, b_taxable_value: 155000, pr_cgst: 14400, b_cgst: 13950, pr_sgst: 14400, b_sgst: 13950, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 28800, b_itc_available: 27900, filing_period: '2026-03', mismatch_type: 'AMOUNT_MISMATCH',   itc_at_risk: 28800, risk_label: 'HIGH',     explanation: 'Amount mismatch: PR claims Rs.28,800 tax, GSTR-2B reports Rs.27,900. Difference: Rs.900.' },
    { invoice_id: 'pr-15', client_gstin: '09VQWPS0220H2ZO', vendor_gstin: '24NNNNN4444N1Z6', vendor_name: 'Sun Pharma Industries',      invoice_number: 'SP-1190',     pr_invoice_date: '2026-03-28', b_invoice_date: null,         pr_taxable_value: 450000, b_taxable_value: null,   pr_cgst: 40500, b_cgst: null,  pr_sgst: 40500, b_sgst: null,  pr_igst: 0, b_igst: null, pr_total_itc_claimed: 81000, b_itc_available: null,  filing_period: null,      mismatch_type: 'MISSING_IN_2B',    itc_at_risk: 81000, risk_label: 'CRITICAL', explanation: 'Invoice SP-1190 claims Rs.81,000 ITC but vendor Sun Pharma has not filed GSTR-1 for this transaction.' },
    { invoice_id: 'pr-16', client_gstin: '19LMSRZ0438H4ZC', vendor_gstin: '29OOOOO5555O1Z3', vendor_name: 'HCL Technologies',          invoice_number: 'HCL-4412',    pr_invoice_date: '2026-03-30', b_invoice_date: '2026-03-30', pr_taxable_value: 275000, b_taxable_value: 275000, pr_cgst: 24750, b_cgst: 24750, pr_sgst: 24750, b_sgst: 24750, pr_igst: 0, b_igst: 0,    pr_total_itc_claimed: 49500, b_itc_available: 49500, filing_period: '2026-03', mismatch_type: 'CLEAN_MATCH',       itc_at_risk: 0,     risk_label: 'NONE',     explanation: 'Invoice HCL-4412 reconciles perfectly.' },
  ]);

  const MOCK_DATA_QUALITY_FLAGS = [
    { invoice_id: 'dq-1', client_gstin: '07FTCJJ3204D7Z5', vendor_gstin: '99XXXZZ1234A1ZA', invoice_number: 'INV/2026/0921', validation_error: "State code '99' is out of the valid range 01-37.", source: 'purchase_register', invoice_date: '2026-03-12' },
    { invoice_id: 'dq-2', client_gstin: '09LVEJR7606R4ZA', vendor_gstin: '27ABCDE1234K1Y9', invoice_number: 'TX-9988',       validation_error: "Position 14 must be the letter Z; got 'Y'.",                               source: 'purchase_register', invoice_date: '2026-03-14' },
    { invoice_id: 'dq-3', client_gstin: '09TLPJZ1478E3ZR', vendor_gstin: '09AAA1234A1Z',    invoice_number: 'INV-456',        validation_error: 'GSTIN must be exactly 15 characters; got 12. Raw value: 09AAA1234A1Z', source: 'gstr2b',            invoice_date: '2026-03-15' },
  ];

  // ──────────────────────────────────────────────────────────────────────────────
  // ENDPOINTS
  // ──────────────────────────────────────────────────────────────────────────────

  // Client registry JSON storage path for newly onboarded clients
  const CLIENT_REGISTRY_FILE = path.join(dataDir, 'client_registry.json');

  const TEST_GSTIN_RE = /(9999|8888|0000|SMOKE|TEST)/i;
  function isTestGstin(gstin) {
    if (!gstin || typeof gstin !== 'string') return false;
    return TEST_GSTIN_RE.test(gstin.trim());
  }

  function getRegisteredClientsLocal() {
    try {
      if (fs.existsSync(CLIENT_REGISTRY_FILE)) {
        const rows = JSON.parse(fs.readFileSync(CLIENT_REGISTRY_FILE, 'utf8'));
        return (rows || []).filter(r => !isTestGstin(r.client_gstin));
      }
    } catch (err) {
      console.warn('Failed to read client_registry.json:', err.message);
    }
    return [];
  }

  async function getRegisteredClients() {
    let bqRows = [];
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, {
          query: `SELECT client_gstin, client_name, createdAt FROM ${tableName('client_registry')}`
        });
        bqRows = rows || [];
      } catch (err) {
        console.warn('[client_registry] BQ read failed:', err.message);
      }
    }

    const localRows = getRegisteredClientsLocal();
    const existingGstins = new Set(bqRows.map(c => c.client_gstin));
    const merged = [...bqRows];
    localRows.forEach(l => {
      if (!existingGstins.has(l.client_gstin)) {
        merged.push(l);
      }
    });

    return merged;
  }

  async function saveRegisteredClient(newEntry) {
    let bqErr = null;
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const bqPromise = bq.query({
          query: `INSERT INTO ${tableName('client_registry')} (client_gstin, client_name, createdAt) VALUES (@client_gstin, @client_name, @createdAt)`,
          params: {
            client_gstin: newEntry.client_gstin,
            client_name: newEntry.client_name || newEntry.client_gstin,
            createdAt: newEntry.createdAt || new Date().toISOString()
          }
        });
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('BQ write timeout')), 2000));
        await Promise.race([bqPromise, timeoutPromise]);
        console.log(`[client_registry] BQ row inserted for GSTIN: ${newEntry.client_gstin}`);
        return { success: true };
      } catch (err) {
        console.warn('[client_registry] BQ insert skipped/failed:', err.message);
        bqErr = err.message;
      }
    }

    // If running ON Vercel (process.env.VERCEL is set) AND BigQuery write failed,
    // do NOT pretend local file write succeeded since Vercel's filesystem is ephemeral.
    if (process.env.VERCEL) {
      throw new Error('Client onboarding is unavailable in this Vercel environment — BigQuery DML writes require GCP billing to be enabled.');
    }

    try {
      const registered = getRegisteredClientsLocal();
      registered.push(newEntry);
      const dir = path.dirname(CLIENT_REGISTRY_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(CLIENT_REGISTRY_FILE, JSON.stringify(registered, null, 2), 'utf8');
      return { success: true };
    } catch (err) {
      throw new Error('Failed to save client locally: ' + err.message);
    }
  }

  routes.get('/health', (req, res) => res.json({ status: 'ok' }));

  // 1. GET /api/clients  (TTL: 120s — stable summary stats)
  routes.get('/clients', async (req, res) => {
    if (demoMode()) return res.json(MOCK_CLIENTS);
    let bqClients = [];
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, {
          query: `SELECT ${columns('reconciliation_summary_by_client')} FROM ${tableName('reconciliation_summary_by_client')}`,
        });
        bqClients = rows.map(normalizeClientRow).filter(c => c.client_gstin && !isTestGstin(c.client_gstin));
      } catch (err) {
        console.warn('[/api/clients] BQ failed:', err.message);
        return unavailable(res);
      }
    } else {
      return unavailable(res);
    }

    // Merge registered clients that aren't yet in BQ summary
    const registered = await getRegisteredClients();
    const existingGstins = new Set(bqClients.map(c => c.client_gstin));

    const merged = [...bqClients];
    registered.forEach(reg => {
      if (reg.client_gstin && !existingGstins.has(reg.client_gstin) && !isTestGstin(reg.client_gstin)) {
        merged.push({
          client_gstin: reg.client_gstin,
          client_name: reg.client_name || reg.client_gstin,
          total_invoice_count: 0,
          risk_count: 0,
          total_itc_at_risk: 0,
          missing_in_2b_count: 0,
          amount_mismatch_count: 0,
          timing_difference_count: 0,
          duplicate_claim_count: 0,
          missing_in_register_count: 0,
          clean_match_count: 0
        });
      }
    });

    return res.json(merged.filter(c => c.client_gstin && !isTestGstin(c.client_gstin)));
  });

  // 1b. POST /api/clients  (Onboard new client)
  routes.post('/clients', async (req, res) => {
    const { client_gstin, client_name } = req.body || {};
    if (!client_gstin || typeof client_gstin !== 'string') {
      return res.status(400).json({ error: 'client_gstin is required' });
    }

    // Run Python validators.py validate_gstin via sub-process or strict regex mirror
    const cleanGstin = typeof client_gstin === 'string' ? client_gstin.trim().toUpperCase() : '';
    if (!GSTIN.test(cleanGstin)) {
      return res.status(400).json({ error: 'Invalid GSTIN format.' });
    }

    const registered = await getRegisteredClients();
    if (registered.some(c => c.client_gstin === cleanGstin)) {
      return res.status(409).json({ error: `Client GSTIN ${cleanGstin} is already onboarded.` });
    }

    const newEntry = { client_gstin: cleanGstin, client_name: client_name || cleanGstin, createdAt: new Date().toISOString() };

    try {
      await saveRegisteredClient(newEntry);
      clearCache('/api/clients');
      return res.json({ success: true, client: newEntry });
    } catch (err) {
      console.warn('[POST /api/clients] Save failed:', err.message);
      return res.status(403).json({ error: err.message });
    }
  });

  // 2. GET /api/reconciliation  (TTL: 120s — keyed by full query string incl. filters)
  // SQL LIMIT/OFFSET is applied AT THE DATABASE LEVEL — we never fetch all rows
  // into Node memory and slice in JS. Confirmed: WHERE + LIMIT + OFFSET are part
  // of the parameterised SQL sent to BigQuery.
  routes.get('/reconciliation', async (req, res) => {
    const { client_gstin, risk_label, mismatch_type, limit, offset, search, exclude_clean } = req.inputs;
    if (demoMode()) {
      const matching = MOCK_RECONCILIATION.filter(row =>
        (!client_gstin || row.client_gstin === client_gstin) &&
        (!risk_label || row.risk_label === risk_label) &&
        (!mismatch_type || row.mismatch_type === mismatch_type) &&
        (!exclude_clean || row.mismatch_type !== 'CLEAN_MATCH') &&
        (!search || [row.invoice_number, row.vendor_gstin, row.vendor_name].some(value => value?.toLowerCase().includes(search)))
      ).sort((left, right) => RISK_ORDER.indexOf(left.risk_label) - RISK_ORDER.indexOf(right.risk_label) ||
        right.itc_at_risk - left.itc_at_risk || left.reconciliation_id.localeCompare(right.reconciliation_id));
      return res.json({ data: matching.slice(offset, offset + limit).map(withExplanation), total: matching.length, limit, offset });
    }
    const bq = getBigQueryClient();
    if (!bq) return unavailable(res);
    const filters = [];
    const params = {};
    for (const [column, value] of Object.entries({ client_gstin, risk_label, mismatch_type })) {
      if (!value) continue;
      filters.push(`${column} = @${column}`);
      params[column] = value;
    }
    if (exclude_clean) filters.push("mismatch_type != 'CLEAN_MATCH'");
    if (search) {
      filters.push('(STRPOS(LOWER(invoice_number), @search) > 0 OR STRPOS(LOWER(vendor_name), @search) > 0 OR STRPOS(LOWER(vendor_gstin), @search) > 0)');
      params.search = search;
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    try {
      const [rows] = await readQuery(bq, {
        query: `SELECT ${columns('reconciliation_risk_ranked')}, COUNT(*) OVER () AS result_count FROM ${rankedView} ${where} ORDER BY ${ORDER} LIMIT @limit OFFSET @offset`,
        params: { ...params, limit, offset },
      });
      let total = rows.length ? Number(formatBqRow(rows[0]).result_count) : 0;
      if (!rows.length && offset > 0) {
        const [[count]] = await readQuery(bq, { query: `SELECT COUNT(*) AS total FROM ${rankedView} ${where}`, params });
        total = Number(formatBqRow(count).total);
      }
      const data = rows.map(({ result_count, ...row }) => withExplanation(formatBqRow(row)));
      return res.json({ data, total, limit, offset });
    } catch (err) {
      console.warn('[reconciliation] BigQuery read failed:', err.message);
      return unavailable(res);
    }
  });

  async function findInvoice(reconciliation_id) {
    if (demoMode()) return MOCK_RECONCILIATION.find(row => row.reconciliation_id === reconciliation_id);
    const bq = getBigQueryClient();
    if (!bq) throw new Error('BigQuery is not configured.');
    const [rows] = await readQuery(bq, {
      query: `SELECT ${columns('reconciliation_risk_ranked')} FROM ${rankedView} WHERE reconciliation_id = @reconciliation_id LIMIT 2`,
      params: { reconciliation_id },
    });
    if (rows.length > 1) throw new Error('Reconciliation ID is not unique.');
    return rows.length ? formatBqRow(rows[0]) : null;
  }

  routes.get('/reconciliation/detail', async (req, res) => {
    try {
      const row = await findInvoice(req.inputs.reconciliation_id);
      if (!row) return res.status(404).json({ error: 'Reconciliation record not found.' });
      return res.json(withExplanation(row));
    } catch (err) {
      console.warn('[reconciliation/detail] Read failed:', err.message);
      return unavailable(res);
    }
  });

  routes.get('/communication/draft', async (req, res) => {
    const { reconciliation_id, draft_type, lang } = req.inputs;
    let row;
    try {
      row = await findInvoice(reconciliation_id);
    } catch (err) {
      console.warn('[communication/draft] Read failed:', err.message);
      return unavailable(res);
    }
    if (!row) return res.status(404).json({ error: 'Reconciliation record not found.' });
    const record = {
      ...row,
      match_id: reconciliation_id,
      purchase_register_amount: row.pr_total_itc_claimed,
      gstr2b_amount: row.b_itc_available,
    };
    if (demoMode()) return res.json({ draft: getFallbackCommunication(record, draft_type, lang) });
    if (activeDrafts >= 4) {
      return res.status(429).json({ error: 'Draft generation is busy. Try again shortly.', code: 'DRAFT_BUSY' });
    }
    activeDrafts++;
    try {
      return res.json({ draft: await generateCommunicationDraft(record, draft_type, lang) });
    } finally {
      activeDrafts--;
    }
  });

  routes.get('/data-quality', async (req, res) => {
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, { query: `SELECT ${columns('data_quality_flags')} FROM ${tableName('data_quality_flags')}` });
        const dbFlags = rows.map(formatBqRow);
        console.log(`[/api/data-quality] BQ returned ${dbFlags.length} live row(s).`);
        return res.json(dbFlags);
      } catch (err) {
        console.warn('[/api/data-quality] BQ failed:', err.message);
      }
    }
    if (!demoMode()) return unavailable(res);
    return res.json(MOCK_DATA_QUALITY_FLAGS);
  });

  // 5. GET /api/benchmark  (TTL: 300s — completely static CSV, never changes)
  routes.get('/benchmark', benchmark);

  // 6. Cache stats endpoint (useful for debugging)
  routes.get('/cache-stats', (req, res) => res.json(cache.stats()));

  // 7. Analytics: ITC at risk ranked by client_gstin
  routes.get('/analytics/risk-by-client', async (req, res) => {
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, {
          query: `
            SELECT
              client_gstin,
              COUNT(*)                                              AS total_invoices,
              COUNTIF(risk_label IN ('CRITICAL','HIGH'))           AS risk_count,
              ROUND(SUM(itc_at_risk), 2)                          AS total_itc_at_risk,
              COUNTIF(mismatch_type = 'MISSING_IN_2B')            AS missing_in_2b,
              COUNTIF(mismatch_type = 'AMOUNT_MISMATCH')          AS amount_mismatch,
              COUNTIF(mismatch_type = 'TIMING_DIFFERENCE')        AS timing_diff,
              COUNTIF(mismatch_type = 'DUPLICATE_CLAIM')          AS duplicate
            FROM ${tableName('reconciliation_risk_ranked')}
            GROUP BY client_gstin
            ORDER BY total_itc_at_risk DESC
            LIMIT 20
          `
        });
        return res.json(rows.map(formatBqRow));
      } catch (err) {
        console.warn('[/api/analytics/risk-by-client] BQ failed:', err.message);
      }
    }
    // Minimal mock fallback: derive from MOCK_RECONCILIATION
    if (!demoMode()) return unavailable(res);
    const byClient = {};
    MOCK_RECONCILIATION.forEach(r => {
      const k = r.client_gstin || 'UNKNOWN';
      if (!byClient[k]) byClient[k] = { client_gstin: k, total_invoices: 0, risk_count: 0, total_itc_at_risk: 0, missing_in_2b: 0, amount_mismatch: 0, timing_diff: 0, duplicate: 0 };
      byClient[k].total_invoices++;
      if (['CRITICAL','HIGH'].includes(r.risk_label)) byClient[k].risk_count++;
      byClient[k].total_itc_at_risk += (parseFloat(r.itc_at_risk) || 0);
      if (r.mismatch_type === 'MISSING_IN_2B')     byClient[k].missing_in_2b++;
      if (r.mismatch_type === 'AMOUNT_MISMATCH')   byClient[k].amount_mismatch++;
      if (r.mismatch_type === 'TIMING_DIFFERENCE') byClient[k].timing_diff++;
      if (r.mismatch_type === 'DUPLICATE_CLAIM')   byClient[k].duplicate++;
    });
    return res.json(Object.values(byClient).sort((a, b) => b.total_itc_at_risk - a.total_itc_at_risk));
  });

  // 8. Analytics: mismatch count + ITC at risk by filing_period (time trend)
  // Behavior:
  // - If client_gstin is provided: returns monthly trend filtered to that specific client.
  // - If client_gstin is omitted/falsy: returns full cross-client aggregate across all clients (never empty or defaulted).
  routes.get('/analytics/trend', async (req, res) => {
    const { client_gstin } = req.inputs;
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const whereClauses = [];
        const params = {};
        if (client_gstin) {
          whereClauses.push('client_gstin = @client_gstin');
          params.client_gstin = client_gstin;
        }
        const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
        const [rows] = await readQuery(bq, {
          query: `
            SELECT
              COALESCE(filing_period, 'No GSTR-2B record') AS filing_period,
              COUNT(*)                                                             AS total_invoices,
              COUNTIF(mismatch_type != 'CLEAN_MATCH')                              AS mismatch_count,
              ROUND(SUM(itc_at_risk), 2)                                           AS total_itc_at_risk,
              COUNTIF(risk_label = 'CRITICAL')                                     AS critical_count,
              COUNTIF(risk_label = 'HIGH')                                         AS high_count
            FROM ${tableName('reconciliation_risk_ranked')}
            ${whereSql}
            GROUP BY filing_period
            ORDER BY (CASE WHEN filing_period IS NULL THEN 1 ELSE 0 END), filing_period ASC
            LIMIT 24
          `,
          params
        });
        return res.json(rows.map(formatBqRow));
      } catch (err) {
        console.warn('[/api/analytics/trend] BQ failed:', err.message);
      }
    }
    // Mock fallback — optionally filtered by client_gstin
    if (!demoMode()) return unavailable(res);
    const source = client_gstin
      ? MOCK_RECONCILIATION.filter(r => r.client_gstin === client_gstin)
      : MOCK_RECONCILIATION;
    const byPeriod = {};
    source.forEach(r => {
      const k = r.filing_period || 'No GSTR-2B record';
      if (!byPeriod[k]) byPeriod[k] = { filing_period: k, total_invoices: 0, mismatch_count: 0, total_itc_at_risk: 0, critical_count: 0, high_count: 0 };
      byPeriod[k].total_invoices++;
      if (r.mismatch_type !== 'CLEAN_MATCH') byPeriod[k].mismatch_count++;
      byPeriod[k].total_itc_at_risk += (parseFloat(r.itc_at_risk) || 0);
      if (r.risk_label === 'CRITICAL') byPeriod[k].critical_count++;
      if (r.risk_label === 'HIGH')     byPeriod[k].high_count++;
    });
    return res.json(Object.values(byPeriod).sort((a, b) => String(a.filing_period).localeCompare(String(b.filing_period))));
  });

  // 9. GET /api/vendor-summary  — per-vendor aggregation from vendor_compliance_summary view.
  // Returns one row per vendor (~80 rows). Aggregation happens in BigQuery, not the frontend,
  // so CLEAN_MATCH rows (ordered last in risk_ranked) are correctly counted here.
  routes.get('/vendor-summary', async (req, res) => {
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, {
          query: `
            SELECT
              vendor_gstin,
              vendor_name,
              total_invoices,
              clean_matches,
              missing_in_2b,
              amount_mismatches,
              timing_differences,
              duplicate_claims,
              total_itc_at_risk,
              match_rate
            FROM ${tableName('vendor_compliance_summary')}
            ORDER BY total_itc_at_risk DESC
          `
        });
        return res.json(rows.map(formatBqRow));
      } catch (err) {
        console.warn('[/api/vendor-summary] BQ failed:', err.message);
      }
    }

    // Mock fallback: derive per-vendor aggregation from MOCK_RECONCILIATION
    if (!demoMode()) return unavailable(res);
    const byVendor = {};
    MOCK_RECONCILIATION.forEach(r => {
      const k = r.vendor_gstin;
      if (!k) return;
      if (!byVendor[k]) byVendor[k] = {
        vendor_gstin: k,
        vendor_name: r.vendor_name || 'Unknown Vendor',
        total_invoices: 0,
        clean_matches: 0,
        missing_in_2b: 0,
        amount_mismatches: 0,
        timing_differences: 0,
        duplicate_claims: 0,
        total_itc_at_risk: 0
      };
      const v = byVendor[k];
      v.total_invoices++;
      if (r.mismatch_type === 'CLEAN_MATCH')       v.clean_matches++;
      else if (r.mismatch_type === 'MISSING_IN_2B')  v.missing_in_2b++;
      else if (r.mismatch_type === 'AMOUNT_MISMATCH')v.amount_mismatches++;
      else if (r.mismatch_type === 'TIMING_DIFFERENCE') v.timing_differences++;
      else if (r.mismatch_type === 'DUPLICATE_CLAIM')   v.duplicate_claims++;
      v.total_itc_at_risk += parseFloat(r.itc_at_risk) || 0;
    });
    const result = Object.values(byVendor).map(v => ({
      ...v,
      total_itc_at_risk: Math.round(v.total_itc_at_risk * 100) / 100,
      match_rate: v.total_invoices > 0 ? Math.round((v.clean_matches / v.total_invoices) * 1000) / 10 : 0
    }));
    return res.json(result.sort((a, b) => b.total_itc_at_risk - a.total_itc_at_risk));
  });




  // ──────────────────────────────────────────────────────────────────────────────
  // PURCHASE REGISTER INGESTION FLOW
  // ──────────────────────────────────────────────────────────────────────────────
  const UPLOAD_DIR = path.join(os.tmpdir(), 'decisionforge-pr-upload');

  // Clean up stale files on startup
  try {
    const now = Date.now();
    const files = fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : [];
    files.forEach(file => {
      const filePath = path.join(UPLOAD_DIR, file);
      const stats = fs.statSync(filePath);
      if (now - stats.mtimeMs > 30 * 60 * 1000) {
        fs.unlinkSync(filePath);
      }
    });
  } catch (err) {
    console.warn('Failed to clean up stale uploads on startup:', err.message);
  }

  // Configure multer storage
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      fs.mkdir(UPLOAD_DIR, { recursive: true }, error => cb(error, UPLOAD_DIR));
    },
    filename: (req, file, cb) => {
      const fileId = crypto.randomUUID();
      const ext = path.extname(file.originalname);
      cb(null, `${fileId}${ext}`);
    }
  });
  const upload = multer({ storage });

  // Session store for upload metadata (30-minute TTL)
  const uploadSessions = new Map();

  setInterval(() => {
    const now = Date.now();
    for (const [fileId, session] of uploadSessions.entries()) {
      if (now - session.created_at > 30 * 60 * 1000) {
        try {
          if (fs.existsSync(session.path)) {
            fs.unlinkSync(session.path);
          }
        } catch (err) {
          console.warn(`Failed to clean up expired file ${session.path}:`, err.message);
        }
        uploadSessions.delete(fileId);
      }
    }
  }, 5 * 60 * 1000).unref();

  // Endpoint A: Upload file, detect columns and fetch mapping if any
  routes.post('/purchase-register/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }

    const fileId = path.basename(req.file.filename, path.extname(req.file.filename));
    const clientGstin = req.query.client_gstin || req.body.client_gstin;

    if (!clientGstin) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
      return res.status(400).json({ error: 'Missing client_gstin parameter.' });
    }

    let columns;
    const pythonPath = process.platform === 'win32' ? 'py' : 'python3';
    const scriptPath = path.join(ROOT, 'pipeline', 'ingest_purchase_register.py');

    let pythonWorked = false;
    try {
      const pyProcess = spawnSync(pythonPath, [scriptPath, '--detect-columns', req.file.path], {
        timeout: 20000,
        encoding: 'utf8',
      });
      if (pyProcess.status === 0 && pyProcess.stdout) {
        const parsed = JSON.parse(pyProcess.stdout.toString().trim());
        if (Array.isArray(parsed)) {
          columns = parsed;
          pythonWorked = true;
        }
      }
    } catch (e) {
      console.warn('[upload] Python detection attempt failed:', e.message);
    }

    if (!pythonWorked) {
      try {
        const { detectCsvHeaders } = require('../pipeline/parseFile.js');
        columns = detectCsvHeaders(req.file.path);
      } catch (err) {
        try { fs.unlinkSync(req.file.path); } catch (e) {}
        console.error('[upload] CSV detection error:', err.message);
        return res.status(400).json({
          error: "We couldn't read this file — please check it's a valid CSV export with headers."
        });
      }
    }

    if (!columns || !Array.isArray(columns) || columns.length === 0) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
      return res.status(400).json({ error: "We couldn't read any header columns from this file." });
    }

    let savedMapping = null;
    let mappingValid = false;
    const mappingsPath = path.join(dataDir, 'client_column_mappings.json');
    if (fs.existsSync(mappingsPath)) {
      try {
        const allMappings = JSON.parse(fs.readFileSync(mappingsPath, 'utf8'));
        if (allMappings[clientGstin]) {
          savedMapping = allMappings[clientGstin].mapping;
          const savedFingerprint = allMappings[clientGstin].columns_fingerprint || [];
          const currentFingerprint = [...columns].sort();
          const fingerprintMatch = JSON.stringify(savedFingerprint.sort()) === JSON.stringify(currentFingerprint);
          mappingValid = !!fingerprintMatch;
        }
      } catch (err) {
        console.warn('Failed to read client column mappings:', err.message);
      }
    }

    uploadSessions.set(fileId, {
      path: req.file.path,
      created_at: Date.now(),
      columns: columns
    });

    return res.json({
      file_id: fileId,
      columns: columns,
      savedMapping: savedMapping,
      mappingValid: mappingValid
    });
  });

  // Endpoint B: Save mapping config for a client
  routes.post('/purchase-register/save-mapping', async (req, res) => {
    const { client_gstin, mapping, columns_fingerprint } = req.body;
    if (!client_gstin || !mapping || !columns_fingerprint) {
      return res.status(400).json({ error: 'Missing required parameters: client_gstin, mapping, or columns_fingerprint.' });
    }

    const saved_at = new Date().toISOString();
    const mapping_json = JSON.stringify(mapping);
    const columns_fingerprint_json = JSON.stringify(columns_fingerprint);

    const bq = getBigQueryClient();
    if (bq) {
      try {
        await bq.query({
          query: `DELETE FROM ${tableName('client_column_mappings')} WHERE client_gstin = @client_gstin`,
          params: { client_gstin }
        });
        await bq.query({
          query: `INSERT INTO ${tableName('client_column_mappings')} (client_gstin, mapping_json, columns_fingerprint_json, saved_at) VALUES (@client_gstin, @mapping_json, @columns_fingerprint_json, @saved_at)`,
          params: { client_gstin, mapping_json, columns_fingerprint_json, saved_at }
        });
        console.log(`[client_column_mappings] BQ mapping saved for ${client_gstin}`);
        clearCache();
        return res.json({ success: true });
      } catch (err) {
        console.warn('[client_column_mappings] BQ save failed:', err.message);
      }
    }

    if (process.env.VERCEL) {
      return res.status(403).json({ error: 'Mapping storage is unavailable in this Vercel environment.' });
    }

    const mappingsPath = path.join(dataDir, 'client_column_mappings.json');
    let allMappings = {};
    if (fs.existsSync(mappingsPath)) {
      try {
        allMappings = JSON.parse(fs.readFileSync(mappingsPath, 'utf8'));
      } catch (err) {
        console.warn('Failed to parse existing mappings:', err.message);
      }
    }

    allMappings[client_gstin] = {
      mapping: mapping,
      columns_fingerprint: columns_fingerprint,
      saved_at
    };

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(mappingsPath, JSON.stringify(allMappings, null, 2), 'utf8');
      clearCache();
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to save mapping: ' + err.message });
    }
  });

  // Endpoint C: Run ingestion using mapping
  routes.post('/purchase-register/ingest', (req, res) => {
    const { file_id, mapping } = req.body;
    if (!file_id || !mapping) {
      return res.status(400).json({ error: 'Missing file_id or mapping.' });
    }

    const session = uploadSessions.get(file_id);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found. Please re-upload your file.' });
    }

    const filePath = session.path;
    if (!fs.existsSync(filePath)) {
      uploadSessions.delete(file_id);
      return res.status(404).json({ error: 'Uploaded file no longer exists. Please re-upload.' });
    }

    let result;
    const pythonPath = process.platform === 'win32' ? 'py' : 'python3';
    const scriptPath = path.join(ROOT, 'pipeline', 'ingest_purchase_register.py');

    let pythonWorked = false;
    try {
      const pyProcess = spawnSync(pythonPath, [
        scriptPath,
        '--ingest',
        filePath,
        '--mapping',
        JSON.stringify(mapping)
      ], { timeout: 20000, encoding: 'utf8' });

      if (pyProcess.status === 0 && pyProcess.stdout) {
        const parsed = JSON.parse(pyProcess.stdout.toString().trim());
        if (parsed && !parsed.error) {
          result = parsed;
          pythonWorked = true;
        }
      }
    } catch (e) {
      console.warn('[ingest] Python ingestion attempt failed:', e.message);
    }

    if (!pythonWorked) {
      try {
        const { ingestPurchaseRegisterJs } = require('../pipeline/parseFile.js');
        result = ingestPurchaseRegisterJs(filePath, mapping);
      } catch (err) {
        console.error('[ingest] JS ingestion error:', err.message);
        try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (e) {}
        uploadSessions.delete(file_id);
        return res.status(400).json({ error: "We couldn't process this file — please check that the mapped columns exist and contain valid data." });
      }
    }

    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (e) {}
    uploadSessions.delete(file_id);

    if (!result || result.error) {
      return res.status(400).json({ error: result?.error || 'Failed to process file records.' });
    }

    // Clear reconciliation & analytics caches after data ingestion
    clearCache();

    return res.json(result);
  });

  app.use('/api', routes);
  app.use(routes);
  return app;
}

module.exports = { createApp };
