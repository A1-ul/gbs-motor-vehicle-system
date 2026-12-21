import React, { useCallback, useEffect, useState } from 'react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import DeveloperDataAuditSection from '../developer/DeveloperDataAuditSection';
import { apiRequest } from '../../services/api';

export default function DeveloperDataAuditDetailPage() {
  const [dataAudit, setDataAudit] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [aud, log, dev] = await Promise.all([
        apiRequest('/dev-control/data-audit', { isDeveloper: true }),
        apiRequest('/dev-control/logs?limit=100', { isDeveloper: true }),
        apiRequest('/dev-control/devices', { isDeveloper: true })
      ]);
      setDataAudit(aud.audit || null);
      setAuditLogs(log.logs || []);
      setDevices(dev.devices || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DetailPageLayout
      title="Production Data Identification & Provenance Audit"
      subtitle="Read-only classification across all 29 operational tables with MFA-protected owner-authorized test-data cleanup"
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'Production Data Audit' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=audit"
      isDeveloper={true}
      loading={loading}
      error={err}
      onRefresh={load}
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      <DeveloperDataAuditSection
        dataAudit={dataAudit}
        auditLogs={auditLogs}
        devices={devices}
        onRefresh={load}
        onFeedback={setMsg}
        onError={setErr}
      />
    </DetailPageLayout>
  );
}
