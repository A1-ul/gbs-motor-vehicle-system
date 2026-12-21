import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { ShieldAlert, Search, Wrench } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function FaultDetailPage() {
  const { faultId } = useParams();
  const location = useLocation();
  const [fault, setFault] = useState(null);
  const [investigations, setInvestigations] = useState([]);
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/diagnostics/faults/${faultId}`);
      setFault(res.fault || null);
      setInvestigations(res.investigations || []);
      setCases(res.responseCases || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [faultId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DetailPageLayout
      title={fault ? `${fault.fault_code} — ${fault.title}` : 'Fault Investigation Details'}
      subtitle={fault ? `${fault.manufacturer_name} ${fault.model_name} (${fault.vin_or_serial}) • Severity: ${fault.severity}` : 'Detailed diagnostic evidence'}
      breadcrumbs={[
        { label: 'Dashboard', to: location.state?.from || '/dashboard/engineer' },
        { label: fault?.fault_code || 'Fault Details' }
      ]}
      loading={loading}
      error={err}
      isEmpty={!loading && !fault}
      onRefresh={load}
    >
      {fault && (
        <div className="space-y-6 text-xs">
          <div className="gbs-panel p-5 space-y-3 border-amber-500/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
                <ShieldAlert className="w-4 h-4" />
                <span>{fault.subsystem} • {fault.confirmation_status}</span>
              </div>
              <span className="px-2.5 py-0.5 rounded bg-red-500/20 text-red-200 font-mono font-bold">{fault.severity} · {fault.status}</span>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Plain-Language Explanation</div>
              <p className="text-slate-100 mt-1">{fault.simple_explanation}</p>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Technical Engineering Explanation</div>
              <p className="text-slate-200 font-mono mt-1">{fault.technical_explanation}</p>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Search className="w-4 h-4 text-sky-400" /> Root-Cause Investigations ({investigations.length})</h3>
              {investigations.length === 0 ? (
                <EmptyState title="No records available" description="No root-cause investigation records attached to this fault yet." />
              ) : (
                investigations.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                    <div className="font-bold text-sky-300">{inv.origin_category}</div>
                    <p className="text-slate-200">{inv.conclusion}</p>
                    <div className="text-slate-400">Physical Test Confirmed: <strong>{String(inv.physical_test_confirmed)}</strong> • Replacement Approved: <strong>{String(inv.replacement_approved)}</strong></div>
                  </div>
                ))
              )}
            </div>

            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Wrench className="w-4 h-4 text-emerald-400" /> Fault Response &amp; Safety Cases ({cases.length})</h3>
              {cases.length === 0 ? (
                <EmptyState title="No records available" description="No guided fault response case opened for this fault yet." />
              ) : (
                cases.map((c) => (
                  <div key={c.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1.5">
                    <div className="font-bold text-white">Stage {c.attendance_stage} • {c.case_status} ({c.recommended_solution_type})</div>
                    <div className="text-red-200"><strong>Immediate Safety Instruction:</strong> {c.immediate_safety_instruction}</div>
                    <div className="text-amber-200"><strong>Consequence if Ignored:</strong> {c.consequence_if_ignored}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
