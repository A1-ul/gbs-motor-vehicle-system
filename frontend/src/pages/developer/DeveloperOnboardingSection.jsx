import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  Copy,
  Eye,
  FileCode2,
  Layers,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useListState } from '../../hooks/useListState';
import EmptyState from '../../components/EmptyState';
import DynamicFormRenderer from '../../components/onboarding/DynamicFormRenderer';

export default function DeveloperOnboardingSection({ setMsg, setErr }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const { getParam, setParam } = useListState({
    onbView: 'applications',
    onbStatus: 'ALL',
    onbProduct: 'ALL',
    onbCategory: 'ALL',
    onbSearch: ''
  });

  const subView = getParam('onbView') || 'applications';
  const statusFilter = getParam('onbStatus') || 'ALL';
  const productFilter = getParam('onbProduct') || 'ALL';
  const categoryFilter = getParam('onbCategory') || 'ALL';
  const searchFilter = getParam('onbSearch') || '';

  const [overview, setOverview] = useState(null);
  const [products, setProducts] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [previewBundle, setPreviewBundle] = useState(null);
  const [previewResponses, setPreviewResponses] = useState({});

  // Register New Future GBS Product form
  const [newProd, setNewProd] = useState({
    productCode: '',
    productName: '',
    description: '',
    productCategory: 'ENTERPRISE',
    supportedInstitutionTypes: 'COMPANY,GOVERNMENT_AGENCY',
    onboardingInstructions: ''
  });

  // Create New Versioned Template form
  const [newTpl, setNewTpl] = useState({
    templateName: '',
    gbsProductId: '',
    categoryCode: '',
    submissionInstructions: '',
    fieldKey: 'organization_capacity',
    fieldLabel: 'Organization Operational Capacity',
    fieldType: 'number',
    publishNow: true
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (productFilter !== 'ALL') qs.set('productCode', productFilter);
      if (categoryFilter !== 'ALL') qs.set('categoryCode', categoryFilter);
      if (searchFilter.trim()) qs.set('search', searchFilter.trim());

      const [ovRes, prodRes, tplRes] = await Promise.all([
        apiRequest(`/dev-control/onboarding/overview?${qs.toString()}`, { isDeveloper: true }),
        apiRequest('/dev-control/onboarding/products', { isDeveloper: true }),
        apiRequest('/dev-control/onboarding/templates', { isDeveloper: true })
      ]);
      setOverview(ovRes);
      setProducts(prodRes.products || []);
      setTemplates(tplRes.templates || []);
      if (prodRes.products?.length > 0 && !newTpl.gbsProductId) {
        setNewTpl((p) => ({ ...p, gbsProductId: prodRes.products[0].id }));
      }
    } catch (e) {
      setErr?.(e.message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, productFilter, categoryFilter, searchFilter, setErr, newTpl.gbsProductId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateProduct = async (e) => {
    e.preventDefault();
    setErr?.('');
    setMsg?.('');
    try {
      const types = newProd.supportedInstitutionTypes
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const res = await apiRequest('/dev-control/onboarding/products', {
        method: 'POST',
        isDeveloper: true,
        body: {
          productCode: newProd.productCode,
          productName: newProd.productName,
          description: newProd.description,
          productCategory: newProd.productCategory,
          supportedInstitutionTypes: types.length > 0 ? types : ['COMPANY'],
          onboardingInstructions: newProd.onboardingInstructions
        }
      });
      setMsg?.(`Registered GBS Product ${res.product.product_code} (INACTIVE — create & publish an onboarding template, then activate).`);
      setNewProd({
        productCode: '',
        productName: '',
        description: '',
        productCategory: 'ENTERPRISE',
        supportedInstitutionTypes: 'COMPANY,GOVERNMENT_AGENCY',
        onboardingInstructions: ''
      });
      await loadAll();
    } catch (ex) {
      setErr?.(ex.message);
    }
  };

  const handleToggleProductAvailability = async (prod, nextStatus) => {
    setErr?.('');
    setMsg?.('');
    try {
      await apiRequest(`/dev-control/onboarding/products/${prod.id}/availability`, {
        method: 'POST',
        isDeveloper: true,
        body: { availabilityStatus: nextStatus }
      });
      setMsg?.(`GBS Product ${prod.product_code} availability updated to ${nextStatus}.`);
      await loadAll();
    } catch (ex) {
      setErr?.(ex.message);
    }
  };

  const handleCreateTemplate = async (e) => {
    e.preventDefault();
    setErr?.('');
    setMsg?.('');
    try {
      const res = await apiRequest('/dev-control/onboarding/templates', {
        method: 'POST',
        isDeveloper: true,
        body: {
          templateName: newTpl.templateName,
          gbsProductId: newTpl.gbsProductId,
          categoryCode: newTpl.categoryCode || null,
          submissionInstructions: newTpl.submissionInstructions,
          requiredDocuments: [{ key: 'official_registration', label: 'Official Institutional Registration Certificate', required: true }],
          sections: [
            {
              sectionKey: 'core_product_section',
              title: `${newTpl.templateName} Details`,
              stepOrder: 1,
              fields: [
                {
                  fieldKey: newTpl.fieldKey,
                  label: newTpl.fieldLabel,
                  fieldType: newTpl.fieldType,
                  isRequired: true,
                  fieldOrder: 1
                }
              ]
            }
          ],
          publishNow: Boolean(newTpl.publishNow)
        }
      });
      setMsg?.(`Created onboarding template ${res.template.template_code} (v${res.version.version_number}, ${res.version.status}).`);
      setNewTpl((p) => ({ ...p, templateName: '', submissionInstructions: '' }));
      await loadAll();
    } catch (ex) {
      setErr?.(ex.message);
    }
  };

  const handlePreviewTemplate = async (templateId) => {
    setErr?.('');
    try {
      const res = await apiRequest(`/dev-control/onboarding/templates/${templateId}/preview`, { isDeveloper: true });
      setPreviewBundle(res.bundle);
      setPreviewResponses({});
    } catch (ex) {
      setErr?.(ex.message);
    }
  };

  const handleDuplicateTemplate = async (templateId) => {
    setErr?.('');
    setMsg?.('');
    try {
      const res = await apiRequest(`/dev-control/onboarding/templates/${templateId}/duplicate`, {
        method: 'POST',
        isDeveloper: true,
        body: { publishNow: false }
      });
      setMsg?.(`Duplicated template as ${res.template.template_code} (DRAFT).`);
      await loadAll();
    } catch (ex) {
      setErr?.(ex.message);
    }
  };

  const handleRollbackTemplate = async (templateId, targetVersionId, versionNumber) => {
    setErr?.('');
    setMsg?.('');
    try {
      await apiRequest(`/dev-control/onboarding/templates/${templateId}/rollback`, {
        method: 'POST',
        isDeveloper: true,
        body: { targetVersionId }
      });
      setMsg?.(`Rolled back active template version cleanly to v${versionNumber}.`);
      await loadAll();
    } catch (ex) {
      setErr?.(ex.message);
    }
  };

  const kpis = overview?.kpis || {};
  const kpiCards = [
    { label: 'Total Applications', val: kpis.total_applications ?? 0, filter: 'ALL', color: 'text-white' },
    { label: 'New / Submitted', val: kpis.new_applications ?? 0, filter: 'SUBMITTED', color: 'text-sky-300' },
    { label: 'Under Review', val: kpis.under_review ?? 0, filter: 'UNDER_REVIEW', color: 'text-indigo-300' },
    { label: 'Corrections Needed', val: kpis.correction_required ?? 0, filter: 'CORRECTION_REQUIRED', color: 'text-amber-300' },
    { label: 'Approved', val: kpis.approved ?? 0, filter: 'APPROVED', color: 'text-emerald-300' },
    { label: 'Payment Pending', val: kpis.pending_payments ?? 0, filter: 'PAYMENT_PENDING', color: 'text-orange-300' },
    { label: 'Payment Confirmed', val: kpis.confirmed_payments ?? 0, filter: 'PAYMENT_CONFIRMED', color: 'text-teal-300' },
    { label: 'Active Tenants', val: kpis.active_tenants ?? 0, filter: 'ACTIVE', color: 'text-emerald-400' }
  ];

  return (
    <div className="space-y-5 text-xs">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'applications', label: 'Institutional Applications & Analytics', icon: Layers },
            { id: 'products', label: `GBS Product Registry (${products.length})`, icon: PackagePlus },
            { id: 'templates', label: `Form Template Studio (${templates.length})`, icon: FileCode2 }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setParam('onbView', tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-bold transition ${
                  active
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {tab.label}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={loadAll} disabled={loading} className="gbs-btn-secondary py-1.5 text-xs">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Sync UIOE DB
        </button>
      </div>

      {/* SUB-VIEW 1: APPLICATIONS & ANALYTICS */}
      {subView === 'applications' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {kpiCards.map((c) => (
              <button
                key={c.label}
                type="button"
                onClick={() => setParam('onbStatus', c.filter)}
                className={`gbs-panel p-3.5 text-left transition hover:border-sky-500/50 ${
                  statusFilter === c.filter ? 'border-sky-400 bg-sky-500/10' : ''
                }`}
              >
                <div className="text-slate-400">{c.label}</div>
                <div className={`text-xl font-extrabold mt-1 ${c.color}`}>{c.val}</div>
              </button>
            ))}
          </div>

          {/* Filters */}
          <div className="gbs-panel p-4 grid sm:grid-cols-4 gap-3">
            <div>
              <label className="gbs-label">Search Reference / Name / Email</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  value={searchFilter}
                  onChange={(e) => setParam('onbSearch', e.target.value)}
                  placeholder="GBS-ONB-..."
                  className="gbs-input pl-8 py-1.5"
                />
              </div>
            </div>
            <div>
              <label className="gbs-label">Status</label>
              <select value={statusFilter} onChange={(e) => setParam('onbStatus', e.target.value)} className="gbs-input py-1.5">
                <option value="ALL">All Statuses</option>
                {['DRAFT', 'IN_PROGRESS', 'SUBMITTED', 'UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'CORRECTION_REQUIRED', 'RESUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PAYMENT_PENDING', 'PAYMENT_VERIFICATION', 'PAYMENT_CONFIRMED', 'PROVISIONING', 'ACTIVE', 'SUSPENDED', 'CANCELLED'].map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="gbs-label">GBS Product</label>
              <select value={productFilter} onChange={(e) => setParam('onbProduct', e.target.value)} className="gbs-input py-1.5">
                <option value="ALL">All GBS Products</option>
                {products.map((p) => (
                  <option key={p.product_code} value={p.product_code}>{p.product_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="gbs-label">Institution Category</label>
              <select value={categoryFilter} onChange={(e) => setParam('onbCategory', e.target.value)} className="gbs-input py-1.5">
                <option value="ALL">All Categories</option>
                {(overview?.groupedByCategory || []).map((c) => (
                  <option key={c.category_code} value={c.category_code}>{c.display_name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Applications Table */}
          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm">
              Institutional Onboarding Applications ({overview?.applications?.length || 0})
            </h3>
            {(!overview?.applications || overview.applications.length === 0) ? (
              <EmptyState title="No onboarding applications match current filters" description="Applications submitted through the Universal Institutional Onboarding Portal appear here immediately." />
            ) : (
              <div className="space-y-2">
                {overview.applications.map((app) => (
                  <div key={app.id} className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sky-300">{app.reference_number}</span>
                        <span className="font-bold text-white">{app.institution_name}</span>
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">{app.category_code}</span>
                        <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-200 text-[10px] font-bold">{app.status}</span>
                        {app.is_additional_product_request && (
                          <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-200 text-[10px] font-bold">ADD-ON PRODUCT</span>
                        )}
                      </div>
                      <div className="text-slate-400">
                        Product: <strong className="text-slate-200">{app.product_name}</strong> · Email: {app.applicant_email} · Docs: {app.document_count} · Completion: {app.completion_percent}% · Plan: {app.selected_billing_cycle}
                      </div>
                    </div>
                    <Link
                      to={`/gbs-dev-portal/onboarding/${app.id}`}
                      state={{ from: currentUrl }}
                      className="gbs-btn-primary py-1.5 px-3 text-xs shrink-0"
                    >
                      Inspect &amp; Review <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Analytics Breakdown */}
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="gbs-panel p-4 space-y-2">
              <h4 className="font-bold text-white">Applications Grouped by GBS Product</h4>
              {(overview?.groupedByProduct || []).map((g) => (
                <div key={g.product_code} className="flex justify-between py-1 border-b border-slate-800/70">
                  <span className="text-slate-300">{g.product_name}</span>
                  <span className="font-mono text-sky-300">{g.total_applications} total ({g.active_count} active)</span>
                </div>
              ))}
            </div>
            <div className="gbs-panel p-4 space-y-2">
              <h4 className="font-bold text-white">Applications Grouped by Institution Category</h4>
              {(overview?.groupedByCategory || []).map((g) => (
                <div key={g.category_code} className="flex justify-between py-1 border-b border-slate-800/70">
                  <span className="text-slate-300">{g.display_name}</span>
                  <span className="font-mono text-emerald-300">{g.total_applications} total ({g.active_count} active)</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: GBS PRODUCT REGISTRY MANAGER */}
      {subView === 'products' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateProduct} className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2">
              <PackagePlus className="w-4 h-4 text-sky-400" /> Register New Future GBS Product (Zero Code Rebuild)
            </h3>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="gbs-label">Product Code *</label>
                <input required value={newProd.productCode} onChange={(e) => setNewProd((p) => ({ ...p, productCode: e.target.value }))} placeholder="e.g. GBS_AGRICULTURE" className="gbs-input font-mono" />
              </div>
              <div>
                <label className="gbs-label">Product Name *</label>
                <input required value={newProd.productName} onChange={(e) => setNewProd((p) => ({ ...p, productName: e.target.value }))} placeholder="GBS Smart Agriculture System" className="gbs-input" />
              </div>
              <div>
                <label className="gbs-label">Category *</label>
                <input required value={newProd.productCategory} onChange={(e) => setNewProd((p) => ({ ...p, productCategory: e.target.value }))} className="gbs-input" />
              </div>
              <div className="sm:col-span-2">
                <label className="gbs-label">Description *</label>
                <input required value={newProd.description} onChange={(e) => setNewProd((p) => ({ ...p, description: e.target.value }))} className="gbs-input" />
              </div>
              <div>
                <label className="gbs-label">Compatible Categories (comma-separated)</label>
                <input value={newProd.supportedInstitutionTypes} onChange={(e) => setNewProd((p) => ({ ...p, supportedInstitutionTypes: e.target.value }))} className="gbs-input font-mono" />
              </div>
            </div>
            <button type="submit" className="gbs-btn-primary text-xs">
              <Plus className="w-3.5 h-3.5" /> Register Product in Central Registry
            </button>
          </form>

          <div className="grid md:grid-cols-2 gap-3">
            {products.map((prod) => (
              <div key={prod.id} className="gbs-panel p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-sky-400 font-bold">{prod.product_code} · v{prod.current_version}</div>
                    <div className="font-bold text-white text-sm">{prod.product_name}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                    prod.availability_status === 'ACTIVE' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                  }`}>
                    {prod.availability_status}
                  </span>
                </div>
                <p className="text-slate-400">{prod.description}</p>
                <div className="text-[11px] text-slate-300">
                  Templates: <strong>{prod.published_template_count}</strong> · Apps: <strong>{prod.total_applications}</strong> · Connected Tenants: <strong>{prod.active_connections}</strong>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {prod.availability_status !== 'ACTIVE' ? (
                    <button type="button" onClick={() => handleToggleProductAvailability(prod, 'ACTIVE')} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                      Activate for Public Registration
                    </button>
                  ) : (
                    <button type="button" onClick={() => handleToggleProductAvailability(prod, 'INACTIVE')} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                      Deactivate
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-VIEW 3: VERSIONED FORM TEMPLATE STUDIO */}
      {subView === 'templates' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateTemplate} className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-sky-400" /> Create Versioned Onboarding Form Template
            </h3>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="gbs-label">Template Name *</label>
                <input required value={newTpl.templateName} onChange={(e) => setNewTpl((p) => ({ ...p, templateName: e.target.value }))} placeholder="e.g. GBS Agriculture Custom Form" className="gbs-input" />
              </div>
              <div>
                <label className="gbs-label">Target GBS Product *</label>
                <select value={newTpl.gbsProductId} onChange={(e) => setNewTpl((p) => ({ ...p, gbsProductId: e.target.value }))} className="gbs-input">
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.product_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="gbs-label">Category Override (optional)</label>
                <input value={newTpl.categoryCode} onChange={(e) => setNewTpl((p) => ({ ...p, categoryCode: e.target.value }))} placeholder="e.g. SCHOOL / HOSPITAL" className="gbs-input font-mono" />
              </div>
              <div>
                <label className="gbs-label">Primary Field Key *</label>
                <input required value={newTpl.fieldKey} onChange={(e) => setNewTpl((p) => ({ ...p, fieldKey: e.target.value }))} className="gbs-input font-mono" />
              </div>
              <div>
                <label className="gbs-label">Primary Field Label *</label>
                <input required value={newTpl.fieldLabel} onChange={(e) => setNewTpl((p) => ({ ...p, fieldLabel: e.target.value }))} className="gbs-input" />
              </div>
              <div>
                <label className="gbs-label">Field Type</label>
                <select value={newTpl.fieldType} onChange={(e) => setNewTpl((p) => ({ ...p, fieldType: e.target.value }))} className="gbs-input">
                  {['text', 'long_text', 'email', 'phone', 'date', 'dropdown', 'multi_select', 'radio', 'checkbox', 'number', 'country', 'location', 'file_upload', 'url', 'repeatable_group'].map((ft) => (
                    <option key={ft} value={ft}>{ft}</option>
                  ))}
                </select>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-slate-300">
              <input type="checkbox" checked={newTpl.publishNow} onChange={(e) => setNewTpl((p) => ({ ...p, publishNow: e.target.checked }))} />
              <span>Publish v1 immediately</span>
            </label>
            <div>
              <button type="submit" className="gbs-btn-primary text-xs">
                <Plus className="w-3.5 h-3.5" /> Create Template Version 1
              </button>
            </div>
          </form>

          {previewBundle && (
            <div className="gbs-panel p-5 border-sky-500/40 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sky-300 font-bold">Live Applicant Experience Preview: {previewBundle.templateName} (v{previewBundle.versionNumber})</div>
                  <div className="text-slate-400">{previewBundle.submissionInstructions}</div>
                </div>
                <button type="button" onClick={() => setPreviewBundle(null)} className="gbs-btn-secondary py-1 px-2.5 text-xs">Close Preview</button>
              </div>
              <DynamicFormRenderer
                sections={previewBundle.sections}
                fields={previewBundle.fields}
                conditionalRules={previewBundle.conditionalRules}
                responses={previewResponses}
                onChange={setPreviewResponses}
              />
            </div>
          )}

          <div className="space-y-3">
            {templates.map((tpl) => (
              <div key={tpl.id} className="gbs-panel p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-sky-400 font-bold">{tpl.template_code} · Active v{tpl.active_version_number || '—'}</div>
                    <div className="font-bold text-white text-sm">{tpl.template_name}</div>
                    <div className="text-slate-400">Product: {tpl.product_name} {tpl.category_code ? `· Category: ${tpl.category_code}` : ''}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => handlePreviewTemplate(tpl.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                      <Eye className="w-3.5 h-3.5" /> Preview Applicant Form
                    </button>
                    <button type="button" onClick={() => handleDuplicateTemplate(tpl.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                      <Copy className="w-3.5 h-3.5" /> Duplicate
                    </button>
                  </div>
                </div>

                {Array.isArray(tpl.versions) && tpl.versions.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-800/80">
                    {tpl.versions.map((v) => {
                      const isActive = v.id === tpl.active_version_id;
                      return (
                        <div key={v.id} className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 flex items-center gap-2 text-[11px]">
                          <span className="font-mono font-bold text-white">v{v.versionNumber}</span>
                          <span className={v.status === 'PUBLISHED' ? 'text-emerald-300' : 'text-amber-300'}>{v.status}</span>
                          <span className="text-slate-400">({v.fieldCount} fields)</span>
                          {!isActive && v.status === 'PUBLISHED' && (
                            <button
                              type="button"
                              onClick={() => handleRollbackTemplate(tpl.id, v.id, v.versionNumber)}
                              className="text-sky-300 hover:underline inline-flex items-center gap-0.5"
                            >
                              <RotateCcw className="w-3 h-3" /> Rollback
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
