# Zamp AP Workbench — Autonomous Invoice Processing & PO Reconciliation (PS-1)

An Accounts Payable verification, exception-resolution, and purchase order reconciliation prototype built for **Problem Statement 1: Invoice Processing — From PDF to Decision**.

This client-side application ingests real supplier invoice PDFs (via drag-and-drop upload or dynamically generated vendor test scenarios), extracts structured header and line-item data from the PDF text layer, validates internal arithmetic and procurement compliance against a demo Vendor Master and Purchase Order Register, and produces an explainable determination (`APPROVED`, `REVIEW`, `HOLD`, or `REJECTED`) with structured field-correction and revalidation controls.

> **Prototype Scope Disclosure**: This is a self-contained client-side case-study prototype using demo vendor and purchase order data persisted in browser `localStorage`. An `APPROVED` outcome means the invoice passed all automated or human-reviewed checks and was recorded in the workspace's local demo ledger and PO balance—it does **not** execute a bank transfer, post to an external ERP, provide a multi-user transactional database, or bundle an OCR engine.

---

## 1. Setup, Verification & Preview Commands

- **Node Version**: Node `>=22.13.0` (`22.13.0` declared in `.nvmrc` and `package.json`)
- **Package Manager**: `npm` (with committed `package-lock.json`)

No external API keys or environment variables are required; all PDF parsing, SHA-256 hashing, and rules evaluation execute deterministically in the local runtime.

```bash
# 1. Clean install from committed lockfile
npm ci

# 2. TypeScript type checking
npm run typecheck

# 3. Automated unit, regression & user-journey test suite (node:test + tsx)
npm test

# 4. Build production static bundle (outputs to dist/)
npm run build

# 5. Verify dependency security audit (0 vulnerabilities)
npm audit
npm audit --omit=dev

# 6. Start local development server on http://localhost:3000
npm run dev

# 7. Run production-preview server against built dist/ bundle
npx vite preview --port 4173
```

---

## 2. Supported Inputs, Matching Scope & Extraction Architecture

- **Real Binary PDF Ingestion & Bounded Parsing**:
  - Validates `%PDF-` file header signature and enforces intake size bounds (`> 0 B` and `<= 15 MB`), page bounds (`<= 25 pages`, `PDF_PAGE_LIMIT_EXCEEDED`), extracted text bounds (`<= 200,000 chars`, `PDF_TEXT_LIMIT_EXCEEDED`), parse duration timeout (`15s`, `PDF_PARSE_TIMEOUT`), `AbortSignal` cancellation (`RUN_CANCELLED`), and encrypted/password-protected PDF rejection (`ENCRYPTED_PDF`).
  - Computes a cryptographic `SHA-256` fingerprint of the binary PDF via Web Crypto.
- **Multi-Layout Vector PDF Extraction (`pdfjs-dist@6.5.438`)**:
  - Extracts glyph coordinates per page, reconstructs horizontal text lines, and parses:
    - **Document-Type Classification**: Contextually classifies documents before payable approval (`PAYABLE_INVOICE`, `CREDIT_NOTE`, `DEBIT_NOTE`, `PRO_FORMA`, `STATEMENT`, `QUOTATION`, `PURCHASE_ORDER`, `RECEIPT`). Unsupported non-payable documents route to `REVIEW` (`NON_PAYABLE_DOCUMENT`) with zero positive PO commitment, and cannot be converted into payable invoices through ordinary field edits. Harmless line-item descriptions referencing a prior credit note do not trigger false blocks.
    - **Authoritative Field Conflict Detection**: Collects all candidate values with page and line provenance for `invoiceNumber`, `poNumber`, `total`, `invoiceDate`, `currency`, and `vendorName`. Repeated identical normalized values across pages are accepted; distinct conflicting candidates route to `REVIEW` (`CONFLICTING_INVOICE_NUMBER`, `CONFLICTING_PO_NUMBER`, `CONFLICTING_TOTAL`, `CONFLICTING_DATE`) with zero PO commitment until explicitly resolved and attested by a reviewer.
    - **Supplier Identity**: Isolates issuer lines (`Supplier:`, `Vendor:`, `From:`, and top header lines) from recipient blocks (`Bill To:`, `Ship To:`, `Remit To:`), preserves the extracted source issuer name, and requires normalized full-name equality or a curated full-alias match for automatic approval. Substring or extended legal-name matches (e.g., resellers or subsidiaries) are flagged as candidate suggestions requiring human review (`REVIEW` / `UNVERIFIED_VENDOR_IDENTITY`).
    - **Invoice Metadata**: Extracts and canonicalizes invoice numbers (stripping recognized presentation prefixes such as `INV-`, `INVOICE #`, or `INV` before digits/vendor codes while preserving legitimate `INV*` words), validates actual calendar dates (preferring `Invoice Date` / `Issue Date` over `Due Date` and flagging ambiguous numeric dates), and extracts explicit `PO-XXXX` references.
    - **Line Items, Financial Totals & Contextual Currency Evidence**: Supports 4-column (`Description | Qty | Unit Price | Amount`), numbered (`1. ... @ $...`), unit-suffixed (`60 hrs`, `10 ea`), and 2-column flat-fee/bundled service schedules (`Description | Amount`), plus explicit or tax-inclusive subtotals/totals, strict US monetary grouping validation (`MALFORMED_MONEY_FORMAT`), and contextual currency detection (`USD`, `CAD`, `EUR`, `GBP`, `AUD`, `JPY`, `CHF`, `INR`, `UNKNOWN`, `MIXED` on contradictory monetary currencies, or `AMBIGUOUS_DOLLAR` when bare `$` appears without USD/US evidence or with foreign dollar jurisdiction markers). Non-monetary identifier tokens such as `Invoice No: AUD-1001` or `PO: EUR-4501` never override explicit USD amounts.
- **Arithmetic Verification & 1-Cent Rounding Policy**:
  - To reach `APPROVED`, an invoice must contain at least one extracted or manually entered line item whose extended amount (`qty × unitPrice = amount`, or flat-fee `1 × amount = amount`) and sum of line items reconcile with the subtotal, tax, and invoice total within a **`±$0.01` (`1 cent`, `RULES.mathRoundingToleranceCents = 1`)** integer-cent rounding tolerance.
  - **Total-only or summary-only invoices** (where a total or subtotal+tax is present, but no line-item schedule was extracted) are routed to **`REVIEW` (`UNVERIFIED_ARITHMETIC`)**. The system never claims that arithmetic was verified or that all checks passed when line-item supporting evidence is absent.
- **Header-Level Purchase Order Matching Scope**:
  - Demo purchase orders in `src/lib/referenceData.ts` represent header-level supplier commitments (`poNumber`, `vendorId`, `amount`, `billedToDate`, `status`, `owner`, `keywords`).
  - Matching verifies supplier identity, PO open/closed status, remaining PO balance (`amount - billedToDate`), maximum overbilling allowance (`min(2% of remaining PO balance, USD 500)`, with partial billing permitted), and internal invoice arithmetic. PO line-level quantity or unit-price matching is not performed.
- **Scanned & Mixed Text/Image PDFs**:
  - Inspects PDF operator lists (`paintImageXObject` / `paintInlineImageXObject` and image transform dimensions) and tracks text and image evidence per page.
  - When a PDF has fewer than `40` non-whitespace characters of readable text overall, Stage 02 stops before financial evaluation and routes the document to **Manual Data Keying** (`REVIEW` / `SCANNED_NO_TEXT` or `NO_TEXT_LAYER`).
  - When a multi-page PDF contains a machine-readable page alongside an image-only or unreadable continuation page, Stage 02 flags the specific unreadable page(s) and routes the invoice to **`REVIEW` (`UNREADABLE_PAGES`)** so partial single-page totals are never auto-approved.
  - No OCR engine is bundled. Unknown currency on a scan remains `UNKNOWN` until the operator explicitly selects a currency.
  - For the prepared `scanned` demo sample (`coastal_scan_0007.pdf`, `CC-2291`), a single canonical fixture (`SCANNED_SAMPLE_FIXTURE`) generates both the rendered scan pixels (`All-hands offsite lunch 95 × $28.00 = $2,660.00`, `Coffee & pastry service 1 × $190.00 = $190.00`, total `$2,850.00`, `PO-4505`) and the optional demo autofill values. Clicking the demo autofill button populates the fields while leaving all reviewer verification checkboxes unchecked and the audit note blank, recording `demo_autofill` provenance in the revision trail upon submission.

---

## 3. Deterministic Decision Rules & Control Gates

Every invoice runs through a 9-stage pipeline (`Ingest → Read Document → Extract Fields → Validate → Vendor Check → Duplicate Check → PO Match → Amount & Tolerance → Decision`). Stages that halt early mark unexecuted downstream stages as **`Skipped`** (`X check stages ran · Y skipped`):

| Outcome | When Applied | Side Effects & Next Step |
| :--- | :--- | :--- |
| **`APPROVED`** | Payable invoice from an approved supplier (exact or curated full-alias match), unique canonical invoice number, no unresolved field conflicts, explicit (or human-confirmed) open PO belonging to that supplier, all PDF pages readable, verified US-formatted USD currency, verified line-item/subtotal/tax math (within `±$0.01`), and cumulative PO billing within maximum overbilling allowance (`min(2% of remaining PO balance, USD 500)`, with partial billing permitted). | Increments matched PO's `billedToDate` and records `APPROVED` entry in the workspace's browser-local demo ledger. |
| **`REVIEW`** | Requires a specific human action: (a) non-payable document type (`NON_PAYABLE_DOCUMENT`), (b) conflicting candidate values for invoice #, PO #, total, or date (`CONFLICTING_*`), (c) inferred PO match (`score >= 0.60`, `margin >= 0.20`), (d) scanned/no-text PDF requiring **Manual Data Keying** or mixed PDF with unreadable page(s) (`UNREADABLE_PAGES`), (e) unverified candidate supplier identity (`UNVERIFIED_VENDOR_IDENTITY`) or ambiguous multi-supplier header (`AMBIGUOUS_VENDOR`), (f) malformed monetary formatting (`MALFORMED_MONEY_FORMAT`), missing line-item schedule (`UNVERIFIED_ARITHMETIC`), or line/subtotal/total math discrepancy, (g) date outside sanity window (`> 120d` old or `> 7d` future) or ambiguous numeric date, or (h) 45-day vendor + amount possible duplicate (`POSSIBLE_DUPLICATE`, resolvable via audited `CONFIRM_DISTINCT_INVOICE` attestation). | Recorded in demo ledger as `REVIEW` (when verified vendor + invoice # exist); PO balance is **not** incremented until confirmed or corrected and revalidated. |
| **`HOLD`** | Blocked by a procurement or financial control: cumulative PO overbilling beyond tolerance (`CUMULATIVE_OVERBILL`), missing/closed/wrong-vendor PO (`NO_PO`, `PO_NOT_FOUND`, `PO_CLOSED`, `PO_VENDOR_MISMATCH`), unapproved supplier (`UNKNOWN_VENDOR`), non-USD/unknown/contradictory/ambiguous-dollar currency (`CURRENCY_MISMATCH`), bounded PDF limits (`PDF_PAGE_LIMIT_EXCEEDED`, `PDF_TEXT_LIMIT_EXCEEDED`, `PDF_PARSE_TIMEOUT`, `RUN_CANCELLED`), or missing/invalid required fields (`MISSING_FIELDS`, `INVALID_AMOUNT`, `INVALID_DATE`). | Held in exception queue. Overbilled invoices require a revised invoice/credit memo from the supplier or a PO amendment outside the demo. |
| **`REJECTED`** | Terminal control failure that must not be approved: exact normalized `(vendorId, normalizedInvoiceNo)` duplicate (`DUPLICATE`), identical SHA-256 PDF binary (`DUPLICATE_FILE`), blocked supplier (`VENDOR_BLOCKED`), intake failure (`NOT_PDF`, `EMPTY_FILE`, `FILE_TOO_LARGE`, `CORRUPT_PDF`, `ENCRYPTED_PDF`), or manual reviewer rejection (`MANUAL_REJECTION`). | Locked against field-edit reopening; no PO balance impact. |

---

## 4. Prepared Scenarios & Core Edge Cases

The workbench includes 7 prepared scenarios (1 Happy Path + 4 prominent core edge cases + 2 additional scenarios in a secondary disclosure) that build real PDF bytes on demand:

1. **Happy Path — Clean Invoice, Exact Match (`acme_INV-2026-0142.pdf` → `APPROVED`)**:
   - Digital PDF from `Acme Office Supplies Inc.` referencing `PO-4501` (`$4,536.00`). All 9 stages pass on the first pass and record `$4,536.00` against `PO-4501` in the demo ledger.
2. **Edge Case 1 — Missing PO Number, Inferred Match (`brightline_BL-30177.pdf` → `REVIEW`)**:
   - `Brightline IT Services` omits the PO number (`$18,920.00`). The engine scores Brightline's open POs (`PO-4503` vs `PO-4507`) on amount fit (60%) and keyword overlap (40%), proposes `PO-4503` (`score 0.90`), and routes to `Dana Ortiz (IT)` for confirmation.
3. **Edge Case 2 — Split PO Cumulative Overbilling (`globalsteel_GS-7802.pdf` → `HOLD`)**:
   - `Global Steel Corp.` bills `$25,000.00` ("Shipment 2 of 2") against `PO-4504` (`$50,000.00` authorized, `$30,000.00` previously billed on `GS-7781`). Checked against the `$20,000.00` remaining capacity, the `$5,000.00` overage exceeds the `$400.00` tolerance cap (`min(2% of $20k, $500)`). Placed on `HOLD` with a structured key-value comparison table; includes a clearly disclosed demo-only simulation button for receiving a revised invoice.
4. **Edge Case 3 — Resubmitted Duplicate with Reformatted Number (`northwind_reminder_NW88213.pdf` → `REJECTED`)**:
   - A "Second Notice" copy of historical invoice `NW-88213` formatted as `"NW 88213"` with a new date. Normalization (`NW88213`) catches the duplicate immediately at Stage 06 (`DUPLICATE`).
5. **Edge Case 4 — Scanned Paper Invoice with No Text Layer (`coastal_scan_0007.pdf` → `REVIEW`)**:
   - Rasterized image-only PDF from `Coastal Catering Co.`. Detected at Stage 02 (`SCANNED_NO_TEXT`) and routed to **Manual Data Keying**.
6. **Additional — Within Dual-Cap Tolerance (`northwind_NW-88540.pdf` → `APPROVED`)**:
   - `$12,180.00` freight invoice against `$12,000.00` `PO-4502` (`+$180.00` fuel surcharge, `1.5%`, within the `$240.00` cap).
7. **Additional — Blocked Supplier (`pinnacle_PCG-1180.pdf` → `REJECTED`)**:
   - `Pinnacle Consulting Group` (`status: 'blocked'` in Vendor Master) stopped at Stage 05 (`VENDOR_BLOCKED`).

---

## 5. Source PDF Integrity, Browser Storage & Security Hardening

- **Historical Source-PDF Integrity (`src/lib/pdfStore.ts`)**:
  - Every run records the exact `SHA-256` hash of its source PDF bytes.
  - Original PDF bytes are retained in memory and persisted to `sessionStorage` / `localStorage` when size permits (`<= 4.5 MB` per file).
  - If a historical run's original PDF bytes are unavailable after cache eviction, the UI states **"Original PDF unavailable"** and allows reattaching a file only if its `SHA-256` matches `run.fileHash`. It never silently substitutes newly generated sample bytes with a different timestamp or hash.
- **Scoped Workspaces, Cross-Tab Reconciliation & Confirmed Resets**:
  - **Primary Workbench** and **Suite Sandbox** maintain separate run histories, demo ledgers, and PO balances. Resetting a workspace evicts associated PDF buffers; resetting all state clears all memory/storage caches and corrupt-state backups.
  - Cross-tab `storage` events (including `localStorage.removeItem` / `localStorage.clear`) and Web Locks (`navigator.locks`) + in-tab commit queues serialize pipeline commits so concurrent tabs cannot over-consume PO capacity.
- **Dependency & Deployment Security Headers**:
  - Uses `pdfjs-dist@6.5.438` and `vite@7.3.8`, with `isEvalSupported: false` on PDF loading tasks.
  - Configures HTTP response security headers (`Content-Security-Policy` with `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Strict-Transport-Security`) in `public/_headers`, `vercel.json`, and `vite.config.ts`.
  - Both `npm audit` and `npm audit --omit=dev` report **`0 vulnerabilities`**.

---

## 6. Known Limitations

- **Single-User Browser Prototype**: State lives in browser `localStorage` rather than a multi-user backend database or live ERP integration.
- **No Bundled OCR Engine**: Scanned PDFs without a text layer require manual keying.
- **Heuristic Rule-Match Indicators**: Field percentages reflect deterministic label/pattern provenance (explicit label match vs. fallback pattern vs. manual entry), not statistical ML confidence.
- **Header-Level USD PO Matching**: Demo POs are header-level commitments in `USD`; non-USD or unknown-currency invoices are held (`CURRENCY_MISMATCH`) and excluded from USD spend totals.

---

## 7. Five-Minute Demonstration Script

1. **0:00 – 0:45 | Problem & Honest Scope**:
   - Start on **Workbench**. Show the two primary actions (**Upload invoice PDF** and **Try a prepared sample**) and point out the clear scope disclosures (demo master data, manual entry for scans, browser-local demo ledger).
2. **0:45 – 1:30 | Happy Path & Duplicate Guard**:
   - Run **01 Happy Path** (`acme_INV-2026-0142.pdf`). Show the 9 stages completing, the structured PO comparison table (`$4,536.00` invoice against `$4,536.00` `PO-4501`), and the `APPROVED` status recorded in the demo ledger.
   - Run **04 Duplicate** (`northwind_reminder_NW88213.pdf`) to show immediate `REJECTED` duplicate detection (`4 check stages ran · 3 skipped`).
3. **1:30 – 3:30 | Three Exception Resolutions**:
   - **02 Implied PO (`brightline_BL-30177.pdf` → `REVIEW`)**: Show the inferred `PO-4503` candidate, enter a brief reviewer audit note, and click **Confirm PO-4503 & Approve** → updates `PO-4503` and records Revision #1 in the audit history.
   - **03 Split Overbill (`globalsteel_GS-7802.pdf` → `HOLD`)**: Show the key-value comparison table (`$25,000` invoice vs. `$20,000` remaining on `PO-4504`, `+$5,000` over, `+$400.00` maximum overbilling allowance) and explain why direct approval is locked. Open **Edit & Revalidate Fields**, click **Simulate receiving a revised invoice — demo only ($20,000.00)**, enter a reviewer note, and click **Apply & Revalidate Controls** → `APPROVED (Rev #2)`.
   - **05 Scanned PDF (`coastal_scan_0007.pdf` → `REVIEW`)**: Show that Stage 02 stops safely (`0 non-whitespace characters; minimum 40 required`) and opens **Manual Data Keying**. Click **Fill prepared demo values** (noting the disclosure that values are prewritten for the sample), enter a reviewer note, and click **Apply & Revalidate Controls** → `APPROVED (Rev #2)`.
4. **3:30 – 4:30 | Invoice History, PO & Vendor Data & Case Study**:
   - Open **Invoice History** to show the KPI numerator/denominator breakdown (`Touchless Auto-Approved`, `Demo Ledger Approved (USD)`, `Blocked / Held Total (USD)`), full table columns, and CSV export.
   - Open **PO & Vendor Data** to show updated `Billed to Date` balances and confirmed workspace reset controls.

---

## 8. Submission & Deployment Checklist

- [x] Build command: `npm run build` (`dist/` static output)
- [x] Node.js version: `>=22.13.0` (`.nvmrc` and `package.json`)
- [x] `npm audit` and `npm audit --omit=dev` pass with `0 vulnerabilities`
- [x] No recruitment/reference PDFs inside `public/` or `dist/`
- [ ] Verify live deployed URL loads cleanly in an incognito window
- [ ] Record `<= 5 minute` walkthrough video and submit live URL + video link

---

## License

Released under the MIT License — see `LICENSE`.
