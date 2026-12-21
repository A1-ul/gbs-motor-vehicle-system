import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { BookOpen, Cable, CheckCircle2 } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function KnowledgeDocDetailPage() {
  const { docId } = useParams();
  const location = useLocation();
  const [doc, setDoc] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/engineering/knowledge/${docId}`);
      setDoc(res.document || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [docId]);

  useEffect(() => {
    load();
  }, [load]);

  const pinouts = Array.isArray(doc?.circuit_pinouts) ? doc.circuit_pinouts : [];
  const sections = Array.isArray(doc?.content_sections) ? doc.content_sections : [];
  const faultFamilies = Array.isArray(doc?.applicable_fault_families) ? doc.applicable_fault_families : [];

  return (
    <DetailPageLayout
      title={doc ? doc.title : 'Technical Knowledge Document'}
      subtitle={doc ? `${doc.doc_code} • ${doc.doc_type} • ${doc.revision} • ${doc.subsystem}` : 'Version-controlled manual or wiring diagram'}
      breadcrumbs={[
        { label: 'Dashboard', to: location.state?.from || '/dashboard/engineer' },
        { label: 'Technical Knowledge Centre', to: location.state?.from || '/dashboard/engineer' },
        { label: doc?.doc_code || 'Document' }
      ]}
      loading={loading}
      error={err}
      isEmpty={!loading && !doc}
      onRefresh={load}
    >
      {doc && (
        <div className="space-y-6 text-xs">
          <div className="gbs-panel p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
                <BookOpen className="w-4 h-4" />
                <span>{doc.doc_type} — {doc.doc_code} ({doc.revision})</span>
              </div>
              <span className="px-2.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono font-bold inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> {doc.verified_status}
              </span>
            </div>
            <div className="grid sm:grid-cols-3 gap-2 text-slate-300">
              <div>Manufacturer: <strong className="text-white">{doc.manufacturer_name || 'Universal'}</strong></div>
              <div>Model: <strong className="text-white">{doc.model_name || 'All Models'}</strong></div>
              <div>Generation: <strong className="font-mono text-sky-300">{doc.generation_code || '—'}</strong> {doc.year_start ? `(${doc.year_start}-${doc.year_end || 'Present'})` : ''}</div>
            </div>
            <p className="text-slate-200 leading-relaxed">{doc.summary}</p>
            {faultFamilies.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {faultFamilies.map((ff) => (
                  <span key={ff} className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-200 font-mono text-[10px]">
                    {ff}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="gbs-panel p-5 space-y-3">
            <h2 className="font-bold text-white text-sm flex items-center gap-2">
              <Cable className="w-4 h-4 text-sky-400" /> Verified Circuit &amp; Connector Pinout Table ({pinouts.length})
            </h2>
            {pinouts.length === 0 ? (
              <EmptyState title="No pinout entries" description="This document does not contain connector pinout rows." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                      <th className="py-2 pr-3">Connector</th>
                      <th className="py-2 pr-3">Pin</th>
                      <th className="py-2 pr-3">Signal / Circuit</th>
                      <th className="py-2 pr-3">Wire Color</th>
                      <th className="py-2">Nominal OEM Spec</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {pinouts.map((p, idx) => (
                      <tr key={`${p.connector}-${p.pin}-${idx}`} className="text-slate-200">
                        <td className="py-2 pr-3 font-mono text-sky-300 font-bold">{p.connector}</td>
                        <td className="py-2 pr-3 font-mono">{p.pin}</td>
                        <td className="py-2 pr-3 font-semibold text-white">{p.signal}</td>
                        <td className="py-2 pr-3">{p.color}</td>
                        <td className="py-2 font-mono text-emerald-300">{p.nominal}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="gbs-panel p-5 space-y-3">
            <h2 className="font-bold text-white text-sm">Versioned Engineering Procedures &amp; Reference Sections</h2>
            {sections.length === 0 ? (
              <EmptyState title="No procedural sections" description="No structured manual sections recorded yet." />
            ) : (
              <div className="space-y-3">
                {sections.map((s, idx) => (
                  <div key={`${s.heading}-${idx}`} className="p-3.5 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                    <div className="font-bold text-sky-300">{s.heading}</div>
                    <p className="text-slate-200 leading-relaxed">{s.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
