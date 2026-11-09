# Zamp AP Workbench — Autonomous Invoice Processing & PO Reconciliation (PS-1)

An Accounts Payable verification, exception-resolution, and 2-way purchase order reconciliation application built for **Problem Statement 1: Invoice Processing — From PDF to Decision**.

The application ingests real vendor invoice PDFs (via drag-and-drop upload or dynamically generated vendor test scenarios), extracts structured header and line-item data from the PDF glyph layer, validates internal arithmetic and procurement compliance against an approved Vendor Master and Purchase Order Register, and produces an explainable, audit-ready determination (`APPROVED`, `REVIEW`, `HOLD`, or `REJECTED`) with interactive field correction and revalidation controls.

---

## 1. Setup, Verification & Preview Commands

- **Node Version**: Node `22` (`>=20.0.0`, declared in `.nvmrc` and `package.json`)
- **Package Manager**: `npm` (`npm@10.9.8` with committed `package-lock.json`)

No external API keys or environment variables are required; all PDF parsing, SHA-256 hashing, and rules evaluation execute deterministically in the local runtime.

```bash
# 1. Clean install from committed lockfile
npm ci

# 2. TypeScript type checking
npm run typecheck

# 3. Automated unit, regression & user-journey test suite (21 suites via node:test + tsx)
npm test

# 4. Build production static bundle (outputs to dist/)
npm run build

# 5. Start local development server on http://localhost:3000
npm run dev

# 6. Run production-preview server against built dist/ bundle
npx vite preview --port 4173
```

---

## 2. Supported Inputs & Extraction Architecture

- **Real Binary PDF Ingestion**:
  - Validates `%PDF-` file header signature and enforces intake size bounds (`> 0 B` and `<= 15 MB`).
  - Computes a cryptographic `SHA-256` fingerprint of the binary PDF via Web Crypto.
- **Multi-Layout Vector PDF Extraction (`pdfjs-dist`)**:
  - Extracts glyph coordinates per page, reconstructs horizontal text lines, and parses:
    - **Supplier Identity**: Isolates issuer lines (`Supplier:`, `Vendor:`, `From:`, and top header lines) from recipient blocks (`Bill To:`, `Ship To:`, `Remit To:`), including stripping inline recipient segments on the same line before matching against the Vendor Master.
    - **Invoice Metadata**: Extracts and normalizes invoice numbers, validates actual calendar dates (preferring `Invoice Date` / `Issue Date` over `Due Date` and flagging ambiguous numeric dates), and extracts explicit `PO-XXXX` references.
    - **Line Items & Financial Totals**: Supports 4-column (`Description | Qty | Unit Price | Amount`), numbered (`1. ... @ $...`), unit-suffixed (`60 hrs`, `10 ea`), and 2-column flat-fee service schedules, plus explicit or tax-inclusive subtotals/totals and currency detection (`USD`, `CAD`, `EUR`, `GBP`, `AUD`, `JPY`, `CHF`, `INR`, or `MIXED` on conflicting evidence).
- **Scanned / Image-Only PDFs**:
  - Inspects PDF operator lists (`paintImageXObject` / `paintInlineImageXObject`). When a PDF has `< 40` characters of machine-readable text, Stage 02 halts before financial checks and routes the document to **Manual Data Keying** (`REVIEW` / `SCANNED_NO_TEXT`) rather than guessing amounts.

---

## 3. Deterministic Decision Rules & Control Gates

Every invoice executes a 9-stage deterministic pipeline (`Ingest → Read Document → Extract Fields → Validate → Vendor Check → Duplicate Check → PO Match → Amount & Tolerance → Decision`) and rolls up findings by severity rank (`APPROVED < REVIEW < HOLD < REJECTED`):

| Outcome | When Applied | Side Effects & Next Step |
| :--- | :--- | :--- |
| **`APPROVED`** | Approved supplier, unique invoice, explicit (or human-confirmed) open PO belonging to that supplier, valid USD currency, verified line/subtotal/tax math, and cumulative PO billing within tolerance (`min(2% of remaining PO balance, $500.00)`). | Increments matched PO's `billedToDate` and records `APPROVED` entry in the workspace Invoice Ledger. |
| **`REVIEW`** | Likely valid invoice requiring a specific human action: (a) inferred PO match (`score >= 0.60`, `margin >= 0.20`), (b) scanned PDF requiring **Manual Data Keying**, (c) line/subtotal/total math discrepancy, (d) date outside sanity window (`> 120d` old or `> 7d` future) or ambiguous numeric date, or (e) 45-day vendor + amount fuzzy duplicate fingerprint. | Recorded in ledger as `REVIEW` (when vendor + invoice # exist); PO balance is **not** incremented until confirmed or corrected and revalidated. |
| **`HOLD`** | Blocked by a procurement or financial control: cumulative PO overbilling beyond tolerance (`CUMULATIVE_OVERBILL`), missing/closed/wrong-vendor PO (`NO_PO`, `PO_NOT_FOUND`, `PO_CLOSED`, `PO_VENDOR_MISMATCH`), unapproved supplier (`UNKNOWN_VENDOR`), non-USD or contradictory currency (`CURRENCY_MISMATCH`), or missing/invalid required fields (`MISSING_FIELDS`, `INVALID_AMOUNT`, `INVALID_DATE`). | Held in exception queue for buyer/procurement resolution (e.g., PO change order or revised/corrected invoice). |
| **`REJECTED`** | Terminal control failure that must never be paid: exact normalized `(vendorId, normalizedInvoiceNo)` duplicate (`DUPLICATE`), identical SHA-256 PDF binary (`DUPLICATE_FILE`), blocked supplier (`VENDOR_BLOCKED`), intake failure (`NOT_PDF`, `EMPTY_FILE`, `FILE_TOO_LARGE`, `CORRUPT_PDF`), or manual reviewer rejection (`MANUAL_REJECTION`). | Locked against field-edit reopening; no PO balance impact. |

---

## 4. Prepared Scenarios & Core Edge Cases

The workbench includes 7 prepared scenarios (4 core case-study scenarios + 3 operational edge cases) that generate real PDF bytes on demand:

1. **Happy Path — Clean Invoice, Exact 2-Way Match (`acme_INV-2026-0142.pdf` → `APPROVED`)**:
   - Digital PDF from `Acme Office Supplies Inc.` referencing `PO-4501` (`$4,536.00`). All 9 stages pass touchlessly on the first pass and commit `$4,536.00` to `PO-4501`.
2. **Edge Case 1 — Missing PO Number, Inferred Match (`brightline_BL-30177.pdf` → `REVIEW`)**:
   - `Brightline IT Services` omits the PO number but references the laptop refresh project (`$18,920.00`). The engine scores Brightline's two open POs (`PO-4503` vs `PO-4507`) on amount fit (60%) and keyword overlap (40%), proposes `PO-4503` (`score 0.90`), and routes to `Dana Ortiz (IT)` for one-click confirmation (`store.reviewRun`).
3. **Edge Case 2 — Split PO Cumulative Overbilling (`globalsteel_GS-7802.pdf` → `HOLD`)**:
   - `Global Steel Corp.` bills `$25,000.00` ("Shipment 2 of 2") against `PO-4504` (`$50,000.00` authorized, `$30,000.00` previously billed on `GS-7781`). Checked against the `$20,000.00` remaining capacity, the `$5,000.00` overage exceeds the `$400.00` tolerance cap (`min(2% of $20k, $500)`). Placed on `HOLD` with exact overage arithmetic; can be resolved once revised/credited to `$20,000.00`.
4. **Edge Case 3 — Resubmitted Duplicate with Reformatted Number (`northwind_reminder_NW88213.pdf` → `REJECTED`)**:
   - A "Second Notice" copy of historical invoice `NW-88213` formatted as `"NW 88213"` with a new date. Normalization (`NW88213`) catches the duplicate immediately at Stage 06 (`DUPLICATE`).
5. **Edge Case 4 — Scanned Paper Invoice with No Text Layer (`coastal_scan_0007.pdf` → `REVIEW`)**:
   - Rasterized image-only PDF from `Coastal Catering Co.`. Detected at Stage 02 (`SCANNED_NO_TEXT`) and routed to **Manual Data Keying**. Keying `Coastal Catering Co. (V-1005)`, `CC-2291`, `PO-4505`, and `$2,850.00` re-runs Stages 04–09 and approves Revision #2 while preserving the original `REVIEW` determination.
6. **Bonus — Within Dual-Cap Tolerance (`northwind_NW-88540.pdf` → `APPROVED`)**:
   - `$12,180.00` freight invoice against `$12,000.00` `PO-4502` (`+$180.00` fuel surcharge, `1.5%`, within the `$240.00` cap).
7. **Bonus — Blocked Supplier (`pinnacle_PCG-1180.pdf` → `REJECTED`)**:
   - `Pinnacle Consulting Group` (`status: 'blocked'` in Vendor Master) halted at Stage 05 (`VENDOR_BLOCKED`).

---

## 5. Browser Storage, Multi-Tab Safety & Source PDF Retention

- **Isolated Workspaces (`Primary Workbench` vs `Suite Sandbox`)**:
  - Running the 7-scenario verification suite executes in `Suite Sandbox` so uploaded invoices and PO balances in `Primary Workbench` are never overwritten. Reset controls in the top Workspace strip and **PO & Vendor Data** explicitly state whether they reset only the active workspace or both workspaces.
- **Multi-Tab Concurrency Protection**:
  - State is persisted in browser `localStorage` (`zamp-ap-agent-v1`, schema `v2`). Every pipeline commit, review action, and field correction calls `reconcileFromStorage()` inside an atomic lock before evaluating PO capacity or ledger duplicates, preventing stale browser tabs from double-billing a PO.
- **Source PDF Persistence & SHA-256 Reattachment**:
  - PDFs are cached in memory and bounded `sessionStorage` (`zamp-ap-pdf-session-v1`) and rendered via `pdf.js` onto high-DPI `<canvas>` elements across both **Workbench** and **Invoice History**. If an uploaded PDF exceeds session storage after a full browser reload, the UI displays its expected `SHA-256` hash and offers verified file reattachment.

---

## 6. Known Limitations

- **No Bundled OCR Engine**: Image-only/scanned PDFs are routed to **Manual Data Keying** (with a 1-click scan-assist prefill for demonstration speed) rather than invoking an external cloud OCR model.
- **Heuristic Extraction Scores**: Field confidence values represent deterministic extraction provenance scores (explicit label match vs. fallback pattern) rather than calibrated ML probabilities.
- **2-Way Matching Scope**: Evaluates 2-way match (`Invoice ↔ Purchase Order`) in `USD`. Non-USD invoices (`CAD`, `EUR`, `GBP`, etc.) are held (`CURRENCY_MISMATCH`) and excluded from USD spend totals.
- **Client-Side Persistence**: All state lives in browser `localStorage` rather than a multi-user backend database or live ERP integration.

---

## 7. Five-Minute Demonstration Script (Buyer & Reviewer Walkthrough)

- **0:00 – 0:45 | Problem & Scope**:
  - Show **Workbench**. Explain the core AP problem: invoices arrive as PDFs of varying quality, and AP teams must verify supplier compliance, line-item math, duplicate history, and cumulative PO capacity before paying. Explain why financial controls are **deterministic** (never guessing amounts or auto-paying inferred matches).
- **0:45 – 1:30 | Real Happy Path & Duplicate Guard**:
  - Click Scenario 01 (`acme_INV-2026-0142.pdf`) in **Live Demo (340ms)** or **Instant (0ms)** mode. Show the 9-stage pipeline completing, click any stage chip in the progress strip to inspect its structured stage log inline, and review the side-by-side **Split View** (Extracted Fields + Decision-Time PO Snapshot alongside the rendered PDF) with `APPROVED` status. Use the top **Scenario Switcher Strip** to click Scenario 04 (`NW 88213`) to show immediate `REJECTED` duplicate prevention across formatting variations.
- **1:30 – 3:30 | Three Core Exceptions & 1-Click Resolution**:
  1. **Missing PO Inference (Scenario 02 — `brightline_BL-30177.pdf`)**: Click `02 Implied PO` in the Scenario Switcher Strip → lands in `Needs Review (PO_INFERRED)` proposing `PO-4503`. Click the 1-click audit note preset (`+ "Confirmed PO-4503 scope and remaining budget with Dana Ortiz (IT)"`) and click **Confirm PO-4503 & Approve** → transitions to `APPROVED` while preserving `Initial Automated Decision: Needs Review` in the Activity Audit Trail.
  2. **Split-PO Cumulative Overbilling (Scenario 03 — `globalsteel_GS-7802.pdf`)**: Click `03 Split Overbill` → lands in `On Hold (CUMULATIVE_OVERBILL)` because `$30k prior + $25k invoice = $55k` exceeds the `$50k` `PO-4504` cap (shown in the visual PO Utilization bar). Point out that direct approval is locked (`Approval Blocked`). Open **Key & Correct Fields**, click **Cap at Remaining PO Balance ($20,000.00)**, and click **Apply & Revalidate Controls** → transitions to `APPROVED (Rev #2)`.
  3. **Scanned Paper Invoice (Scenario 05 — `coastal_scan_0007.pdf`)**: Click `05 Scanned PDF` → halts at Stage 02 (`SCANNED_NO_TEXT`) and opens **Manual Data Keying** next to the live scan preview. Click **Auto-Fill from Scan (CC-2291 · $2,850.00)** and **Apply & Revalidate Controls** → revalidates Stages 04–09 to `APPROVED (Rev #2)`.
- **3:30 – 4:20 | Invoice History, Accurate KPIs & PO & Vendor Data**:
  - Switch to **Invoice History**. Highlight that **Touchless Approval** counts only first-pass automatic approvals separately from human-resolved approvals, and **Export CSV** / **Export JSON** produce sanitized audit records. Open **PO & Vendor Data** to show live `Billed to Date` utilization bars and workspace-scoped reset controls.
- **4:20 – 5:00 | Tradeoffs & Production Roadmap**:
  - Open **Case Study**. Summarize the two-layer architecture (Document Perception in Stages 01–03 vs. Deterministic Integer-Cent Financial Controls in Stages 04–09) and production extensions (VLM OCR bounding-box pre-keying, 3-way GRN matching, and ERP voucher sync).

---

## 8. Static Host Deployment Checklist (Vercel / Netlify / Cloudflare Pages)

- [x] Build command: `npm run build`
- [x] Output directory: `dist`
- [x] Node.js version environment variable: `NODE_VERSION=22`
- [x] No recruitment/reference PDFs inside `public/` or `dist/`
- [ ] Deploy `dist/` to static host and verify live URL loads cleanly
- [ ] Record `<= 5 minute` walkthrough video and submit live URL + video link

---

## License

Released under the MIT License — see `LICENSE`.
