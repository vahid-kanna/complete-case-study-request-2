import { jsPDF } from 'jspdf';

export interface Sample {
  id: string;
  title: string;
  vendor: string;
  kind: 'happy' | 'edge' | 'bonus';
  tag: string;
  expected: 'APPROVED' | 'REVIEW' | 'HOLD' | 'REJECTED';
  description: string;
  build: (baseNow?: number) => Blob;
  fileName: string;
}

const daysAgo = (n: number, baseNow: number = Date.now()) => {
  const d = new Date(baseNow - n * 86400000);
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};
const isoDaysAgo = (n: number, baseNow: number = Date.now()) => {
  const d = new Date(baseNow - n * 86400000);
  return d.toISOString().slice(0, 10);
};
const usd = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface ScannedSampleFixture {
  vendorId: string;
  vendorName: string;
  vendorAddress: string;
  invoiceNumber: string;
  poNumber: string;
  poDisplay: string;
  currency: 'USD';
  taxInclusive: boolean;
  daysAgoOffset: number;
  getDisplayDate: (baseNow?: number) => string;
  getIsoDate: (baseNow?: number) => string;
  lineItems: {
    description: string;
    qty: number;
    unitPrice: number;
    amount: number;
  }[];
  subtotal: number;
  tax: number;
  total: number;
}

export const SCANNED_SAMPLE_FIXTURE: ScannedSampleFixture = {
  vendorId: 'V-1005',
  vendorName: 'Coastal Catering Co.',
  vendorAddress: '88 Pier Road, Alameda CA 94501',
  invoiceNumber: 'CC-2291',
  poNumber: 'PO-4505',
  poDisplay: 'PO-4505',
  currency: 'USD',
  taxInclusive: false,
  daysAgoOffset: 6,
  getDisplayDate: (baseNow: number = Date.now()) => daysAgo(6, baseNow),
  getIsoDate: (baseNow: number = Date.now()) => isoDaysAgo(6, baseNow),
  lineItems: [
    {
      description: 'All-hands offsite lunch',
      qty: 95,
      unitPrice: 28.0,
      amount: 2660.0,
    },
    {
      description: 'Coffee & pastry service',
      qty: 1,
      unitPrice: 190.0,
      amount: 190.0,
    },
  ],
  subtotal: 2850.0,
  tax: 0.0,
  total: 2850.0,
};

interface Layout {
  vendor: string;
  address: string[];
  accent: [number, number, number];
  title?: string;
  meta: [string, string][];
  billTo?: string[];
  note?: string;
  items: { d: string; q: number; u: number }[];
  taxLabel?: string;
  taxRate?: number;
  totalLabel?: string;
  footer?: string;
}

function renderInvoice(L: Layout): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const [r, g, b] = L.accent;
  doc.setFillColor(r, g, b);
  doc.rect(0, 0, 612, 8, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(20, 20, 20);
  doc.text(L.vendor, 50, 60);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 90, 90);
  L.address.forEach((a, i) => doc.text(a, 50, 78 + i * 13));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(r, g, b);
  doc.text(L.title ?? 'INVOICE', 562, 60, { align: 'right' });

  // meta block — each on its own baseline, below address
  let y = 150;
  doc.setFontSize(10);
  doc.setTextColor(30, 30, 30);
  L.meta.forEach(([k, v]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(`${k}: ${v}`, 50, y);
    y += 15;
  });

  if (L.billTo) {
    y += 8;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(90, 90, 90);
    doc.text(['Bill To:', ...L.billTo].join('   '), 50, y);
    y += 15;
  }
  if (L.note) {
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(60, 60, 60);
    doc.text(L.note, 50, y + 4);
    y += 18;
  }

  // table
  y += 14;
  doc.setFillColor(245, 245, 247);
  doc.rect(45, y - 13, 522, 20, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(60, 60, 60);
  doc.text('Description', 50, y);
  doc.text('Qty', 340, y, { align: 'right' });
  doc.text('Unit Price', 450, y, { align: 'right' });
  doc.text('Amount', 562, y, { align: 'right' });
  y += 22;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(25, 25, 25);
  let subtotal = 0;
  L.items.forEach((it) => {
    const amt = +(it.q * it.u).toFixed(2);
    subtotal += amt;
    doc.text(it.d, 50, y);
    doc.text(String(it.q), 340, y, { align: 'right' });
    doc.text(usd(it.u), 450, y, { align: 'right' });
    doc.text(usd(amt), 562, y, { align: 'right' });
    y += 18;
  });
  doc.setDrawColor(220, 220, 220);
  doc.line(330, y - 6, 567, y - 6);
  y += 10;

  const tax = L.taxRate ? +(subtotal * L.taxRate).toFixed(2) : 0;
  doc.setFontSize(10);
  doc.text(`Subtotal: ${usd(subtotal)}`, 562, y, { align: 'right' });
  y += 16;
  if (L.taxRate) {
    doc.text(`${L.taxLabel ?? 'Sales Tax'} (${Math.round(L.taxRate * 100)}%): ${usd(tax)}`, 562, y, { align: 'right' });
    y += 16;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`${L.totalLabel ?? 'Total Due'}: ${usd(subtotal + tax)}`, 562, y + 4, { align: 'right' });

  if (L.footer) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(L.footer, 50, 740);
  }
  return doc;
}

const BILL_TO = ['Helios Manufacturing Inc.', 'Accounts Payable', '400 Harbor Blvd, Oakland CA'];

// ── Scanned invoice: rasterised to a JPEG and embedded, no text layer ───────
function renderScanned(baseNow: number = Date.now()): Blob {
  if (typeof document === 'undefined') {
    // Fallback minimal valid image-free no-text PDF when invoked in headless Node without DOM
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    return doc.output('blob');
  }
  const f = SCANNED_SAMPLE_FIXTURE;
  const c = document.createElement('canvas');
  c.width = 1275;
  c.height = 1650;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.save();
  ctx.translate(40, 20);
  ctx.rotate(-0.012);
  ctx.fillStyle = '#222';
  ctx.font = 'bold 46px Georgia, serif';
  ctx.fillText(f.vendorName, 90, 150);
  ctx.font = '26px Georgia, serif';
  ctx.fillText(f.vendorAddress, 90, 195);
  ctx.font = 'bold 40px Georgia, serif';
  ctx.fillText('INVOICE', 900, 150);
  ctx.font = '28px Courier New, monospace';
  const itemRows = f.lineItems.map((li) => {
    const descCol = li.description.padEnd(26, ' ');
    const qtyCol = String(li.qty).padStart(4, ' ');
    const unitCol = usd(li.unitPrice).padStart(9, ' ');
    const amtCol = usd(li.amount).padStart(11, ' ');
    return `${descCol}${qtyCol}${unitCol}${amtCol}`;
  });
  const rows = [
    `Invoice No: ${f.invoiceNumber}`,
    `Date: ${f.getDisplayDate(baseNow)}`,
    `PO: ${f.poDisplay}`,
    '',
    ...itemRows,
    '',
    `                          Subtotal: ${usd(f.subtotal)}`,
    `                          Tax: ${usd(f.tax)}`,
    `                          Total Due: ${usd(f.total)}`,
  ];
  rows.forEach((r, i) => ctx.fillText(r, 90, 320 + i * 52));
  ctx.restore();
  // Deterministic scanner noise + speckle
  const img = ctx.getImageData(0, 0, c.width, c.height);
  let seed = 1337;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = ((seed / 0xffffffff) - 0.5) * 28;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  ctx.fillRect(0, 0, 18, c.height);

  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  doc.addImage(c.toDataURL('image/jpeg', 0.7), 'JPEG', 0, 0, 612, 792);
  return doc.output('blob');
}

export const SAMPLES: Sample[] = [
  {
    id: 'happy',
    title: 'Clean invoice, PO matches exactly',
    vendor: 'Acme Office Supplies',
    kind: 'happy',
    tag: 'Happy path',
    expected: 'APPROVED',
    fileName: 'acme_INV-2026-0142.pdf',
    description: 'Machine-readable PDF, explicit PO reference, line items, tax shown separately. Totals match PO-4501 to the cent. Run it a second time to see duplicate detection catch it.',
    build: (baseNow?: number) =>
      renderInvoice({
        vendor: 'Acme Office Supplies Inc.',
        address: ['1200 Market Street, Suite 400', 'San Francisco, CA 94105', 'Tax ID: 94-3348812'],
        accent: [37, 99, 235],
        meta: [
          ['Invoice No', 'INV-2026-0142'],
          ['Invoice Date', daysAgo(4, baseNow)],
          ['PO Number', 'PO-4501'],
          ['Terms', 'Net 30'],
        ],
        billTo: BILL_TO,
        items: [
          { d: 'Copy paper A4 (case of 10 reams)', q: 40, u: 45 },
          { d: 'Toner cartridge HP 58A', q: 12, u: 100 },
          { d: 'Ergonomic task chair', q: 4, u: 300 },
        ],
        taxRate: 0.08,
        footer: 'Thank you for your business. Remit to Acme Office Supplies Inc., First Republic acct ****4421.',
      }).output('blob'),
  },
  {
    id: 'implied-po',
    title: 'No PO number — PO must be inferred',
    vendor: 'Brightline IT Services',
    kind: 'edge',
    tag: 'Edge case 1',
    expected: 'REVIEW',
    fileName: 'brightline_BL-30177.pdf',
    description: 'Vendor references "the laptop refresh project" but gives no PO. The vendor has two open POs. The engine scores candidates on amount fit and keyword overlap, proposes PO-4503, and sends it to the PO owner to confirm instead of auto-paying on a guess.',
    build: (baseNow?: number) =>
      renderInvoice({
        vendor: 'Brightline IT Services',
        address: ['55 Innovation Way', 'Austin, TX 78701'],
        accent: [16, 185, 129],
        meta: [
          ['Invoice Number', 'BL-30177'],
          ['Date', daysAgo(9, baseNow)],
          ['Customer Ref', 'Dana Ortiz'],
        ],
        billTo: BILL_TO,
        note: 'Re: Laptop refresh project, as agreed with your IT team in January.',
        items: [
          { d: 'Developer laptop 14in 32GB', q: 10, u: 1650 },
          { d: 'Imaging & device deployment', q: 10, u: 70 },
        ],
        taxRate: 0.1,
        totalLabel: 'Amount Due',
      }).output('blob'),
  },
  {
    id: 'split-overbill',
    title: 'Split PO — second invoice overbills the PO',
    vendor: 'Global Steel Corp.',
    kind: 'edge',
    tag: 'Edge case 2',
    expected: 'HOLD',
    fileName: 'globalsteel_GS-7802.pdf',
    description: 'PO-4504 is $50,000 and invoice GS-7781 for $30,000 has already been paid. This "shipment 2 of 2" invoice is $25,000. On its own it looks fine, but billed-to-date would reach $55,000, which is over the PO. The engine checks the cumulative total, not just the single invoice.',
    build: (baseNow?: number) =>
      renderInvoice({
        vendor: 'Global Steel Corp.',
        address: ['9 Foundry Lane', 'Gary, IN 46402'],
        accent: [71, 85, 105],
        title: 'TAX INVOICE',
        meta: [
          ['Invoice #', 'GS-7802'],
          ['Invoice Date', daysAgo(3, baseNow)],
          ['Purchase Order', '4504'],
          ['Shipment', '2 of 2'],
        ],
        billTo: BILL_TO,
        items: [{ d: 'W12x26 structural steel beam', q: 50, u: 500 }],
        totalLabel: 'Balance Due',
      }).output('blob'),
  },
  {
    id: 'duplicate',
    title: 'Resubmitted invoice, different formatting',
    vendor: 'Northwind Logistics',
    kind: 'edge',
    tag: 'Edge case 3',
    expected: 'REJECTED',
    fileName: 'northwind_reminder_NW88213.pdf',
    description: 'A "second notice" copy of NW-88213, which is already recorded in the historical ledger (processed February 28, 2026 against PO-4506). It has a new date and the number is written "NW 88213". A plain string match misses it. The engine normalises invoice numbers and also checks vendor + amount fingerprints.',
    build: (baseNow?: number) =>
      renderInvoice({
        vendor: 'Northwind Logistics LLC',
        address: ['3100 Port Industrial Rd', 'Long Beach, CA 90802'],
        accent: [234, 88, 12],
        title: 'SECOND NOTICE',
        meta: [
          ['Invoice #', 'NW 88213'],
          ['Invoice Date', daysAgo(2, baseNow)],
          ['PO #', '4506'],
        ],
        billTo: BILL_TO,
        note: 'Our records show this invoice as unpaid. Please remit at your earliest convenience.',
        items: [
          { d: 'FTL freight Long Beach to Oakland', q: 4, u: 2200 },
          { d: 'Fuel surcharge', q: 1, u: 1000 },
        ],
      }).output('blob'),
  },
  {
    id: 'scanned',
    title: 'Scanned paper invoice, no text layer',
    vendor: 'Coastal Catering Co.',
    kind: 'edge',
    tag: 'Edge case 4',
    expected: 'REVIEW',
    fileName: 'coastal_scan_0007.pdf',
    description: 'A phone scan saved as PDF. There is no machine-readable text. The engine does not guess at amounts. It detects the image-only page, stops before any financial check, and sends the invoice to the manual data keying queue (no OCR engine bundled) with a clear reason.',
    build: (baseNow?: number) => renderScanned(baseNow),
  },
  {
    id: 'tolerance',
    title: 'Freight invoice 1.5% over PO',
    vendor: 'Northwind Logistics',
    kind: 'bonus',
    tag: 'Tolerance',
    expected: 'APPROVED',
    fileName: 'northwind_NW-88540.pdf',
    description: 'Invoice is $180 over PO-4502 because of a fuel surcharge. That is inside the maximum overbilling allowance (min(2% of remaining PO balance, USD 500)), so it is approved and the variance is noted in the audit trail.',
    build: (baseNow?: number) =>
      renderInvoice({
        vendor: 'Northwind Logistics LLC',
        address: ['3100 Port Industrial Rd', 'Long Beach, CA 90802'],
        accent: [234, 88, 12],
        meta: [
          ['Invoice #', 'NW-88540'],
          ['Invoice Date', daysAgo(5, baseNow)],
          ['PO #', '4502'],
        ],
        billTo: BILL_TO,
        items: [
          { d: 'FTL freight March consolidation', q: 5, u: 2280 },
          { d: 'Fuel surcharge', q: 1, u: 780 },
        ],
      }).output('blob'),
  },
  {
    id: 'blocked',
    title: 'Vendor is blocked in vendor master',
    vendor: 'Pinnacle Consulting Group',
    kind: 'bonus',
    tag: 'Vendor control',
    expected: 'REJECTED',
    fileName: 'pinnacle_PCG-1180.pdf',
    description: 'The invoice is well formed, but procurement has blocked this vendor. It is rejected before PO matching, and the vendor-management team is named as the owner.',
    build: (baseNow?: number) =>
      renderInvoice({
        vendor: 'Pinnacle Consulting Group',
        address: ['1 Liberty Plaza, 30th Fl', 'New York, NY 10006'],
        accent: [124, 58, 237],
        meta: [
          ['Invoice No', 'PCG-1180'],
          ['Invoice Date', daysAgo(7, baseNow)],
          ['PO Number', 'PO-4599'],
        ],
        billTo: BILL_TO,
        items: [{ d: 'Strategy advisory, 40 hours', q: 40, u: 275 }],
      }).output('blob'),
  },
];
