import React, { useCallback, useEffect, useState } from 'react';
import { Building2, IdCard, Download, Upload, CheckCircle2, UserCheck, X, Image as ImageIcon } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../services/api';
import { useAuth } from '../context/AuthContext';

export function MyStaffIdModal({ open, onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    apiRequest('/users/staff-ids/me')
      .then(setData)
      .catch((e) => setErr(e.message || 'Unable to load your staff ID card.'));
  }, [open]);

  if (!open) return null;

  const card = data?.card;
  const branding = data?.branding;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div
        className="w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--gbs-surface)', borderColor: 'var(--gbs-border)', color: 'var(--gbs-text)' }}
      >
        <div className="px-5 py-3.5 bg-[#580712] text-white flex items-center justify-between gap-2 border-b-2 border-[#D49A2A]">
          <div className="flex items-center gap-2">
            {branding?.logoUrl && (
              <img src={branding.logoUrl} alt={branding.organizationName} className="w-7 h-7 rounded-full object-cover border border-[#F3CB6E]" />
            )}
            <div>
              <div className="font-extrabold text-sm">{branding?.organizationName || 'GBS Organization'}</div>
              <div className="text-[10px] text-[#FCE8B2] uppercase tracking-wider">Official Staff Digital ID</div>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close Staff ID Modal" className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 text-xs space-y-4">
          {err && <div className="p-2.5 rounded bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-200">{err}</div>}
          {!card ? (
            <div className="py-6 text-center opacity-80">
              No staff ID card has been issued for your account yet. Ask your Organization Administrator to issue one.
            </div>
          ) : (
            <>
              <div className="flex items-center gap-4">
                {card.photo_data_url ? (
                  <img src={card.photo_data_url} alt={card.full_name} className="w-20 h-24 rounded-xl object-cover border-2 border-[#D49A2A]" />
                ) : (
                  <div className="w-20 h-24 rounded-xl border-2 border-[#D49A2A] flex items-center justify-center bg-[#580712]/10">
                    <UserCheck className="w-7 h-7 text-[#8B1422] dark:text-[#F3CB6E]" />
                  </div>
                )}
                <div className="space-y-1">
                  <div className="font-extrabold text-base">{card.full_name}</div>
                  <div className="font-bold text-[#8B1422] dark:text-[#F3CB6E]">{card.card_title}</div>
                  <div className="font-mono font-bold">ID: {card.staff_id_number}</div>
                  <div className="opacity-80">Role: {card.role_display_name}</div>
                  <div className="opacity-80">Dept: {card.department_label}</div>
                </div>
              </div>
              <div className="p-2.5 rounded-lg border font-mono text-[10px] break-all" style={{ borderColor: 'var(--gbs-border)' }}>
                Verification Hash: {card.qr_verification_hash}
              </div>
              <button
                type="button"
                onClick={() => downloadProtectedFile('/users/staff-ids/me/pdf', `${card.staff_id_number}.pdf`)}
                className="gbs-btn-primary w-full py-2"
              >
                <Download className="w-4 h-4" /> Download Printable ID Card (PDF)
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function StaffIdAndBrandingPanel({ users = [] }) {
  const { refreshProfile } = useAuth();
  const [branding, setBranding] = useState(null);
  const [orgName, setOrgName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [cards, setCards] = useState([]);

  const [selectedUserId, setSelectedUserId] = useState('');
  const [cardTitle, setCardTitle] = useState('AUTHORIZED WORKSHOP STAFF');
  const [departmentLabel, setDepartmentLabel] = useState('Diagnostics & Engineering');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [loginBgPolicy, setLoginBgPolicy] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [bRes, cRes, pRes] = await Promise.all([
        apiRequest('/tenants/me/branding'),
        apiRequest('/users/staff-ids').catch(() => ({ cards: [] })),
        apiRequest('/login-background/tenant/policy').catch(() => null)
      ]);
      if (bRes?.branding) {
        setBranding(bRes.branding);
        setOrgName(bRes.branding.organizationName || '');
        setLogoUrl(bRes.branding.logoUrl || '');
      }
      setCards(cRes.cards || []);
      if (pRes?.policy) {
        setLoginBgPolicy(pRes.policy);
      }
      if (users.length > 0 && !selectedUserId) {
        setSelectedUserId(users[0].id);
      }
    } catch (e) {
      setErr(e.message || 'Unable to load branding and staff IDs.');
    }
  }, [users, selectedUserId]);

  const handleToggleLoginBgPolicy = async (field) => {
    if (!loginBgPolicy) return;
    setErr('');
    setMsg('');
    try {
      const payload = {
        [field]: !loginBgPolicy[field]
      };
      const res = await apiRequest('/login-background/tenant/policy', {
        method: 'PUT',
        body: payload
      });
      setLoginBgPolicy(res.data?.policy || res.policy || loginBgPolicy);
      setMsg('Organization personalised login background policy updated successfully.');
    } catch (e) {
      setErr(e.message || 'Unable to update organization login background policy.');
    }
  };

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleFileUpload = (file, setter) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setter(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveBranding = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiRequest('/tenants/me/branding', {
        method: 'PUT',
        body: {
          organizationName: orgName.trim(),
          logoUrl: logoUrl || null
        }
      });
      await refreshProfile();
      setMsg('Organization name and logo updated across dashboards and official PDF documents.');
      await loadAll();
    } catch (e2) {
      setErr(e2.message || 'Failed to save organization branding.');
    }
  };

  const handleIssueIdCard = async (e) => {
    e.preventDefault();
    if (!selectedUserId) {
      setErr('Select a staff user first.');
      return;
    }
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/users/staff-ids/${encodeURIComponent(selectedUserId)}`, {
        method: 'POST',
        body: {
          cardTitle: cardTitle.trim(),
          departmentLabel: departmentLabel.trim(),
          photoDataUrl: photoDataUrl || null
        }
      });
      setMsg(`Issued Staff ID ${res.card.staff_id_number} for ${res.card.full_name}.`);
      setPhotoDataUrl('');
      await loadAll();
    } catch (e2) {
      setErr(e2.message || 'Failed to issue staff ID card.');
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-200">{err}</div>}

      {/* 1. Custom Organization Name & Logo Settings */}
      <form onSubmit={handleSaveBranding} className="gbs-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-extrabold text-sm">
            <Building2 className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
            <span>Organization Custom Name &amp; Official Logo Branding</span>
          </div>
          {branding?.logoUrl && (
            <div className="flex items-center gap-2 px-3 py-1 rounded-full border" style={{ borderColor: 'var(--gbs-border)' }}>
              <img src={branding.logoUrl} alt={branding.organizationName} className="w-6 h-6 rounded-full object-cover" />
              <span className="font-bold">{branding.organizationName}</span>
            </div>
          )}
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className="gbs-label">Exact Institution / Organization Name</label>
            <input
              required
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="Enter preferred organization name"
              className="gbs-input"
            />
          </div>
          <div>
            <label className="gbs-label">Organization Logo (Upload PNG/JPEG or Image URL)</label>
            <div className="flex gap-2 items-center">
              <input
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://... or upload logo image"
                className="gbs-input flex-1"
              />
              <label className="gbs-btn-secondary py-2 px-3 cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" /> Upload
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => handleFileUpload(e.target.files?.[0], setLogoUrl)}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>

        <button type="submit" className="gbs-btn-primary py-2 px-4">
          <CheckCircle2 className="w-4 h-4" /> Save Organization Branding Across Dashboards &amp; Documents
        </button>
      </form>

      {/* 1B. Organization Personalised Login Background Policy (Command 11 Section 14) */}
      {loginBgPolicy && (
        <div className="gbs-panel p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-extrabold text-sm">
              <ImageIcon className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>Personalised Staff Login Background Policy</span>
            </div>
            <span className="font-mono text-[11px] opacity-80">
              {loginBgPolicy.stats?.usersWithUploadedPhoto || 0} / {loginBgPolicy.stats?.totalActiveUsers || 0} Staff Photos Uploaded
            </span>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl border flex items-center justify-between gap-3" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <div>
                <div className="font-bold">Allow Personalised Login Backgrounds</div>
                <div className="text-[11px] opacity-80">Display each user’s own uploaded profile photo on their login screen.</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(loginBgPolicy.personalisedLoginBgPolicyEnabled)}
                aria-label="Allow Personalised Login Backgrounds"
                onClick={() => handleToggleLoginBgPolicy('personalisedLoginBgPolicyEnabled')}
                className={`w-10 h-5 rounded-full p-0.5 transition shrink-0 ${
                  loginBgPolicy.personalisedLoginBgPolicyEnabled ? 'bg-[#D49A2A]' : 'bg-slate-400/50'
                }`}
              >
                <span className={`block w-4 h-4 rounded-full bg-white shadow transform transition ${loginBgPolicy.personalisedLoginBgPolicyEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>

            <div className="p-3 rounded-xl border flex items-center justify-between gap-3" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <div>
                <div className="font-bold">Require Staff Official Profile Photos</div>
                <div className="text-[11px] opacity-80">Flag staff accounts without an official profile photograph for onboarding completion.</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(loginBgPolicy.requireProfilePhotoForStaff)}
                aria-label="Require Staff Official Profile Photos"
                onClick={() => handleToggleLoginBgPolicy('requireProfilePhotoForStaff')}
                className={`w-10 h-5 rounded-full p-0.5 transition shrink-0 ${
                  loginBgPolicy.requireProfilePhotoForStaff ? 'bg-[#D49A2A]' : 'bg-slate-400/50'
                }`}
              >
                <span className={`block w-4 h-4 rounded-full bg-white shadow transform transition ${loginBgPolicy.requireProfilePhotoForStaff ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Staff Digital ID Card Preparation & Issuance */}
      <div className="grid lg:grid-cols-2 gap-5">
        <form onSubmit={handleIssueIdCard} className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2 font-extrabold text-sm">
            <IdCard className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
            <span>Prepare &amp; Issue Staff Digital ID Card</span>
          </div>

          <div>
            <label className="gbs-label">Select Organization User</label>
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="gbs-input"
            >
              <option value="">Choose staff member...</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} ({u.role_code}) — {u.email}
                </option>
              ))}
            </select>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="gbs-label">Card Designation Title</label>
              <input value={cardTitle} onChange={(e) => setCardTitle(e.target.value)} className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Department</label>
              <input value={departmentLabel} onChange={(e) => setDepartmentLabel(e.target.value)} className="gbs-input" />
            </div>
          </div>

          <div>
            <label className="gbs-label">Staff Passport / Portrait Photo (Optional)</label>
            <label className="gbs-btn-secondary py-2 px-3 cursor-pointer inline-flex">
              <Upload className="w-3.5 h-3.5" /> Select Portrait Image
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handleFileUpload(e.target.files?.[0], setPhotoDataUrl)}
                className="hidden"
              />
            </label>
          </div>

          <button type="submit" className="gbs-btn-primary py-2 px-4">
            Generate Official Staff ID Card
          </button>
        </form>

        <div className="gbs-panel p-4 space-y-3">
          <div className="font-extrabold text-sm">Issued Organization Staff ID Cards ({cards.length})</div>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {cards.length === 0 ? (
              <div className="opacity-70 py-6 text-center">No staff ID cards issued yet.</div>
            ) : (
              cards.map((c) => (
                <div key={c.id} className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                  <div className="flex items-center gap-3">
                    {c.photo_data_url ? (
                      <img src={c.photo_data_url} alt={c.full_name} className="w-10 h-12 rounded-lg object-cover border border-[#D49A2A]" />
                    ) : (
                      <div className="w-10 h-12 rounded-lg border border-[#D49A2A] flex items-center justify-center">
                        <IdCard className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
                      </div>
                    )}
                    <div>
                      <div className="font-bold">{c.full_name} <span className="font-mono text-[11px] text-[#8B1422] dark:text-[#F3CB6E]">({c.staff_id_number})</span></div>
                      <div className="text-[11px] opacity-80">{c.card_title} · {c.department_label}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadProtectedFile(`/users/staff-ids/${c.user_id}/pdf`, `${c.staff_id_number}.pdf`)}
                    className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
                  >
                    <Download className="w-3 h-3" /> PDF
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
