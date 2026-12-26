import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Upload, Play, RotateCcw, Eye, CheckCircle2, Database, FileText, ShieldCheck,
  Archive, AlertTriangle, FolderKanban, Sparkles, Download, RefreshCw, HardDrive
} from 'lucide-react';
import { apiRequest } from '../services/api';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1';

const TABS = [
  { id: 'projects', label: '1. Projects & Cutover', icon: FolderKanban },
  { id: 'ingest', label: '2. Ingest, Profile & Map', icon: Upload },
  { id: 'jobs', label: '3. Preview, Backup & Run', icon: Play },
  { id: 'reconcile', label: '4. Reconcile, PDF & Vault', icon: ShieldCheck },
  { id: 'issues', label: '5. Post-Migration Issues', icon: AlertTriangle }
];

export default function DataMigrationPanel({ onMigrated }) {
  const [activeTab, setActiveTab] = useState('ingest');
  const [jobs, setJobs] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [projects, setProjects] = useState([]);
  const [archives, setArchives] = useState([]);
  const [issues, setIssues] = useState([]);
  const [targetSchemas, setTargetSchemas] = useState({});
  const [allowedRoles, setAllowedRoles] = useState(['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER']);
  const [queueHealth, setQueueHealth] = useState(null);

  // Project form state
  const [projForm, setProjForm] = useState({
    projectName: '',
    legacySystemName: '',
    legacyDatabaseType: 'EXCEL',
    authorizedRepresentative: '',
    cutoverMode: 'PHASED_SYNC',
    notes: ''
  });

  // Upload & mapping state
  const [sourceFormat, setSourceFormat] = useState('CSV');
  const [targetEntity, setTargetEntity] = useState('MACHINES');
  const [recordCategory, setRecordCategory] = useState('ACTIVE');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [file, setFile] = useState(null);
  const [textContent, setTextContent] = useState('');

  // Active profiling & mapping workspace
  const [activeJobId, setActiveJobId] = useState('');
  const [activeProfile, setActiveProfile] = useState(null);
  const [fieldMapping, setFieldMapping] = useState({});
  const [roleMapping, setRoleMapping] = useState({});
  const [saveTemplateName, setSaveTemplateName] = useState('');
  const [previewResult, setPreviewResult] = useState(null);

  // Reconciliation & sign-off state
  const [reconcileJobId, setReconcileJobId] = useState('');
  const [latestReconciliation, setLatestReconciliation] = useState(null);
  const [signoffForm, setSignoffForm] = useState({ signedByName: '', signedByRole: 'TENANT_ADMIN', notes: '' });

  // Historical archive upload state
  const [archiveForm, setArchiveForm] = useState({
    documentTitle: '',
    documentType: 'LEGACY_REPORT',
    linkedEntityType: 'MACHINES',
    legacyReferenceId: '',
    historicalRecordDate: '',
    file: null
  });

  // Post-migration issue form
  const [issueForm, setIssueForm] = useState({
    jobId: '',
    severity: 'MEDIUM',
    category: 'DATA_DISCREPANCY',
    title: '',
    description: ''
  });

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const res = await apiRequest('/migrations/jobs');
      setJobs(res.jobs || []);
      setTemplates(res.templates || []);
      setProjects(res.projects || []);
      setArchives(res.archives || []);
      setIssues(res.issues || []);
      if (res.targetSchemas) setTargetSchemas(res.targetSchemas);
      if (Array.isArray(res.allowedRoles)) setAllowedRoles(res.allowedRoles);
      setQueueHealth(res.queueHealth || null);
    } catch (e) {
      setErr(e.message);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const loadJobProfile = async (jobId) => {
    setErr('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/profile`);
      setActiveJobId(jobId);
      setActiveProfile(res);
      const suggested = res.profile?.autoSuggestedMapping || {};
      const existingMap = res.currentFieldMapping && Object.keys(res.currentFieldMapping).length > 0
        ? res.currentFieldMapping
        : suggested;
      setFieldMapping(existingMap);
      const existingRoles = res.currentRoleMapping && Object.keys(res.currentRoleMapping).length > 0
        ? res.currentRoleMapping
        : (res.profile?.autoSuggestedRoleMapping || {});
      setRoleMapping(existingRoles);
      setActiveTab('ingest');
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleCreateProject = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/migrations/projects', {
        method: 'POST',
        body: projForm
      });
      setMsg(`Migration project initiated: ${res.project.project_ref_code}`);
      setSelectedProjectId(res.project.id);
      setProjForm({ projectName: '', legacySystemName: '', legacyDatabaseType: 'EXCEL', authorizedRepresentative: '', cutoverMode: 'PHASED_SYNC', notes: '' });
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const fd = new FormData();
      fd.append('sourceFormat', sourceFormat);
      fd.append('targetEntity', targetEntity);
      fd.append('recordCategory', recordCategory);
      if (selectedProjectId) fd.append('projectId', selectedProjectId);
      if (selectedTemplateId) fd.append('templateId', selectedTemplateId);
      if (file) fd.append('file', file);
      if (textContent.trim()) fd.append('textContent', textContent);

      const res = await apiRequest('/migrations/jobs', { method: 'POST', body: fd });
      setMsg(`Uploaded & profiled ${res.job.total_rows} rows (${res.job.migration_ref_code || res.job.id}). Review field & role mapping below.`);
      setFile(null);
      setTextContent('');
      setActiveJobId(res.job.id);
      setActiveProfile({
        jobId: res.job.id,
        migrationRefCode: res.job.migration_ref_code,
        targetEntity: res.job.target_entity,
        recordCategory: res.job.record_category,
        profile: res.profile || {},
        targetSchema: res.targetSchema || targetSchemas[res.job.target_entity] || [],
        allowedRoles: res.allowedRoles || allowedRoles,
        sampleRows: res.sampleRows || []
      });
      setFieldMapping(
        res.job.field_mapping && Object.keys(res.job.field_mapping).length > 0
          ? res.job.field_mapping
          : (res.profile?.autoSuggestedMapping || {})
      );
      setRoleMapping(res.profile?.autoSuggestedRoleMapping || {});
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMappingAndPreview = async () => {
    if (!activeJobId) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const cleanMap = Object.fromEntries(
        Object.entries(fieldMapping).filter(([, src]) => String(src || '').trim() !== '')
      );
      await apiRequest(`/migrations/jobs/${activeJobId}/map`, {
        method: 'POST',
        body: {
          fieldMapping: cleanMap,
          roleMapping: Object.keys(roleMapping).length > 0 ? roleMapping : undefined,
          saveTemplateName: saveTemplateName.trim() || undefined
        }
      });
      const prev = await apiRequest(`/migrations/jobs/${activeJobId}/preview`, { method: 'POST', body: {} });
      setPreviewResult(prev);
      setMsg(
        `Staging Preview Ready — Valid: ${prev.previewSummary.validRows}, Duplicate: ${prev.previewSummary.duplicateRows}, Invalid: ${prev.previewSummary.invalidRows} (Zero live records altered).`
      );
      setSaveTemplateName('');
      setActiveTab('jobs');
      await loadAll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareBackup = async (jobId) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/prepare-backup`, { method: 'POST', body: {} });
      setMsg(`Verified pre-migration backup snapshot recorded: ${res.backupSnapshot.backupRef}`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewExisting = async (jobId) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/preview`, { method: 'POST', body: {} });
      setPreviewResult(res);
      setMsg(`Preview: ${res.previewSummary.validRows} valid, ${res.previewSummary.duplicateRows} duplicate, ${res.previewSummary.invalidRows} invalid.`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (jobId) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/approve`, {
        method: 'POST',
        body: { executeImmediately: true }
      });
      setMsg(`Migration executed (${res.job.stage}) — Imported ${res.job.imported_count} records. Proceed to Reconciliation & Certification.`);
      setReconcileJobId(jobId);
      await loadAll();
      if (onMigrated) onMigrated();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async (jobId) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/retry`, {
        method: 'POST',
        body: { executeImmediately: true }
      });
      setMsg(`Safe idempotent retry completed (Retry #${res.job.retry_count}): ${res.job.imported_count} total imported, ${res.job.failed_count} failed.`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (jobId) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/rollback`, { method: 'POST', body: {} });
      setMsg(`Exact rollback completed: removed ${res.rolledBackCount} imported records and crosswalk links.`);
      await loadAll();
      if (onMigrated) onMigrated();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async (jobId) => {
    const targetId = jobId || reconcileJobId;
    if (!targetId) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/migrations/jobs/${targetId}/reconcile`, { method: 'POST', body: {} });
      setReconcileJobId(targetId);
      setLatestReconciliation(res.reconciliation);
      setMsg(`Reconciliation Report ${res.reconciliation.report_ref_code}: ${res.reconciliation.reconciliation_status}.`);
      setActiveTab('reconcile');
      await loadAll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCertifySignoff = async (e) => {
    e.preventDefault();
    if (!reconcileJobId) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/migrations/jobs/${reconcileJobId}/certify-signoff`, {
        method: 'POST',
        body: signoffForm
      });
      setLatestReconciliation(res.reconciliation);
      setMsg(`Official Institutional Sign-Off Recorded: ${res.reconciliation.reconciliation_status}. Download your PDF Certificate below.`);
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async (jobId, refCode) => {
    try {
      const token = localStorage.getItem('gbs_access_token') || sessionStorage.getItem('gbs_access_token');
      const res = await fetch(`${API_BASE}/migrations/jobs/${jobId}/report.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Unable to generate certification PDF');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GBS-Migration-Certificate-${refCode || jobId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleUploadArchive = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const fd = new FormData();
      fd.append('documentTitle', archiveForm.documentTitle);
      fd.append('documentType', archiveForm.documentType);
      fd.append('linkedEntityType', archiveForm.linkedEntityType);
      if (archiveForm.legacyReferenceId) fd.append('legacyReferenceId', archiveForm.legacyReferenceId);
      if (archiveForm.historicalRecordDate) fd.append('historicalRecordDate', archiveForm.historicalRecordDate);
      if (selectedProjectId) fd.append('projectId', selectedProjectId);
      if (archiveForm.file) fd.append('file', archiveForm.file);
      else fd.append('textContent', `${archiveForm.documentTitle} (${archiveForm.legacyReferenceId || 'ARCHIVE'})`);

      const res = await apiRequest('/migrations/archives', { method: 'POST', body: fd });
      setMsg(`Archived historical document ${res.archive.archive_ref_code} (SHA-256 verified).`);
      setArchiveForm({ documentTitle: '', documentType: 'LEGACY_REPORT', linkedEntityType: 'MACHINES', legacyReferenceId: '', historicalRecordDate: '', file: null });
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateIssue = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/migrations/issues', {
        method: 'POST',
        body: {
          ...issueForm,
          jobId: issueForm.jobId || undefined,
          projectId: selectedProjectId || undefined
        }
      });
      setMsg(`Post-migration issue logged: ${res.issue.issue_ref_code}`);
      setIssueForm({ jobId: '', severity: 'MEDIUM', category: 'DATA_DISCREPANCY', title: '', description: '' });
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleResolveIssue = async (issueId) => {
    setBusy(true);
    setErr('');
    try {
      await apiRequest(`/migrations/issues/${issueId}`, {
        method: 'PATCH',
        body: { status: 'RESOLVED', resolutionNotes: 'Verified and resolved in GBS institutional workspace.' }
      });
      await loadAll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const activeSchema = activeProfile?.targetSchema || targetSchemas[activeProfile?.targetEntity] || [];
  const detectedCols = activeProfile?.profile?.detectedColumns || [];
  const detectedLegacyRoles = activeProfile?.profile?.detectedLegacyRoles || [];

  return (
    <div className="space-y-4">
      {/* Header & Navigation Bar */}
      <div className="gbs-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Database className="w-5 h-5 text-sky-400" /> Enterprise Institutional Data Migration &amp; Continuity Engine
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Zero-data-loss migration from Excel, CSV, JSON, SQL, API &amp; Historical Archives with profiling, field/role mapping, backup verification, reconciliation &amp; official PDF certification.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {queueHealth && (
              <span className="gbs-badge bg-slate-800 text-slate-300 border border-slate-700 text-[11px]">
                Queue: {queueHealth.queued} queued · {queueHealth.completed} done
              </span>
            )}
            <button type="button" onClick={loadAll} className="gbs-btn-secondary py-1.5 px-2.5 text-xs">
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
        </div>

        {/* 5-Stage Continuity Tabs */}
        <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-3">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  active
                    ? 'bg-sky-600 text-white shadow'
                    : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-600'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            );
          })}
        </div>

        {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
        {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}
      </div>

      {/* TAB 1: MIGRATION PROJECTS & CUTOVER */}
      {activeTab === 'projects' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <form onSubmit={handleCreateProject} className="gbs-panel p-5 space-y-3">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-sky-400" /> Initiate Institutional Migration Project
            </h4>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Project Name *</label>
                <input
                  required
                  className="gbs-input text-xs"
                  placeholder="2026 Fleet & Workshop Cutover"
                  value={projForm.projectName}
                  onChange={(e) => setProjForm({ ...projForm, projectName: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Legacy Source System *</label>
                <input
                  required
                  className="gbs-input text-xs"
                  placeholder="SAP / Odoo / Legacy Excel"
                  value={projForm.legacySystemName}
                  onChange={(e) => setProjForm({ ...projForm, legacySystemName: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Legacy Database / Export Type</label>
                <select
                  className="gbs-input text-xs"
                  value={projForm.legacyDatabaseType}
                  onChange={(e) => setProjForm({ ...projForm, legacyDatabaseType: e.target.value })}
                >
                  {['EXCEL', 'CSV', 'SQL', 'POSTGRESQL', 'MYSQL', 'MSSQL', 'JSON', 'API', 'MIXED'].map((db) => (
                    <option key={db} value={db}>{db}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Cutover Mode</label>
                <select
                  className="gbs-input text-xs"
                  value={projForm.cutoverMode}
                  onChange={(e) => setProjForm({ ...projForm, cutoverMode: e.target.value })}
                >
                  <option value="PHASED_SYNC">Phased / Parallel Sync</option>
                  <option value="ONE_TIME">One-Time Full Cutover</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Authorized Institutional Representative</label>
                <input
                  className="gbs-input text-xs"
                  placeholder="Name of Operations Director / Admin Lead"
                  value={projForm.authorizedRepresentative}
                  onChange={(e) => setProjForm({ ...projForm, authorizedRepresentative: e.target.value })}
                />
              </div>
            </div>
            <button type="submit" disabled={busy} className="gbs-btn-primary text-xs">
              <FolderKanban className="w-4 h-4" /> Create Migration Project
            </button>
          </form>

          <div className="gbs-panel p-5 space-y-3">
            <h4 className="text-sm font-bold text-white">Active Institutional Migration Projects ({projects.length})</h4>
            {projects.length === 0 ? (
              <p className="text-xs text-slate-400">No migration projects initiated yet. Create one to group multi-file cutovers and track acceptance.</p>
            ) : (
              <div data-scroll-container="migration-projects-list" className="space-y-2 max-h-96 overflow-y-auto">
                {projects.map((p) => (
                  <div key={p.id} className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{p.project_name}</span>
                      <span className="gbs-badge bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[10px]">
                        {p.project_status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Ref: <span className="font-mono text-slate-200">{p.project_ref_code}</span> · Legacy: {p.legacy_system_name} ({p.legacy_database_type}) · Cutover: {p.cutover_mode}
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-3">
                      <span>Jobs: {p.jobs_count || 0}</span>
                      <span>Imported: {p.total_imported_rows || 0}</span>
                      <span>Archives: {p.archives_count || 0}</span>
                      <span>Open Issues: {p.open_issues_count || 0}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: INGEST, SOURCE PROFILING & INTERACTIVE FIELD/ROLE MAPPING */}
      {activeTab === 'ingest' && (
        <div className="space-y-4">
          <form onSubmit={handleUpload} className="gbs-panel p-5 space-y-3">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Upload className="w-4 h-4 text-sky-400" /> Upload &amp; Profile Legacy Data Source
            </h4>
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Source Format</label>
                <select className="gbs-input text-xs" value={sourceFormat} onChange={(e) => setSourceFormat(e.target.value)}>
                  {['EXCEL', 'CSV', 'JSON', 'SQL', 'API'].map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Target GBS Entity</label>
                <select className="gbs-input text-xs" value={targetEntity} onChange={(e) => setTargetEntity(e.target.value)}>
                  {['MACHINES', 'USERS', 'SPARE_PARTS', 'SERVICE_HISTORY'].map((e2) => <option key={e2} value={e2}>{e2}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Record Category</label>
                <select className="gbs-input text-xs" value={recordCategory} onChange={(e) => setRecordCategory(e.target.value)}>
                  <option value="ACTIVE">Active Operational Data</option>
                  <option value="HISTORICAL">Historical Legacy Records</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Migration Project (Optional)</label>
                <select className="gbs-input text-xs" value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
                  <option value="">Standalone Job</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.project_ref_code} — {p.project_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Reuse Saved Template</label>
                <select className="gbs-input text-xs" value={selectedTemplateId} onChange={(e) => setSelectedTemplateId(e.target.value)}>
                  <option value="">Auto-Profile Columns</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>{t.template_name} ({t.target_entity})</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Upload File (.xlsx, .csv, .json, .sql)</label>
                <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="gbs-input text-xs" />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Or Paste CSV / JSON / SQL Content</label>
                <textarea
                  rows={2}
                  className="gbs-input text-xs font-mono"
                  placeholder="vin_col,yr_col,gen_col,plate_col"
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                />
              </div>
            </div>
            <button type="submit" disabled={busy} className="gbs-btn-primary text-xs">
              <Upload className="w-4 h-4" /> Upload &amp; Run Automated Source Profiling
            </button>
          </form>

          {/* Interactive Source Profile, Column Mapper & Role Mapper */}
          {activeProfile && (
            <div className="gbs-panel p-5 space-y-4 border border-sky-500/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-400" /> Source Data Profile &amp; Interactive Schema Mapping ({activeProfile.migrationRefCode || activeProfile.jobId})
                  </h4>
                  <p className="text-xs text-slate-400">
                    Target: {activeProfile.targetEntity} ({activeProfile.recordCategory}) · {activeProfile.profile?.totalRows || 0} rows · {detectedCols.length} source columns detected
                    {activeProfile.profile?.estimatedFinancialTotal > 0 && ` · Source Financial Sum: $${Number(activeProfile.profile.estimatedFinancialTotal).toFixed(2)}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFieldMapping(activeProfile.profile?.autoSuggestedMapping || {})}
                  className="gbs-btn-secondary py-1.5 px-3 text-xs"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Auto-Match Columns
                </button>
              </div>

              {/* Security warnings (e.g., password columns detected) */}
              {Array.isArray(activeProfile.profile?.securityWarnings) && activeProfile.profile.securityWarnings.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200 space-y-1">
                  {activeProfile.profile.securityWarnings.map((w, idx) => (
                    <div key={idx}><strong>Security Protection ({w.columnName}):</strong> {w.warning}</div>
                  ))}
                </div>
              )}

              {/* Column Profiling Table */}
              {Array.isArray(activeProfile.profile?.columns) && activeProfile.profile.columns.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-left">
                    <thead className="text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="py-1.5 pr-3">Source Column</th>
                        <th className="py-1.5 pr-3">Inferred Type</th>
                        <th className="py-1.5 pr-3">Missing</th>
                        <th className="py-1.5 pr-3">Unique / Dupes</th>
                        <th className="py-1.5">Sample Values</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {activeProfile.profile.columns.map((c) => (
                        <tr key={c.columnName}>
                          <td className="py-1.5 pr-3 font-mono text-white">{c.columnName}</td>
                          <td className="py-1.5 pr-3 text-sky-300">{c.inferredType}</td>
                          <td className="py-1.5 pr-3 text-slate-300">{c.missingCount}</td>
                          <td className="py-1.5 pr-3 text-slate-300">{c.uniqueCount} / {c.duplicateValueCount}</td>
                          <td className="py-1.5 text-slate-400 truncate max-w-xs">{(c.sampleValues || []).join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Interactive Field Mapping Dropdowns */}
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <h5 className="text-xs font-bold text-white uppercase tracking-wider">GBS Target Field Mapping</h5>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {activeSchema.map((field) => (
                    <div key={field.key}>
                      <label className="block text-xs text-slate-300 mb-1">
                        {field.label} {field.required && <span className="text-red-400">*</span>}
                      </label>
                      <select
                        className="gbs-input text-xs"
                        value={fieldMapping[field.key] || ''}
                        onChange={(e) => setFieldMapping({ ...fieldMapping, [field.key]: e.target.value })}
                      >
                        <option value="">-- Not Mapped --</option>
                        {detectedCols.map((col) => (
                          <option key={col} value={col}>{col}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Phase 6: Interactive Legacy Role Mapping (for USERS imports — strictly blocks DEVELOPER) */}
              {activeProfile.targetEntity === 'USERS' && detectedLegacyRoles.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-slate-800">
                  <h5 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                    Legacy Role → GBS Role Mapping (Least-Privilege Enforced · DEVELOPER Prohibited)
                  </h5>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {detectedLegacyRoles.map((legacyRole) => (
                      <div key={legacyRole}>
                        <label className="block text-xs text-slate-300 mb-1">Legacy Role: <span className="font-mono text-white">{legacyRole}</span></label>
                        <select
                          className="gbs-input text-xs"
                          value={roleMapping[legacyRole] || ''}
                          onChange={(e) => setRoleMapping({ ...roleMapping, [legacyRole]: e.target.value })}
                        >
                          <option value="">-- Select GBS Role --</option>
                          {allowedRoles.map((r) => <option key={r} value={r}>{r}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-slate-800">
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-xs text-slate-400 mb-1">Save Mapping as Reusable Template (Optional)</label>
                  <input
                    className="gbs-input text-xs"
                    placeholder="e.g. Legacy Workshop Fleet CSV v1"
                    value={saveTemplateName}
                    onChange={(e) => setSaveTemplateName(e.target.value)}
                  />
                </div>
                <button type="button" disabled={busy} onClick={handleSaveMappingAndPreview} className="gbs-btn-primary text-xs">
                  <Eye className="w-4 h-4" /> Save Mapping &amp; Run Staging Dry-Run Preview
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: STAGING PREVIEW, PRE-MIGRATION BACKUP & EXECUTION */}
      {activeTab === 'jobs' && (
        <div className="space-y-4">
          {previewResult && (
            <div className="gbs-panel p-4 border border-amber-500/40 space-y-2">
              <h4 className="text-sm font-bold text-amber-300">Latest Staging Dry-Run Validation Report (Zero Production Mutation)</h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded bg-slate-900 border border-slate-800">Total: <strong>{previewResult.previewSummary.totalRows}</strong></div>
                <div className="p-2.5 rounded bg-emerald-950/40 border border-emerald-700/40 text-emerald-300">Valid: <strong>{previewResult.previewSummary.validRows}</strong></div>
                <div className="p-2.5 rounded bg-amber-950/40 border border-amber-700/40 text-amber-300">Duplicates: <strong>{previewResult.previewSummary.duplicateRows}</strong></div>
                <div className="p-2.5 rounded bg-red-950/40 border border-red-700/40 text-red-300">
                  Invalid: <strong>{previewResult.previewSummary.invalidRows}</strong>
                  {previewResult.validationDetails?.orphanCount > 0 && ` (${previewResult.validationDetails.orphanCount} orphan)`}
                </div>
              </div>
              {Array.isArray(previewResult.rowLogs) && previewResult.rowLogs.some((r) => r.status !== 'VALID') && (
                <div className="max-h-40 overflow-y-auto text-[11px] space-y-1 pt-1">
                  {previewResult.rowLogs.filter((r) => r.status !== 'VALID').slice(0, 15).map((r) => (
                    <div key={r.rowNumber} className="text-red-300">
                      Row #{r.rowNumber} [{r.status}]: {r.issue}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="gbs-panel p-5 space-y-3">
            <h4 className="text-sm font-bold text-white">Migration Jobs Pipeline ({jobs.length})</h4>
            {jobs.length === 0 ? (
              <p className="text-xs text-slate-400">No migration jobs yet. Upload a legacy file in Tab 2 to begin.</p>
            ) : (
              <div className="space-y-3">
                {jobs.map((j) => (
                  <div key={j.id} className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <Link to={`/dashboard/migrations/${j.id}`} className="text-xs font-bold text-sky-300 hover:underline">
                          {j.original_filename}
                        </Link>
                        <span className="ml-2 font-mono text-[10px] text-slate-400">{j.migration_ref_code || j.id.slice(0, 8)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="gbs-badge bg-slate-800 text-slate-300 border border-slate-700 text-[10px]">
                          {j.record_category || 'ACTIVE'}
                        </span>
                        <span className="gbs-badge bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[10px]">
                          {j.stage}
                        </span>
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-3">
                      <span>{j.source_format} → {j.target_entity}</span>
                      <span>Rows: {j.total_rows}</span>
                      <span className="text-emerald-300">Valid: {j.valid_rows}</span>
                      <span className="text-amber-300">Dup: {j.duplicate_rows}</span>
                      <span className="text-red-300">Invalid: {j.invalid_rows}</span>
                      <span className="text-white font-semibold">Imported: {j.imported_count}</span>
                      {j.pre_migration_backup_ref && (
                        <span className="text-emerald-400 font-mono">Backup: {j.pre_migration_backup_ref}</span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button type="button" onClick={() => loadJobProfile(j.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                        <Sparkles className="w-3 h-3" /> Profile &amp; Map
                      </button>
                      {['VALIDATED', 'MAPPED', 'PREVIEW_READY'].includes(j.stage) && (
                        <>
                          <button type="button" disabled={busy} onClick={() => handlePreviewExisting(j.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                            <Eye className="w-3 h-3" /> Dry-Run Preview
                          </button>
                          <button type="button" disabled={busy} onClick={() => handlePrepareBackup(j.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                            <HardDrive className="w-3 h-3" /> Prepare Backup
                          </button>
                          <button type="button" disabled={busy} onClick={() => handleApprove(j.id)} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                            <Play className="w-3 h-3" /> Approve &amp; Execute
                          </button>
                        </>
                      )}
                      {['COMPLETED_VERIFIED', 'FAILED'].includes(j.stage) && (
                        <>
                          <button type="button" disabled={busy} onClick={() => handleRetry(j.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                            <RefreshCw className="w-3 h-3" /> Safe Retry
                          </button>
                          <button type="button" disabled={busy} onClick={() => handleReconcile(j.id)} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                            <ShieldCheck className="w-3 h-3" /> Reconcile
                          </button>
                          <button type="button" disabled={busy} onClick={() => handleRollback(j.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px] border-red-700 text-red-300">
                            <RotateCcw className="w-3 h-3" /> Exact Rollback
                          </button>
                        </>
                      )}
                      <button type="button" onClick={() => handleDownloadPdf(j.id, j.migration_ref_code)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                        <Download className="w-3 h-3" /> PDF Report
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: POST-MIGRATION RECONCILIATION, SIGN-OFF & HISTORICAL ARCHIVE VAULT */}
      {activeTab === 'reconcile' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="gbs-panel p-5 space-y-4">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" /> Post-Migration Reconciliation &amp; Institutional Sign-Off
            </h4>
            <div className="flex flex-wrap gap-2">
              <select
                className="gbs-input text-xs flex-1"
                value={reconcileJobId}
                onChange={(e) => setReconcileJobId(e.target.value)}
              >
                <option value="">-- Select Executed Migration Job --</option>
                {jobs.filter((j) => ['COMPLETED_VERIFIED', 'FAILED'].includes(j.stage)).map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.migration_ref_code || j.id.slice(0, 8)} — {j.original_filename} ({j.imported_count} imported)
                  </option>
                ))}
              </select>
              <button type="button" disabled={busy || !reconcileJobId} onClick={() => handleReconcile(reconcileJobId)} className="gbs-btn-primary text-xs">
                <CheckCircle2 className="w-4 h-4" /> Run Reconciliation
              </button>
            </div>

            {latestReconciliation && (
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sky-300 font-bold">{latestReconciliation.report_ref_code}</span>
                  <span className="gbs-badge bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    {latestReconciliation.reconciliation_status}
                  </span>
                </div>
                <div className="text-slate-300">
                  Source: {latestReconciliation.source_count} · Live DB Imported: {latestReconciliation.imported_count} · Skipped: {latestReconciliation.skipped_count} · Failed: {latestReconciliation.failed_count}
                </div>
                <div className="text-slate-300">
                  Financial Totals — Source: ${Number(latestReconciliation.source_financial_total || 0).toFixed(2)} · Destination: ${Number(latestReconciliation.destination_financial_total || 0).toFixed(2)} ({latestReconciliation.financial_reconciled ? 'Matched' : 'Variance'})
                </div>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => handleDownloadPdf(latestReconciliation.job_id, latestReconciliation.report_ref_code)}
                    className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Official Certification PDF
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleCertifySignoff} className="space-y-2.5 pt-3 border-t border-slate-800">
              <h5 className="text-xs font-bold text-white uppercase tracking-wider">Official Institutional Acceptance Sign-Off</h5>
              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  required
                  className="gbs-input text-xs"
                  placeholder="Authorized Signatory Full Name"
                  value={signoffForm.signedByName}
                  onChange={(e) => setSignoffForm({ ...signoffForm, signedByName: e.target.value })}
                />
                <input
                  className="gbs-input text-xs"
                  placeholder="Title / Role (e.g. Operations Director)"
                  value={signoffForm.signedByRole}
                  onChange={(e) => setSignoffForm({ ...signoffForm, signedByRole: e.target.value })}
                />
              </div>
              <textarea
                rows={2}
                className="gbs-input text-xs"
                placeholder="Sign-off verification notes..."
                value={signoffForm.notes}
                onChange={(e) => setSignoffForm({ ...signoffForm, notes: e.target.value })}
              />
              <button type="submit" disabled={busy || !reconcileJobId} className="gbs-btn-primary text-xs">
                <FileText className="w-4 h-4" /> Certify &amp; Complete Cutover Sign-Off
              </button>
            </form>
          </div>

          {/* Historical Document Archive Vault (Phases 3D & 14) */}
          <div className="gbs-panel p-5 space-y-4">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Archive className="w-4 h-4 text-amber-400" /> Historical Records &amp; Document Archive Vault ({archives.length})
            </h4>
            <form onSubmit={handleUploadArchive} className="space-y-2.5">
              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  required
                  className="gbs-input text-xs"
                  placeholder="Archive Title (e.g. 2022 Excavator Logbook PDF)"
                  value={archiveForm.documentTitle}
                  onChange={(e) => setArchiveForm({ ...archiveForm, documentTitle: e.target.value })}
                />
                <select
                  className="gbs-input text-xs"
                  value={archiveForm.documentType}
                  onChange={(e) => setArchiveForm({ ...archiveForm, documentType: e.target.value })}
                >
                  {['LEGACY_REPORT', 'PDF', 'SCANNED_IMAGE', 'OFFICE_DOC', 'SERVICE_LOG', 'INVOICE_ARCHIVE', 'COMPLIANCE_CERT'].map((dt) => (
                    <option key={dt} value={dt}>{dt}</option>
                  ))}
                </select>
                <input
                  className="gbs-input text-xs"
                  placeholder="Legacy Reference ID / Old VIN"
                  value={archiveForm.legacyReferenceId}
                  onChange={(e) => setArchiveForm({ ...archiveForm, legacyReferenceId: e.target.value })}
                />
                <input
                  type="date"
                  className="gbs-input text-xs"
                  value={archiveForm.historicalRecordDate}
                  onChange={(e) => setArchiveForm({ ...archiveForm, historicalRecordDate: e.target.value })}
                />
              </div>
              <input
                type="file"
                className="gbs-input text-xs"
                onChange={(e) => setArchiveForm({ ...archiveForm, file: e.target.files?.[0] || null })}
              />
              <button type="submit" disabled={busy} className="gbs-btn-primary text-xs">
                <Archive className="w-4 h-4" /> Store in Historical Continuity Vault
              </button>
            </form>

            <div data-scroll-container="migration-archives-list" className="space-y-2 max-h-56 overflow-y-auto pt-2 border-t border-slate-800">
              {archives.length === 0 ? (
                <p className="text-xs text-slate-400">No historical archive documents stored yet.</p>
              ) : (
                archives.map((a) => (
                  <div key={a.id} className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">{a.document_title}</div>
                      <div className="text-[11px] text-slate-400">
                        {a.archive_ref_code} · {a.document_type} · {a.size_bytes} bytes · SHA256: {String(a.sha256_checksum || '').slice(0, 10)}...
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: POST-MIGRATION ISSUES REGISTER (Phase 17) */}
      {activeTab === 'issues' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <form onSubmit={handleCreateIssue} className="gbs-panel p-5 space-y-3">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" /> Report Post-Migration Discrepancy / Issue
            </h4>
            <div className="grid sm:grid-cols-2 gap-2">
              <select
                className="gbs-input text-xs"
                value={issueForm.jobId}
                onChange={(e) => setIssueForm({ ...issueForm, jobId: e.target.value })}
              >
                <option value="">-- Optional Migration Job --</option>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.migration_ref_code || j.original_filename}</option>)}
              </select>
              <select
                className="gbs-input text-xs"
                value={issueForm.severity}
                onChange={(e) => setIssueForm({ ...issueForm, severity: e.target.value })}
              >
                {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <input
              required
              className="gbs-input text-xs"
              placeholder="Issue Title (e.g. Missing 2021 Service Invoice Link)"
              value={issueForm.title}
              onChange={(e) => setIssueForm({ ...issueForm, title: e.target.value })}
            />
            <textarea
              required
              rows={3}
              className="gbs-input text-xs"
              placeholder="Describe the missing link, duplicate, or data discrepancy..."
              value={issueForm.description}
              onChange={(e) => setIssueForm({ ...issueForm, description: e.target.value })}
            />
            <button type="submit" disabled={busy} className="gbs-btn-primary text-xs">
              <AlertTriangle className="w-4 h-4" /> Log Post-Migration Issue
            </button>
          </form>

          <div className="gbs-panel p-5 space-y-3">
            <h4 className="text-sm font-bold text-white">Tracked Post-Migration Issues ({issues.length})</h4>
            {issues.length === 0 ? (
              <p className="text-xs text-slate-400">No post-migration issues reported.</p>
            ) : (
              <div data-scroll-container="migration-projects-list" className="space-y-2 max-h-96 overflow-y-auto">
                {issues.map((iss) => (
                  <div key={iss.id} className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{iss.title}</span>
                      <span className="gbs-badge bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px]">
                        {iss.severity} · {iss.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">{iss.description}</p>
                    {['OPEN', 'INVESTIGATING'].includes(iss.status) && (
                      <button type="button" disabled={busy} onClick={() => handleResolveIssue(iss.id)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                        <CheckCircle2 className="w-3 h-3" /> Mark Resolved
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
