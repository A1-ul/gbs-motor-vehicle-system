import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Database, UploadCloud, PlayCircle, RotateCcw, ArrowRight } from 'lucide-react';
import { apiRequest } from '../services/api';

export default function DataMigrationPanel() {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [jobs, setJobs] = useState([]);
  const [queueHealth, setQueueHealth] = useState(null);
  const [sourceFormat, setSourceFormat] = useState('EXCEL');
  const [targetEntity, setTargetEntity] = useState('MACHINES');
  const [file, setFile] = useState(null);
  const [activeJob, setActiveJob] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadJobs = async () => {
    try {
      const res = await apiRequest('/migrations/jobs');
      setJobs(res.jobs || []);
      setQueueHealth(res.queueHealth || null);
    } catch (e) {
      setErr(e.message || 'Unable to load data migration jobs.');
    }
  };

  useEffect(() => {
    loadJobs();
  }, []);

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!file) {
      setErr('Choose an Excel, CSV, JSON, or SQL file first.');
      return;
    }
    setErr('');
    setMsg('');
    const fd = new FormData();
    fd.append('sourceFormat', sourceFormat);
    fd.append('targetEntity', targetEntity);
    fd.append('file', file);
    try {
      const res = await apiRequest('/migrations/jobs', { method: 'POST', body: fd, isFormData: true });
      setActiveJob(res.job);
      setMsg(`Uploaded & validated ${res.job.total_rows} rows (Columns: ${res.detectedColumns.join(', ')})`);
      await loadJobs();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handlePreview = async (jobId) => {
    setErr('');
    try {
      await apiRequest(`/migrations/jobs/${jobId}/map`, { method: 'POST', body: { fieldMapping: {} } });
      const prev = await apiRequest(`/migrations/jobs/${jobId}/preview`, { method: 'POST', body: {} });
      setActiveJob(prev.job);
      setMsg(`Preview ready: ${prev.previewSummary.validRows} valid, ${prev.previewSummary.duplicateRows} duplicates, ${prev.previewSummary.invalidRows} invalid.`);
      await loadJobs();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleApprove = async (jobId) => {
    setErr('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/approve`, { method: 'POST', body: { executeImmediately: true } });
      setActiveJob(res.job);
      setMsg(`Migration executed (${res.job.stage}): ${res.job.imported_count} imported via ${res.queueDispatch.queueEngine}.`);
      await loadJobs();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleRollback = async (jobId) => {
    setErr('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}/rollback`, { method: 'POST', body: {} });
      setActiveJob(res.job);
      setMsg(`Rolled back ${res.rolledBackCount} imported records cleanly.`);
      await loadJobs();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="gbs-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold">
            <Database className="w-5 h-5" />
            <h4>12-Stage Enterprise Data Migration Service (M41)</h4>
          </div>
          {queueHealth && (
            <span className="text-[11px] font-mono px-2.5 py-1 rounded bg-slate-800 text-emerald-300">
              Queue Backend: {queueHealth.engine}
            </span>
          )}
        </div>

        <form onSubmit={handleUpload} className="grid sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="gbs-label">Source Format</label>
            <select value={sourceFormat} onChange={(e) => setSourceFormat(e.target.value)} className="gbs-input">
              <option value="EXCEL">Excel (.xlsx / .xls)</option>
              <option value="CSV">CSV</option>
              <option value="JSON">JSON</option>
              <option value="SQL">SQL Dump</option>
            </select>
          </div>
          <div>
            <label className="gbs-label">Target Entity</label>
            <select value={targetEntity} onChange={(e) => setTargetEntity(e.target.value)} className="gbs-input">
              <option value="MACHINES">Registered Machines (+ Twins)</option>
              <option value="USERS">Staff / Users</option>
              <option value="SPARE_PARTS">Spare Parts</option>
              <option value="SERVICE_HISTORY">Service History</option>
            </select>
          </div>
          <div>
            <label className="gbs-label">Source File</label>
            <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="gbs-input text-xs" />
          </div>
          <button type="submit" className="gbs-btn-primary">
            <UploadCloud className="w-4 h-4" /> Upload &amp; Parse
          </button>
        </form>

        {msg && <div className="p-2.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
        {err && <div className="p-2.5 rounded bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}

        <div className="space-y-2">
          {jobs.map((j) => (
            <div key={j.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-white">{j.original_filename} ({j.source_format} &rarr; {j.target_entity})</div>
                <div className="text-slate-400">Stage: <span className="text-sky-300 font-mono">{j.stage}</span> • Total: {j.total_rows} • Imported: {j.imported_count} • Failed/Skipped: {j.failed_count}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to={`/dashboard/migrations/${j.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-xs">
                  Details <ArrowRight className="w-3 h-3" />
                </Link>
                {j.stage === 'VALIDATED' && (
                  <button onClick={() => handlePreview(j.id)} className="gbs-btn-secondary py-1 px-2.5 text-xs">Dry-Run Preview</button>
                )}
                {j.stage === 'PREVIEW_READY' && (
                  <button onClick={() => handleApprove(j.id)} className="gbs-btn-primary py-1 px-2.5 text-xs">
                    <PlayCircle className="w-3.5 h-3.5" /> Approve &amp; Execute
                  </button>
                )}
                {j.stage === 'COMPLETED_VERIFIED' && (
                  <button onClick={() => handleRollback(j.id)} className="gbs-btn-danger py-1 px-2.5 text-xs">
                    <RotateCcw className="w-3.5 h-3.5" /> Exact Rollback
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {activeJob && <div className="text-[11px] font-mono text-slate-500">Focused Migration Job ID: {activeJob.id}</div>}
      </div>
    </div>
  );
}
