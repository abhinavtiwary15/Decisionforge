const express = require('express');
const cors = require('cors');
const { randomUUID } = require('node:crypto');
const fs = require('fs');
const path = require('path');
const { buildContent, createAiService, geminiConfigured, geminiStatus } = require('../pipeline/aiService.js');

const { demoMode, tagDemoResponses, rejectDemoWrites, unavailable, benchmark } = require('./data-source.js');

const { createReadCache, demoIdentity, GSTIN, RISK_ORDER } = require('./read-contract.js');
const { createAccess, forbidden } = require('./access');
const { registerReviewRoutes } = require('./reviews');
const { registerCaseRoutes } = require('./cases');
const { createCaseMailbox } = require('./case-gmail');
const { clientIntakeOrigin } = require('./client-intake');
const { MAX_ROWS, sendSnapshot } = require('./export-snapshot');
const { registerImportRoutes } = require('./import-routes');
const {
  OPEN_DEMO_TENANT, OPEN_DEMO_BANNER, OPEN_DEMO_UPLOAD_MAX_BYTES,
  OPEN_DEMO_STAGE_TTL_MS, isOpenAuthMode, createSimulatedMailbox,
} = require('./open-demo');
const { seedDemoWorkspace } = require('./seed-demo');
const viewContract = require('./view-contract.json');
const columns = view => viewContract[view].join(', ');
const ROOT = path.join(__dirname, '..');
const ORDER = "CASE risk_label WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 WHEN 'LOW' THEN 4 ELSE 5 END, itc_at_risk DESC, reconciliation_id";

function createApp(options = {}) {
  const openMode = isOpenAuthMode();
  const app = express();
  const sandbox = options.agentSandbox;
  const routes = express.Router();
  const project = (process.env.BIGQUERY_PROJECT_ID || '').trim();
  const dataset = process.env.BIGQUERY_DATASET || 'gst_notices';
  if ((project && !/^[A-Za-z0-9-]+$/.test(project)) || !/^[A-Za-z0-9_]+$/.test(dataset)) {
    throw new Error('Invalid BigQuery project or dataset identifier.');
  }
  const tableName = table => '`' + [project, dataset, table].join('.') + '`';
  const rankedView = tableName('reconciliation_risk_ranked');
  const dataDir = process.env.DECISIONFORGE_DATA_DIR || path.join(ROOT, 'data');
  const serveWeb = !process.env.VERCEL && process.env.DECISIONFORGE_SERVE_WEB === 'true';
  const webRoot = path.join(ROOT, 'dist');
  if (serveWeb && !fs.existsSync(path.join(webRoot, 'index.html'))) {
    throw new Error('The built frontend is missing. Run npm run build before serving the web app.');
  }

  app.use(tagDemoResponses);
  app.use(cors({ origin: process.env.CORS_ORIGIN || false }));
  routes.use(createAccess());
  let pendingBootSeed = null;
  routes.use(async (req, _res, next) => {
    if (pendingBootSeed && req.path.toLowerCase().replace(/\/$/, '') !== '/health') {
      try {
        await pendingBootSeed;
      } finally {
        pendingBootSeed = null;
      }
    }
    next();
  });
  routes.use(rejectDemoWrites);
  routes.use(express.json({ limit: '16kb' }));
  const scope = 'client_gstin IN UNNEST(@authorized_clients)';
  const paramsFor = (req, extra = {}) => ({ authorized_clients: req.auth.clients, ...extra });
  const fixtures = (req, rows) => rows.filter(row => req.auth.clients.includes(row.client_gstin) &&
    (!req.inputs?.client_gstin || row.client_gstin === req.inputs.client_gstin));

  const cache = createReadCache(demoMode);
  routes.use(cache.middleware);
  const clearCache = cache.clear;
  let activeDrafts = 0;
  const ai = sandbox ? { generate: async (record, type, lang) => buildContent(record, type, lang).template } : createAiService();

  function readQuery(client, options) {
    return client.query({ maximumBytesBilled: '1073741824', jobTimeoutMs: 15000, ...options });
  }

  function withExplanation(row) {
    const content = buildContent(row, 'explanation', 'en');
    return { ...row, explanation: content.template.text, explanation_source: content.template.source,
      recommended_action: content.next_step };
  }

  let bigqueryClientInstance = null;
  function getBigQueryClient() {
    if (!project || demoMode() || sandbox) return null;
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
      console.warn('BigQuery init failed:');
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
  let registryQueue = Promise.resolve();

  function sanitizeClientName(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    const cleaned = raw.replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim();
    return cleaned || fallback;
  }

  function getRegisteredClientsLocal() {
    try {
      if (fs.existsSync(CLIENT_REGISTRY_FILE)) {
        const rows = JSON.parse(fs.readFileSync(CLIENT_REGISTRY_FILE, 'utf8'));
        return Array.isArray(rows) ? rows.filter(r => r && r.client_gstin) : [];
      }
    } catch {
      console.warn('Failed to read client_registry.json:');
    }
    return [];
  }

  async function withRegistryLock(action) {
    const run = registryQueue.then(async () => {
      const dir = path.dirname(CLIENT_REGISTRY_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const lockFile = CLIENT_REGISTRY_FILE + '.lock';
      const deadline = Date.now() + 3000;
      let fd;
      while (fd === undefined) {
        try {
          fd = fs.openSync(lockFile, 'wx', 0o600);
        } catch (err) {
          if (err.code !== 'EEXIST') throw err;
          try {
            const stat = fs.statSync(lockFile);
            if (Date.now() - stat.mtimeMs > 10_000) fs.unlinkSync(lockFile);
          } catch { /* lock already released */ }
          if (Date.now() >= deadline) throw new Error('Timed out acquiring client registry lock.', { cause: err });
          await new Promise(resolve => setTimeout(resolve, 15));
        }
      }
      try {
        return await action();
      } finally {
        try { fs.closeSync(fd); } catch { /* ignore */ }
        try { fs.unlinkSync(lockFile); } catch { /* ignore */ }
      }
    });
    registryQueue = run.catch(() => {});
    return run;
  }

  async function getRegisteredClients(req) {
    let bqRows = [];
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, {
          query: `SELECT client_gstin, client_name, createdAt FROM ${tableName('client_registry')} WHERE ${scope}`,
          params: paramsFor(req)
        });
        bqRows = fixtures(req, rows || []);
      } catch {
        console.warn('[client_registry] BQ read failed:');
      }
    }

    const localRows = getRegisteredClientsLocal().filter(row =>
      (!row.tenant || row.tenant === req.auth.tenant) && req.auth.clients.includes(row.client_gstin))
      .map(({ tenant: _tenant, ...row }) => row);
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
    if (process.env.VERCEL || demoMode()) {
      throw new Error('Client onboarding is unavailable in this deployment.');
    }

    return withRegistryLock(() => {
      const registered = getRegisteredClientsLocal();
      if (registered.some(c => c.client_gstin === newEntry.client_gstin && (!c.tenant || c.tenant === newEntry.tenant))) {
        return { conflict: true };
      }
      registered.push(newEntry);
      const tmp = `${CLIENT_REGISTRY_FILE}.${randomUUID()}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify(registered, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, CLIENT_REGISTRY_FILE);
      } catch (err) {
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        throw new Error('Failed to save client locally.', { cause: err });
      }
      return { success: true };
    });
  }

  const isBigQueryConfigured = Boolean(project) && !demoMode() && !sandbox && !(process.env.VERCEL && !process.env.BIGQUERY_CREDENTIALS);
  let bqReadyProbe;
  async function checkBigQueryReady() {
    if (!isBigQueryConfigured) return false;
    if (!bqReadyProbe || bqReadyProbe.expires <= Date.now()) {
      bqReadyProbe = {
        expires: Date.now() + 300_000,
        promise: (async () => {
          let timer;
          try {
            const bq = getBigQueryClient();
            if (!bq) return false;
            const [rows] = await Promise.race([
              readQuery(bq, {
                query: `SELECT table_name FROM \`${project}.${dataset}.INFORMATION_SCHEMA.TABLES\` WHERE table_name = 'reconciliation_risk_ranked' LIMIT 1`,
                jobTimeoutMs: 7500,
              }),
              new Promise((_, reject) => { timer = setTimeout(reject, 8000); }),
            ]);
            return Array.isArray(rows) && rows.length > 0;
          } catch {
            return false;
          } finally {
            clearTimeout(timer);
          }
        })(),
      };
    }
    return bqReadyProbe.promise;
  }

  routes.get('/session', async (req, res) => res.json({
    mode: openMode ? 'open' : 'token',
    demo_mode: demoMode(),
    tenant: req.auth.tenant,
    user_id: req.auth.user_id,
    clients: req.auth.clients,
    named_firm: req.namedFirm,
    ...(openMode && { demo_banner: OPEN_DEMO_BANNER }),
    ...(sandbox && { agent_sandbox: true }),
    can_approve_mappings: req.auth.case_role === 'ca',
    bigquery_available: openMode ? await checkBigQueryReady() : isBigQueryConfigured,
    imports_enabled: !process.env.VERCEL && !demoMode() && req.auth.tenant === tenant,
  }));

  routes.get('/health', async (req, res) => res.json({
    status: 'ok',
    auth_mode: openMode ? 'open' : 'token',
    bigquery_available: openMode ? await checkBigQueryReady() : isBigQueryConfigured,
    imports_enabled: !process.env.VERCEL && !demoMode(),
  }));

  // 1. GET /api/clients  (TTL: 120s — stable summary stats)
  function summarizeClients(rows, quality = []) {
    const byClient = new Map();
    const ensure = gstin => {
      if (!byClient.has(gstin)) {
        byClient.set(gstin, {
          client_gstin: gstin, total_invoice_count: 0, risk_count: 0, total_itc_at_risk: 0,
          missing_in_2b_count: 0, amount_mismatch_count: 0, timing_difference_count: 0,
          duplicate_claim_count: 0, missing_in_register_count: 0, clean_match_count: 0,
          invalid_gstin_count: 0,
        });
      }
      return byClient.get(gstin);
    };
    const countMap = {
      CLEAN_MATCH: 'clean_match_count',
      TIMING_DIFFERENCE: 'timing_difference_count',
      MISSING_IN_2B: 'missing_in_2b_count',
      AMOUNT_MISMATCH: 'amount_mismatch_count',
      MISSING_IN_REGISTER: 'missing_in_register_count',
      DUPLICATE_CLAIM: 'duplicate_claim_count',
    };
    for (const r of rows) {
      if (!r.client_gstin || !r.risk_label) continue;
      const summary = ensure(r.client_gstin);
      summary.total_invoice_count++;
      const field = countMap[r.mismatch_type];
      if (field) summary[field]++;
      if (['CRITICAL', 'HIGH'].includes(r.risk_label)) summary.risk_count++;
      summary.total_itc_at_risk += parseFloat(r.itc_at_risk) || 0;
    }
    for (const flag of quality) {
      if (!flag.client_gstin) continue;
      ensure(flag.client_gstin).invalid_gstin_count++;
    }
    return [...byClient.values()].map(c => ({
      ...c,
      total_itc_at_risk: Math.round(c.total_itc_at_risk * 100) / 100,
    }));
  }

  function summarizeByClient(rows) {
    const byClient = {};
    rows.forEach(r => {
      const k = r.client_gstin || 'UNKNOWN';
      if (!byClient[k]) byClient[k] = { client_gstin: k, total_invoices: 0, risk_count: 0, total_itc_at_risk: 0, missing_in_2b: 0, amount_mismatch: 0, timing_diff: 0, duplicate: 0 };
      byClient[k].total_invoices++;
      if (['CRITICAL', 'HIGH'].includes(r.risk_label)) byClient[k].risk_count++;
      byClient[k].total_itc_at_risk += parseFloat(r.itc_at_risk) || 0;
      if (r.mismatch_type === 'MISSING_IN_2B') byClient[k].missing_in_2b++;
      if (r.mismatch_type === 'AMOUNT_MISMATCH') byClient[k].amount_mismatch++;
      if (r.mismatch_type === 'TIMING_DIFFERENCE') byClient[k].timing_diff++;
      if (r.mismatch_type === 'DUPLICATE_CLAIM') byClient[k].duplicate++;
    });
    return Object.values(byClient).map(c => ({
      ...c, total_itc_at_risk: Math.round(c.total_itc_at_risk * 100) / 100,
    })).sort((a, b) => b.total_itc_at_risk - a.total_itc_at_risk);
  }

  function summarizeTrend(rows) {
    const byPeriod = {};
    rows.forEach(r => {
      const k = r.filing_period || 'No GSTR-2B record';
      if (!byPeriod[k]) byPeriod[k] = { filing_period: k, total_invoices: 0, mismatch_count: 0, total_itc_at_risk: 0, critical_count: 0, high_count: 0 };
      byPeriod[k].total_invoices++;
      if (r.mismatch_type !== 'CLEAN_MATCH') byPeriod[k].mismatch_count++;
      byPeriod[k].total_itc_at_risk += parseFloat(r.itc_at_risk) || 0;
      if (r.risk_label === 'CRITICAL') byPeriod[k].critical_count++;
      if (r.risk_label === 'HIGH') byPeriod[k].high_count++;
    });
    return Object.values(byPeriod).map(p => ({
      ...p, total_itc_at_risk: Math.round(p.total_itc_at_risk * 100) / 100,
    })).sort((a, b) => String(a.filing_period).localeCompare(String(b.filing_period)));
  }

  function summarizeVendors(rows) {
    const byVendor = {};
    rows.forEach(r => {
      const k = r.vendor_gstin;
      if (!k) return;
      if (!byVendor[k]) {
        byVendor[k] = {
          vendor_gstin: k, vendor_name: r.vendor_name || k, total_invoices: 0, clean_matches: 0,
          missing_in_2b: 0, amount_mismatches: 0, timing_differences: 0, duplicate_claims: 0, total_itc_at_risk: 0,
        };
      }
      const v = byVendor[k];
      v.total_invoices++;
      if (r.mismatch_type === 'CLEAN_MATCH') v.clean_matches++;
      else if (r.mismatch_type === 'MISSING_IN_2B') v.missing_in_2b++;
      else if (r.mismatch_type === 'AMOUNT_MISMATCH') v.amount_mismatches++;
      else if (r.mismatch_type === 'TIMING_DIFFERENCE') v.timing_differences++;
      else if (r.mismatch_type === 'DUPLICATE_CLAIM') v.duplicate_claims++;
      v.total_itc_at_risk += parseFloat(r.itc_at_risk) || 0;
    });
    return Object.values(byVendor).map(v => ({
      ...v,
      total_itc_at_risk: Math.round(v.total_itc_at_risk * 100) / 100,
      match_rate: v.total_invoices > 0 ? Math.round((v.clean_matches / v.total_invoices) * 1000) / 10 : 0,
    })).sort((a, b) => b.total_itc_at_risk - a.total_itc_at_risk || a.vendor_gstin.localeCompare(b.vendor_gstin));
  }

  routes.get('/clients', async (req, res) => {
    if (sandbox) {
      const localRows = imports.completedRows(req) || [];
      const localSummary = summarizeClients(localRows, imports.qualityFlags(req));
      const seen = new Set(localSummary.map(row => row.client_gstin));
      const combined = [
        ...localSummary,
        ...sandbox.clients.filter(client => !seen.has(client.client_gstin)),
      ];
      return res.json(fixtures(req, combined));
    }
    if (demoMode()) return res.json(fixtures(req, MOCK_CLIENTS));
    let bqClients;
    const bq = req.inputs.source === 'local' ? null : getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, {
          query: `SELECT ${columns('reconciliation_summary_by_client')} FROM ${tableName('reconciliation_summary_by_client')} WHERE ${scope}`,
          params: paramsFor(req),
        });
        bqClients = fixtures(req, rows.map(normalizeClientRow)).filter(c => Boolean(c.client_gstin));
      } catch (err) {
        console.warn('[/api/clients] BQ failed:');
        return unavailable(res);
      }
    } else if (req.inputs.source === 'local' || (!project && !process.env.VERCEL)) {
      const localRows = imports.completedRows(req);
      if (localRows === null) {
        if (req.inputs.source === 'local') return forbidden(res);
        bqClients = [];
      } else {
        bqClients = fixtures(req, summarizeClients(localRows, imports.qualityFlags(req)));
      }
    } else {
      return unavailable(res);
    }

    // Merge registered clients that aren't yet in BQ summary
    const registered = await getRegisteredClients(req);
    const registeredByGstin = new Map(registered.map(r => [r.client_gstin, r]));
    const existingGstins = new Set(bqClients.map(c => c.client_gstin));

    const merged = bqClients.map(c => ({
      ...c,
      ...(registeredByGstin.get(c.client_gstin)?.client_name ? { client_name: registeredByGstin.get(c.client_gstin).client_name } : {}),
    }));
    registered.forEach(reg => {
      if (reg.client_gstin && !existingGstins.has(reg.client_gstin)) {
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

    return res.json(merged.filter(c => Boolean(c.client_gstin)));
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

    if (!req.auth.clients.includes(cleanGstin)) return forbidden(res);
    if (client_name !== undefined && (typeof client_name !== 'string' || client_name.length > 160)) {
      return res.status(400).json({ error: 'Client name must be a string of at most 160 characters.' });
    }
    const sanitizedName = sanitizeClientName(client_name, cleanGstin);
    const registered = await getRegisteredClients(req);
    if (registered.some(c => c.client_gstin === cleanGstin)) {
      return res.status(409).json({ error: `Client GSTIN ${cleanGstin} is already onboarded.` });
    }

    const newEntry = { client_gstin: cleanGstin, client_name: sanitizedName, createdAt: new Date().toISOString() };

    try {
      const saved = await saveRegisteredClient({ ...newEntry, tenant: req.auth.tenant });
      if (saved?.conflict) {
        return res.status(409).json({ error: `Client GSTIN ${cleanGstin} is already onboarded.` });
      }
      clearCache('/api/clients');
      return res.json({ success: true, client: newEntry });
    } catch (err) {
      console.warn('[POST /api/clients] Save failed:');
      return res.status(403).json({ error: err.message });
    }
  });

  // 2. GET /api/reconciliation  (TTL: 120s — keyed by full query string incl. filters)
  // SQL LIMIT/OFFSET is applied AT THE DATABASE LEVEL — we never fetch all rows
  // into Node memory and slice in JS. Confirmed: WHERE + LIMIT + OFFSET are part
  // of the parameterised SQL sent to BigQuery.
  function reconciliationFilter(req) {
    const { client_gstin, risk_label, mismatch_type, search, exclude_clean, type } = req.inputs;
    const filters = [scope];
    const params = paramsFor(req);
    for (const [column, value] of Object.entries({ client_gstin, risk_label, mismatch_type })) {
      if (!value) continue;
      filters.push(`${column} = @${column}`);
      params[column] = value;
    }
    if (exclude_clean || type === 'detailed') filters.push("mismatch_type != 'CLEAN_MATCH'");
    if (search) {
      filters.push('(STRPOS(LOWER(invoice_number), @search) > 0 OR STRPOS(LOWER(vendor_name), @search) > 0 OR STRPOS(LOWER(vendor_gstin), @search) > 0)');
      params.search = search;
    }
    return { where: `WHERE ${filters.join(' AND ')}`, params };
  }

  function filterLocalRows(rows, { risk_label, mismatch_type, search, exclude_clean, type }) {
    return rows.filter(row => row.risk_label &&
      (!risk_label || row.risk_label === risk_label) &&
      (!mismatch_type || row.mismatch_type === mismatch_type) &&
      (!(exclude_clean || type === 'detailed') || row.mismatch_type !== 'CLEAN_MATCH') &&
      (!search || [row.invoice_number, row.vendor_gstin, row.vendor_name].some(value => value?.toLowerCase().includes(search))))
      .sort((a, b) => RISK_ORDER.indexOf(a.risk_label) - RISK_ORDER.indexOf(b.risk_label) ||
        b.itc_at_risk - a.itc_at_risk || a.reconciliation_id.localeCompare(b.reconciliation_id));
  }

  const localImportBlocked = res => res.status(409).json({
    error: 'The latest local import needs review. Open Import exceptions to inspect it.',
    code: 'LOCAL_IMPORT_BLOCKED',
  });

  routes.get('/exports', async (req, res) => {
    const { type } = req.inputs;
    if (demoMode()) return res.status(403).json({ error: 'Demo exports are disabled.' });
    if (!type) return res.status(400).json({ error: 'An export type is required.' });
    if (req.inputs.source === 'local') {
      const local = type === 'quality' ? null : imports.reconciliationSnapshot(req);
      if (local?.blocked) return localImportBlocked(res);
      const records = type === 'quality' ? imports.qualitySnapshot(req) : local?.rows;
      if (!records) return forbidden(res);
      const rows = type === 'quality' ? records : filterLocalRows(records, req.inputs);
      return sendSnapshot(res, type, rows, new Date().toISOString(), 'imported_locally');
    }
    const bq = getBigQueryClient();
    if (!bq) return unavailable(res);
    const { where, params } = reconciliationFilter(req);
    let select = `SELECT ${columns('reconciliation_risk_ranked')} FROM ${rankedView} ${where} ORDER BY ${ORDER}`;
    if (type === 'quality') {
      if (req.inputs.risk_label || req.inputs.mismatch_type || req.inputs.search || req.inputs.exclude_clean) {
        return res.status(400).json({ error: 'Quality exports accept only a client scope.' });
      }
      select = `SELECT ${columns('data_quality_flags')} FROM ${tableName('data_quality_flags')} ${where}
        ORDER BY client_gstin, reconciliation_id`;
    } else if (type === 'summary') {
      select = `SELECT client_gstin, filing_period, mismatch_type, risk_label,
        COUNT(*) AS record_count, SUM(itc_at_risk) AS total_itc_at_risk FROM ${rankedView} ${where}
        GROUP BY client_gstin, filing_period, mismatch_type, risk_label
        ORDER BY client_gstin, filing_period, mismatch_type, risk_label`;
    } else if (type === 'compliance') {
      select = `SELECT vendor_gstin, MIN(vendor_name) AS vendor_name, COUNT(*) AS total_invoices,
        COUNTIF(mismatch_type = 'CLEAN_MATCH') AS clean_matches, COUNTIF(mismatch_type = 'MISSING_IN_2B') AS missing_in_2b,
        ROUND(SUM(itc_at_risk), 2) AS total_itc_at_risk,
        ROUND(100 * SAFE_DIVIDE(COUNTIF(mismatch_type = 'CLEAN_MATCH'), COUNT(*)), 1) AS match_rate
        FROM ${rankedView} ${where} GROUP BY vendor_gstin ORDER BY total_itc_at_risk DESC, vendor_gstin`;
    }
    try {
      const [[snapshot]] = await readQuery(bq, {
        query: `SELECT CURRENT_TIMESTAMP() AS snapshot_at,
          ARRAY(${select.replace(/^SELECT /, 'SELECT AS STRUCT ')} LIMIT @export_limit) AS rows`,
        params: { ...params, export_limit: MAX_ROWS + 1 },
      });
      if (!snapshot?.snapshot_at || !Array.isArray(snapshot.rows)) return unavailable(res);
      return sendSnapshot(res, type, snapshot.rows.map(formatBqRow), formatBqRow(snapshot).snapshot_at);
    } catch {
      return unavailable(res);
    }
  });

  routes.get('/reconciliation', async (req, res) => {
    const { client_gstin, risk_label, mismatch_type, limit, offset, search, exclude_clean } = req.inputs;
    if (req.inputs.source === 'local' || (!demoMode() && !project && !process.env.VERCEL)) {
      const local = imports.reconciliationPage(req, req.inputs);
      if (!local) return req.inputs.source === 'local' ? forbidden(res) : unavailable(res);
      if (local.blocked) return localImportBlocked(res);
      return res.json({ data: local.data.map(withExplanation),
        total: local.total, limit, offset, source: 'imported_locally' });
    }
    if (demoMode()) {
      const matching = fixtures(req, MOCK_RECONCILIATION).filter(row =>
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
    const { where, params } = reconciliationFilter(req);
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
      const data = fixtures(req, rows.map(({ result_count, ...row }) => formatBqRow(row))).map(withExplanation);
      return res.json({ data, total, limit, offset });
    } catch (err) {
      console.warn('[reconciliation] BigQuery read failed:');
      return unavailable(res);
    }
  });

  async function findInvoice(req, reconciliation_id, { localOnly = false, includeQuality = false, includeArchived = false } = {}) {
    if (demoMode()) return fixtures(req, MOCK_RECONCILIATION).find(row => row.reconciliation_id === reconciliation_id);
    const local = imports.findLocalRow(req, reconciliation_id, { includeQuality });
    if (local) return local;
    if (includeArchived) {
      const archived = app.locals.caseOutreach.archivedEvidence(req, reconciliation_id);
      if (archived) return archived;
    }
    if (localOnly) return null;
    const bq = getBigQueryClient();
    if (!bq) throw new Error('BigQuery is not configured.');
    const [rows] = await readQuery(bq, {
      query: `SELECT ${columns('reconciliation_risk_ranked')} FROM ${rankedView} WHERE reconciliation_id = @reconciliation_id AND ${scope} LIMIT 2`,
      params: paramsFor(req, { reconciliation_id }),
    });
    if (rows.length > 1) throw new Error('Reconciliation ID is not unique.');
    if (rows.length) return req.auth.clients.includes(rows[0].client_gstin) ? formatBqRow(rows[0]) : null;
    if (!includeQuality) return null;
    const [quality] = await readQuery(bq, {
      query: `SELECT ${columns('reconciliation_risk_ranked')}, flag_type FROM ${tableName('reconciliation_matches')}
        WHERE reconciliation_id = @reconciliation_id AND ${scope} AND flag_type = 'UNKNOWN_AMOUNT' LIMIT 2`,
      params: paramsFor(req, { reconciliation_id }),
    });
    if (quality.length > 1) throw new Error('Reconciliation ID is not unique.');
    return quality.length && req.auth.clients.includes(quality[0].client_gstin) ? formatBqRow(quality[0]) : null;
  }

  async function hasStatement(req, invoice, period) {
    if (!period || !req.auth.clients.includes(invoice.client_gstin)) return false;
    if (invoice.data_source === 'imported_locally') return invoice.local_filing_period === period && Boolean(invoice.statement_import_id);
    const bq = getBigQueryClient();
    if (!bq) throw new Error('BigQuery is not configured.');
    const [rows] = await readQuery(bq, {
      query: `SELECT 1 FROM ${tableName('gstr2b_raw')}
        WHERE UPPER(TRIM(recipient_gstin)) = @client AND filing_period = @period LIMIT 1`,
      params: { client: invoice.client_gstin, period },
    });
    return rows.length > 0;
  }

  routes.get('/reconciliation/detail', async (req, res) => {
    try {
      const row = await findInvoice(req, req.inputs.reconciliation_id, {
        includeQuality: !process.env.VERCEL, includeArchived: true,
      });
      if (!row) return res.status(404).json({ error: 'Reconciliation record not found.' });
      if (row.flag_type === 'UNKNOWN_AMOUNT' || row.case_evidence_archived) return res.json(row);
      return res.json(withExplanation(row));
    } catch (err) {
      console.warn('[reconciliation/detail] Record lookup failed.');
      return unavailable(res);
    }
  });

  routes.get('/communication/draft', async (req, res) => {
    const { reconciliation_id, draft_type, lang } = req.inputs;
    let row;
    try {
      row = await findInvoice(req, reconciliation_id);
    } catch (err) {
      console.warn('[communication/draft] Record lookup failed.');
      return unavailable(res);
    }
    if (!row) return res.status(404).json({ error: 'Reconciliation record not found.' });
    const content = buildContent(row, draft_type, lang);
    const respond = result => res.json({
      draft: result.text, source: result.source,
      provenance: { source: result.source, audience: content.audience },
    });
    if (demoMode() || content.audience === 'internal') return respond(content.template);
    if (activeDrafts >= 4) {
      return res.status(429).json({ error: 'Draft generation is busy. Try again shortly.', code: 'DRAFT_BUSY' });
    }
    activeDrafts++;
    try {
      return respond(await ai.generate(row, draft_type, lang));
    } finally {
      activeDrafts--;
    }
  });

  routes.get('/data-quality', async (req, res) => {
    if (req.inputs.source === 'local') {
      const localSnapshot = imports.qualitySnapshot(req);
      if (localSnapshot === null) return forbidden(res);
      return res.json({
        data: localSnapshot.map(row => ({ ...row, validation_error: row.validation_error || row.explanation })),
        coverage: 'local_only',
      });
    }
    const localFlags = (imports.qualitySnapshot(req) ?? []).map(row => ({
      ...row, validation_error: row.validation_error || row.explanation,
    }));
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, { query: `SELECT ${columns('data_quality_flags')} FROM ${tableName('data_quality_flags')} WHERE ${scope}${req.inputs.client_gstin ? ' AND client_gstin = @client_gstin' : ''}`,
          params: paramsFor(req, req.inputs.client_gstin ? { client_gstin: req.inputs.client_gstin } : {}) });
        const dbFlags = fixtures(req, rows.map(formatBqRow));
        return res.json([...dbFlags, ...localFlags]);
      } catch (err) {
        console.warn('[/api/data-quality] BQ failed:');
      }
    }
    if (localFlags.length) return res.json({ data: localFlags, coverage: 'local_only' });
    if (!demoMode()) return unavailable(res);
    return res.json(fixtures(req, MOCK_DATA_QUALITY_FLAGS));
  });

  // 5. GET /api/benchmark  (TTL: 300s — completely static CSV, never changes)
  routes.get('/benchmark', benchmark);

  // 6. Cache stats endpoint (useful for debugging)
  routes.get('/cache-stats', (req, res) => res.json(cache.stats()));

  function localAnalyticsRows(req) {
    const rows = imports.completedRows(req);
    if (rows === null) return null;
    return fixtures(req, rows.filter(r => r.risk_label));
  }

  // 7. Analytics: ITC at risk ranked by client_gstin
  routes.get('/analytics/risk-by-client', async (req, res) => {
    if (req.inputs.source === 'local' || (!demoMode() && !project && !process.env.VERCEL)) {
      const localRows = localAnalyticsRows(req);
      if (localRows === null) return req.inputs.source === 'local' ? forbidden(res) : unavailable(res);
      return res.json(summarizeByClient(localRows));
    }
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
            WHERE ${scope}
            GROUP BY client_gstin
            ORDER BY total_itc_at_risk DESC
          `, params: paramsFor(req)
        });
        return res.json(rows.map(formatBqRow));
      } catch (err) {
        console.warn('[/api/analytics/risk-by-client] BQ failed:');
      }
    }
    // Minimal mock fallback: derive from MOCK_RECONCILIATION
    if (!demoMode()) return unavailable(res);
    return res.json(summarizeByClient(fixtures(req, MOCK_RECONCILIATION)));
  });

  // 8. Analytics: mismatch count + ITC at risk by filing_period (time trend)
  // Behavior:
  // - If client_gstin is provided: returns monthly trend filtered to that specific client.
  // - If client_gstin is omitted/falsy: returns full cross-client aggregate across all clients (never empty or defaulted).
  routes.get('/analytics/trend', async (req, res) => {
    const { client_gstin } = req.inputs;
    if (req.inputs.source === 'local' || (!demoMode() && !project && !process.env.VERCEL)) {
      const localRows = localAnalyticsRows(req);
      if (localRows === null) return req.inputs.source === 'local' ? forbidden(res) : unavailable(res);
      return res.json(summarizeTrend(localRows));
    }
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const whereClauses = [scope];
        const params = paramsFor(req);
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
          `,
          params
        });
        return res.json(rows.map(formatBqRow));
      } catch (err) {
        console.warn('[/api/analytics/trend] BQ failed:');
      }
    }
    // Mock fallback — optionally filtered by client_gstin
    if (!demoMode()) return unavailable(res);
    return res.json(summarizeTrend(fixtures(req, MOCK_RECONCILIATION)));
  });

  // 9. GET /api/vendor-summary  — per-vendor aggregation from vendor_compliance_summary view.
  // Returns one row per vendor (~80 rows). Aggregation happens in BigQuery, not the frontend,
  // so CLEAN_MATCH rows (ordered last in risk_ranked) are correctly counted here.
  routes.get('/vendor-summary', async (req, res) => {
    if (req.inputs.source === 'local' || (!demoMode() && !project && !process.env.VERCEL)) {
      const localRows = localAnalyticsRows(req);
      if (localRows === null) return req.inputs.source === 'local' ? forbidden(res) : unavailable(res);
      return res.json(summarizeVendors(localRows));
    }
    const bq = getBigQueryClient();
    if (bq) {
      try {
        const [rows] = await readQuery(bq, {
          query: `
            SELECT
              vendor_gstin,
              MIN(vendor_name) AS vendor_name,
              COUNT(*) AS total_invoices,
              COUNTIF(mismatch_type = 'CLEAN_MATCH') AS clean_matches,
              COUNTIF(mismatch_type = 'MISSING_IN_2B') AS missing_in_2b,
              COUNTIF(mismatch_type = 'AMOUNT_MISMATCH') AS amount_mismatches,
              COUNTIF(mismatch_type = 'TIMING_DIFFERENCE') AS timing_differences,
              COUNTIF(mismatch_type = 'DUPLICATE_CLAIM') AS duplicate_claims,
              ROUND(SUM(itc_at_risk), 2) AS total_itc_at_risk,
              ROUND(100 * SAFE_DIVIDE(COUNTIF(mismatch_type = 'CLEAN_MATCH'), COUNT(*)), 1) AS match_rate
            FROM ${rankedView}
            WHERE ${scope} AND vendor_gstin IS NOT NULL
              ${req.inputs.client_gstin ? 'AND client_gstin = @client_gstin' : ''}
            GROUP BY vendor_gstin
            ORDER BY total_itc_at_risk DESC, vendor_gstin
          `, params: paramsFor(req, req.inputs.client_gstin ? { client_gstin: req.inputs.client_gstin } : {})
        });
        return res.json(rows.map(formatBqRow));
      } catch (err) {
        console.warn('[/api/vendor-summary] BQ failed:');
      }
    }

    // Mock fallback: derive per-vendor aggregation from MOCK_RECONCILIATION
    if (!demoMode()) return unavailable(res);
    return res.json(summarizeVendors(fixtures(req, MOCK_RECONCILIATION)));
  });




  routes.get('/ready', async (req, res) => {
    const configured = geminiConfigured();
    const gemini = { configured, status: configured ? geminiStatus() : 'unconfigured' };
    let timer;
    try {
      const bq = getBigQueryClient();
      if (!bq) throw new Error();
      await Promise.race([
        readQuery(bq, { query: `SELECT reconciliation_id FROM ${rankedView} WHERE ${scope} LIMIT 1`,
          params: paramsFor(req), jobTimeoutMs: 4500 }),
        new Promise((_, reject) => { timer = setTimeout(reject, 5000); }),
      ]);
      return res.json({ status: 'ready', bigquery: 'ready', gemini, revision: process.env.VERCEL_GIT_COMMIT_SHA || null });
    } catch {
      return res.status(503).json({ status: 'unready', bigquery: 'unavailable', gemini, code: 'DATA_SOURCE_UNAVAILABLE' });
    } finally {
      clearTimeout(timer);
    }
  });

  const reviews = registerReviewRoutes(routes, { findInvoice, dataDir, demoMode });
  const tenant = openMode ? OPEN_DEMO_TENANT : (process.env.DECISIONFORGE_TENANT || 'local');
  const importDir = process.env.DECISIONFORGE_IMPORT_DIR || path.join(dataDir, 'local-imports');
  const caseDir = process.env.DECISIONFORGE_CASE_DIR || path.join(dataDir, 'local-cases');
  const reviewDir = process.env.DECISIONFORGE_REVIEW_DIR || path.join(dataDir, 'local-reviews');
  const mailbox = options.caseMailbox ?? (openMode
    ? createSimulatedMailbox(tenant)
    : (process.env.VERCEL || demoMode() ? null : createCaseMailbox()));
  const origin = clientIntakeOrigin();
  const publicIntake = express.Router();
  const imports = registerImportRoutes(routes, importDir,
    tenant, origin, (...scope) => app.locals.caseOutreach.queueLocalEvidence(...scope), { openMode });
  app.locals.caseOutreach = registerCaseRoutes(routes, {
    findInvoice, localRows: req => imports.completedRows(req), hasStatement,
    periodInputs: (req, keys, details) => imports.periodInputs(req, keys, details),
    vendorHistory: (req, client, period, vendorGstin) => imports.vendorHistory(req, client, period, vendorGstin),
    intake: { imports, origin, tenant, publicIntake },
    dataDir, demoMode, mailbox, now: options.caseNow, chooseCaseTool: options.chooseCaseTool,
    fixturePlanner: options.fixturePlanner ?? Boolean(sandbox),
  });
  const autoSeedEnabled = openMode && !options.skipAutoSeed && !sandbox && !options.seedDemo && !demoMode() && !process.env.VERCEL;
  if (autoSeedEnabled) {
    pendingBootSeed = seedDemoWorkspace({ dataDir, importDir, caseDir, reviewDir, tenant, force: false, skipCloseBoard: false })
      .catch(err => { console.warn('[open-demo] Auto-seed failed:', err.message); });
  }
  app.locals.seedDemo = options.seedDemo || (autoSeedEnabled ? async () => {
    imports.close?.();
    app.locals.caseOutreach.close?.();
    reviews.close?.();
    return seedDemoWorkspace({ dataDir, importDir, caseDir, reviewDir, tenant, force: true, skipCloseBoard: false });
  } : null);

  const resetCounters = new Map();
  let resetWindowStart = 0;
  function limitReset(req, res) {
    const now = Date.now();
    if (now - resetWindowStart >= 60_000) {
      resetCounters.clear();
      resetWindowStart = now;
    }
    const key = req.socket?.remoteAddress || 'unknown';
    const count = (resetCounters.get(key) || 0) + 1;
    if (count > 5 || (!resetCounters.has(key) && resetCounters.size >= 1024)) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((resetWindowStart + 60_000 - now) / 1000))));
      res.status(429).json({ error: 'Too many demo reset requests. Try again shortly.', code: 'RATE_LIMITED' });
      return true;
    }
    resetCounters.set(key, count);
    return false;
  }

  routes.get('/demo/info', (req, res) => {
    if (!openMode) return forbidden(res);
    return res.json({
      mode: 'open',
      tenant: req.auth.tenant,
      demo_banner: OPEN_DEMO_BANNER,
      simulated: {
        auth: true,
        mailbox: true,
        mailbox_provider: mailbox?.simulated ? 'simulated' : 'none',
        agent_planner: sandbox ? 'scripted_fixture' : (geminiConfigured() ? 'gemini_live' : 'template_fallback'),
        gemini_configured: geminiConfigured(),
        gmail_enabled: false,
      },
      guardrails: {
        admin_routes_denied: true,
        upload_limit_bytes: OPEN_DEMO_UPLOAD_MAX_BYTES,
        staged_upload_ttl_ms: OPEN_DEMO_STAGE_TTL_MS,
        rate_limits_enabled: true,
        reset_rate_limit_per_minute: 5,
      },
    });
  });

  routes.post('/demo/reset', async (req, res) => {
    if (!openMode) return forbidden(res);
    if (limitReset(req, res)) return;
    clearCache();
    imports.reset?.();
    app.locals.caseOutreach.reset?.();
    reviews.reset?.();
    await withRegistryLock(() => {
      if (fs.existsSync(CLIENT_REGISTRY_FILE)) fs.unlinkSync(CLIENT_REGISTRY_FILE);
    });
    const seeded = await app.locals.seedDemo?.();
    return res.json({ status: 'reset', tenant, ...(seeded || {}) });
  });
  app.locals.close = () => {
    imports.close?.();
    app.locals.caseOutreach.close?.();
    reviews.close?.();
  };

  if (sandbox) {
    routes.get('/agent-sandbox', (_req, res) => res.json(sandbox.state()));
    routes.post('/agent-sandbox/:action', async (req, res) => {
      if (req.auth.case_role !== 'ca') return forbidden(res);
      try {
        await sandbox.act(req.params.action);
        return res.json(sandbox.state());
      } catch (error) {
        return res.status(422).json({ error: error.message });
      }
    });
  }

  let localProbe;
  routes.get('/local-ready', async (req, res) => {
    if (process.env.VERCEL || demoMode() || !req.auth.user_id || req.auth.tenant !== tenant) {
      return res.status(403).json({ error: 'Local readiness is available to named users of the local firm.' });
    }
    if (!localProbe || localProbe.expires <= Date.now()) {
      localProbe = {
        expires: Date.now() + 30000,
        result: Promise.resolve().then(async () => {
          app.locals.caseOutreach.checkStorage();
          await imports.checkLocalPipeline();
          return { status: 'ready', sqlite: 'ready', import_worker: 'ready' };
        }).catch(() => ({ status: 'unready', code: 'LOCAL_PIPELINE_UNAVAILABLE' })),
      };
    }
    const result = await localProbe.result;
    return res.status(result.status === 'ready' ? 200 : 503).json({
      ...result, web_served: serveWeb, gemini_configured: geminiConfigured(), mailbox_configured: Boolean(mailbox),
    });
  });

  routes.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = [400, 413, 415].includes(error.status) ? error.status : 500;
    return res.status(status).json({ error: status === 500 ? 'Internal server error.' : 'Invalid request body.' });
  });
  const STATIC_CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  function setStaticHeaders(res, bundled = false) {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Frame-Options', 'DENY');
    res.set('Content-Security-Policy', STATIC_CSP);
    res.set('Cache-Control', bundled ? 'public, max-age=31536000, immutable' : 'no-cache');
  }

  app.use('/api/client-intake', publicIntake);
  app.use('/api', routes, (req, res) => res.status(404).json({ error: 'API route not found.' }));
  if (serveWeb) {
    app.use(express.static(webRoot, {
      redirect: false, dotfiles: 'deny',
      setHeaders(res, filename) {
        const bundled = path.dirname(filename) === path.join(webRoot, 'assets');
        setStaticHeaders(res, bundled);
      },
    }));
  }
  app.use((req, res, next) => (req.path.toLowerCase().replace(/\/$/, '') === '/reconciliation'
    ? routes(req, res, next) : next()));
  app.use((req, res) => {
    const dotfile = /(?:^|\/)\./.test(req.path);
    const missingAsset = /\.[a-z0-9]{1,8}$/i.test(req.path);
    if (serveWeb && ['GET', 'HEAD'].includes(req.method) && !dotfile && !missingAsset) {
      setStaticHeaders(res, false);
      return res.sendFile(path.join(webRoot, 'index.html'));
    }
    return res.status(404).type('text/plain').send('Not found.');
  });
  return app;
}

module.exports = { createApp };
