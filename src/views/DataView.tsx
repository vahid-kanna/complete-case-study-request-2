import { useState } from 'react';
import { VENDORS, RULES, fmtMoney } from '../lib/referenceData';
import { useStore } from '../lib/store';
import { DecisionBadge, SectionLabel, cn } from '../components/ui';
import { CheckCircle2, Ban, ShieldCheck } from 'lucide-react';

type ReferenceDatasetTab = 'pos' | 'vendors' | 'ledger';

export function DataView() {
  const activeWorkspace = useStore((s) => s.activeWorkspace);
  const pos = useStore((s) => s.pos);
  const ledger = useStore((s) => s.ledger);
  const [datasetTab, setDatasetTab] = useState<ReferenceDatasetTab>('pos');

  const workspaceLabel = activeWorkspace === 'primary' ? 'Primary Workbench' : 'Suite Sandbox';

  const openPoCount = pos.filter((p) => p.status === 'open').length;
  const approvedVendors = VENDORS.filter((v) => v.status === 'approved').length;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#DDE1DB] pb-4">
        <div>
          <SectionLabel>Reference Master Data · {workspaceLabel}</SectionLabel>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#202725]">
            Purchase Orders, Suppliers &amp; Ledger
          </h1>
          <p className="mt-1 text-sm text-[#59625D] max-w-3xl">
            Live state of the purchase order balances, supplier master directory, and recorded invoice ledger used by the 9-stage deterministic verification engine in <strong>{workspaceLabel}</strong>.
          </p>
        </div>

        {/* Sub-Navigation Dataset Selector */}
        <div
          role="tablist"
          aria-label="Reference dataset selector"
          className="inline-flex rounded-[6px] border border-[#DDE1DB] bg-[#EEEFEA] p-1 gap-1 self-start md:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={datasetTab === 'pos'}
            onClick={() => setDatasetTab('pos')}
            className={cn(
              'rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
              datasetTab === 'pos'
                ? 'bg-[#FFFFFF] text-[#202725] border border-[#C5CBC3]'
                : 'text-[#59625D] hover:text-[#202725]',
            )}
          >
            Purchase Orders ({pos.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={datasetTab === 'vendors'}
            onClick={() => setDatasetTab('vendors')}
            className={cn(
              'rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
              datasetTab === 'vendors'
                ? 'bg-[#FFFFFF] text-[#202725] border border-[#C5CBC3]'
                : 'text-[#59625D] hover:text-[#202725]',
            )}
          >
            Suppliers ({VENDORS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={datasetTab === 'ledger'}
            onClick={() => setDatasetTab('ledger')}
            className={cn(
              'rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
              datasetTab === 'ledger'
                ? 'bg-[#FFFFFF] text-[#202725] border border-[#C5CBC3]'
                : 'text-[#59625D] hover:text-[#202725]',
            )}
          >
            Invoice Ledger ({ledger.length})
          </button>
        </div>
      </div>

      {/* Deterministic Thresholds Reference Bar */}
      <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#DDE1DB]">
        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">Overbilling Tolerance Rule</div>
          <div className="mt-1 font-mono text-sm font-bold text-[#202725]">
            min(+{Math.round(RULES.priceTolerancePct * 100)}% of remaining, {fmtMoney(RULES.priceToleranceAbs)})
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            Applied only when invoice exceeds remaining PO balance
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">PO Inference Confidence Floor</div>
          <div className="mt-1 font-mono text-sm font-bold text-[#202725]">
            Score ≥ {Math.round(RULES.poInferenceMinScore * 100)}% (margin ≥ {Math.round(RULES.poInferenceMinMargin * 100)}%)
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            Inferred POs always require human confirmation
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">Invoice Recency Window</div>
          <div className="mt-1 font-mono text-sm font-bold text-[#202725]">
            ≤ {RULES.maxInvoiceAgeDays} days · +{RULES.maxFutureDays}d future max
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            Evaluated against reference date 2026-11-06
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-xs font-medium text-[#59625D]">Machine-Readable Text Floor</div>
          <div className="mt-1 font-mono text-sm font-bold text-[#202725]">
            ≥ {RULES.minTextChars} non-whitespace chars
          </div>
          <div className="mt-0.5 text-xs text-[#5F6863]">
            Below threshold routes to Manual Data Keying
          </div>
        </div>
      </div>

      {/* TAB 1: PURCHASE ORDERS */}
      {datasetTab === 'pos' && (
        <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6] flex flex-wrap items-center justify-between gap-2">
            <div>
              <SectionLabel>Purchase Orders ({pos.length} Total · {openPoCount} Open)</SectionLabel>
              <div className="text-xs text-[#59625D] mt-0.5">
                Header-level PO balance matching: approved invoices deduct from remaining capacity in <strong>{workspaceLabel}</strong>.
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs text-[#59625D]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#214E50]" aria-hidden="true" />
              <span>Procurement status (Open / Closed) is distinct from remaining balance</span>
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB]">
                  <th className="text-left font-semibold py-2.5 px-3.5 w-28">PO Number</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-48">Supplier</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Scope &amp; Matching Keywords</th>
                  <th className="text-right font-semibold py-2.5 px-3.5 w-32">Authorized</th>
                  <th className="text-right font-semibold py-2.5 px-3.5 w-32">Billed to Date</th>
                  <th className="text-right font-semibold py-2.5 px-3.5 w-36">Remaining Capacity</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-40">Budget Owner</th>
                  <th className="text-center font-semibold py-2.5 px-3.5 w-24">PO Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE1DB]">
                {pos.map((p) => {
                  const remaining = Math.max(0, p.amount - p.billedToDate);
                  const pct =
                    p.amount > 0
                      ? Math.min(100, Math.round((p.billedToDate / p.amount) * 100))
                      : 0;
                  const vendorName = VENDORS.find((v) => v.id === p.vendorId)?.name ?? p.vendorId;
                  return (
                    <tr key={p.poNumber} className="hover:bg-[#F9F9F6] align-top">
                      <td className="py-3 px-3.5 font-mono font-bold text-[#202725]">{p.poNumber}</td>
                      <td className="py-3 px-3.5">
                        <div className="font-semibold text-[#202725]">{vendorName}</div>
                        <div className="font-mono text-xs text-[#5F6863]">{p.vendorId}</div>
                      </td>
                      <td className="py-3 px-3.5">
                        <div className="text-[#202725] font-medium">{p.description}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {p.keywords.map((kw) => (
                            <span
                              key={kw}
                              className="font-mono text-[11px] px-1.5 py-0.5 rounded-[3px] bg-[#F5F5F1] text-[#59625D] border border-[#DDE1DB]"
                            >
                              {kw}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-3.5 text-right font-mono tabular-nums text-[#202725]">
                        {fmtMoney(p.amount)}
                      </td>
                      <td className="py-3 px-3.5 text-right font-mono tabular-nums text-[#59625D]">
                        <div>{fmtMoney(p.billedToDate)}</div>
                        <div className="mt-1 h-1.5 w-20 ml-auto bg-[#EAECE6] rounded-[2px] overflow-hidden border border-[#DDE1DB]">
                          <div
                            className={cn(
                              'h-full',
                              pct >= 100 ? 'bg-[#59625D]' : pct > 0 ? 'bg-[#214E50]' : 'bg-transparent',
                            )}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td
                        className={cn(
                          'py-3 px-3.5 text-right font-mono tabular-nums font-semibold',
                          remaining === 0 ? 'text-[#5F6863]' : 'text-[#1B5E3A]',
                        )}
                      >
                        {fmtMoney(remaining)}
                        <div className="text-[11px] font-normal text-[#5F6863]">{100 - pct}% unbilled</div>
                      </td>
                      <td className="py-3 px-3.5 text-[#59625D]">{p.owner}</td>
                      <td className="py-3 px-3.5 text-center">
                        <span
                          className={cn(
                            'inline-block text-xs font-semibold px-2 py-0.5 rounded-[4px] border uppercase',
                            p.status === 'open'
                              ? 'bg-[#EDF5F0] text-[#1B5E3A] border-[#B8D8C5]'
                              : 'bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB]',
                          )}
                        >
                          {p.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: SUPPLIERS */}
      {datasetTab === 'vendors' && (
        <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6] flex flex-wrap items-center justify-between gap-2">
            <div>
              <SectionLabel>Supplier Master Directory ({approvedVendors} Approved · {VENDORS.length - approvedVendors} Blocked)</SectionLabel>
              <div className="text-xs text-[#59625D] mt-0.5">
                Stage 05 verifies extracted supplier headers against legal names and curated aliases. Candidate substring matches require operator confirmation.
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB]">
                  <th className="text-left font-semibold py-2.5 px-3.5 w-28">Vendor ID</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-56">Legal Supplier Name</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Approved Aliases &amp; Compliance Notes</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-28">Payment Terms</th>
                  <th className="text-left font-semibold py-2.5 px-3.5 w-36">Master Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE1DB]">
                {VENDORS.map((v) => (
                  <tr
                    key={v.id}
                    className={cn(
                      'hover:bg-[#F9F9F6] align-top',
                      v.status === 'blocked' && 'bg-[#FDF0F0]/45',
                    )}
                  >
                    <td className="py-3 px-3.5 font-mono font-semibold text-[#59625D]">{v.id}</td>
                    <td className="py-3 px-3.5 font-semibold text-sm text-[#202725]">{v.name}</td>
                    <td className="py-3 px-3.5">
                      <div className="flex flex-wrap gap-1">
                        {v.aliases.map((alias) => (
                          <span
                            key={alias}
                            className="font-mono text-xs px-2 py-0.5 rounded-[4px] bg-[#F5F5F1] text-[#202725] border border-[#DDE1DB]"
                          >
                            {alias}
                          </span>
                        ))}
                      </div>
                      {v.status === 'blocked' && (
                        <div className="mt-1.5 text-xs text-[#992626] font-medium">
                          Compliance hold: Supplier blocked in Vendor Master (disbursements prohibited)
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3.5 font-mono text-[#59625D]">{v.paymentTerms}</td>
                    <td className="py-3 px-3.5">
                      {v.status === 'approved' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B5E3A] bg-[#EDF5F0] border border-[#B8D8C5] px-2 py-0.5 rounded-[4px]">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Approved</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#992626] bg-[#FDF0F0] border border-[#E8B8B8] px-2 py-0.5 rounded-[4px]">
                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Blocked</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: INVOICE LEDGER */}
      {datasetTab === 'ledger' && (
        <div className="rounded-[6px] border border-[#DDE1DB] bg-[#FFFFFF] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DDE1DB] bg-[#F9F9F6] flex flex-wrap items-center justify-between gap-2">
            <div>
              <SectionLabel>Invoice Ledger ({ledger.length} Recorded Entries in {workspaceLabel})</SectionLabel>
              <div className="text-xs text-[#59625D] mt-0.5">
                Stage 06 checks canonicalized invoice numbers (<code className="font-mono">Normalized Key</code>) and supplier + amount fingerprints against this ledger to prevent duplicate payments.
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#F9F9F6] text-[#59625D] border-b border-[#DDE1DB]">
                  <th className="text-left font-semibold py-2.5 px-3.5 w-32">Origin</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Invoice #</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Normalized Key</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Supplier</th>
                  <th className="text-right font-semibold py-2.5 px-3.5">Amount</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">PO Number</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Invoice Date</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Processed Date</th>
                  <th className="text-left font-semibold py-2.5 px-3.5">Recorded Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE1DB]">
                {ledger.map((l, i) => {
                  const isSeed = l.runId === 'historical' || !l.runId;
                  const vendorName = VENDORS.find((v) => v.id === l.vendorId)?.name ?? l.vendorId;
                  return (
                    <tr key={`${l.normalizedNumber}-${i}`} className="hover:bg-[#F9F9F6]">
                      <td className="py-2.5 px-3.5">
                        <span
                          className={cn(
                            'inline-block font-mono text-xs px-2 py-0.5 rounded-[4px] border',
                            isSeed
                              ? 'bg-[#F5F5F1] text-[#59625D] border-[#DDE1DB]'
                              : 'bg-[#ECF2F2] text-[#214E50] border-[#B5CCCC] font-semibold',
                          )}
                        >
                          {isSeed ? 'Historical seed' : 'Workspace run'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 font-mono font-semibold text-[#202725]">
                        {l.invoiceNumber}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-[#59625D]">{l.normalizedNumber}</td>
                      <td className="py-2.5 px-3.5 text-[#202725] font-medium">{vendorName}</td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-semibold text-[#202725]">
                        {fmtMoney(l.amount)}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-[#59625D]">{l.poNumber || '—'}</td>
                      <td className="py-2.5 px-3.5 font-mono text-[#5F6863]">{l.date || '—'}</td>
                      <td className="py-2.5 px-3.5 font-mono text-[#5F6863]">
                        {new Date(l.processedAt).toISOString().slice(0, 10)}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <DecisionBadge decision={l.decision} size="sm" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
