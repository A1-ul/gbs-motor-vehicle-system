import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { FileDown, ShieldCheck } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest, downloadProtectedFile } from '../../services/api';

export default function ReportDetailPage() {
  const { reportId } = useParams();
  const location = useLocation();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/reports/${reportId}`);
      setReport(res.report || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DetailPageLayout
      title={report ? `Engineering Report ${report.report_number}` : 'Engineering Report Details'}
      subtitle={report ? `Tamper-Evident SHA-256 Verified Diagnostic & Repair Report` : 'Official report record'}
      breadcrumbs={[
        { label: 'Dashboard', to: location.state?.from || '/dashboard/engineer' },
        { label: report?.report_number || 'Report Details' }
      ]}
      loading={loading}
      error={err}
      isEmpty={!loading && !report}
      onRefresh={load}
      headerActions={report && (
        <button
          type="button"
          onClick={() => downloadProtectedFile(`/reports/${report.id}/download`, `${report.report_number}.pdf`)}
          className="gbs-btn-primary py-1.5 px-3 text-xs"
        >
          <FileDown className="w-3.5 h-3.5" /> Download PDF
        </button>
      )}
    >
      {report && (
        <div className="space-y-4 text-xs">
          <div className="gbs-panel p-5 space-y-2">
            <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
              <ShieldCheck className="w-4 h-4" />
              <span>Official Tamper-Evident Report Record</span>
            </div>
            <div className="grid sm:grid-cols-2 gap-2 text-slate-300">
              <div>Report Number: <strong className="font-mono text-sky-300">{report.report_number}</strong></div>
              <div>Issued At: <strong className="font-mono">{report.created_at ? new Date(report.created_at).toLocaleString() : '—'}</strong></div>
              <div className="sm:col-span-2">SHA-256 Hash: <strong className="font-mono text-emerald-300 break-all">{report.content_sha256 || report.sha256_hash || '—'}</strong></div>
            </div>
          </div>

          <div className="gbs-panel p-5 space-y-2">
            <h3 className="font-bold text-white text-sm">Structured Diagnostic &amp; Verification Payload</h3>
            <pre className="p-3 rounded bg-slate-950 border border-slate-800 text-[11px] overflow-x-auto text-slate-200 max-h-96">
              {JSON.stringify(report.report_payload || report, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
