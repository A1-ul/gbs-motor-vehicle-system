import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogIn, Building2, Play, ShieldCheck, Cpu } from 'lucide-react';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';

const ROLE_OPTIONS = Object.entries(ROLE_META);

export default function MainLoginPage() {
  const { login, launchDemoSandbox, loading } = useAuth();
  const navigate = useNavigate();

  const [roleCode, setRoleCode] = useState('ENGINEER');
  const [tenantCode, setTenantCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');

  const roleMeta = ROLE_META[roleCode] || ROLE_META.ENGINEER;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await login({ tenantCode, roleCode, email, password });
      navigate(ROLE_ROUTE_MAP[res.user.roleCode] || '/');
    } catch (error) {
      setErr(error.message);
    }
  };

  const handleLaunchDemo = async () => {
    setErr('');
    try {
      const { user } = await launchDemoSandbox();
      navigate(ROLE_ROUTE_MAP[user.roleCode] || '/dashboard/engineer');
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 grid lg:grid-cols-2">
      {/* Left Real-Life Photographic Showcase */}
      <div className="relative hidden lg:block">
        <img src={roleMeta.image} alt={roleMeta.label} className="w-full h-full object-cover transition-all duration-300" />
        <div className="absolute inset-0 bg-gradient-to-t from-gbs-950 via-gbs-950/65 to-gbs-950/20 flex flex-col justify-between p-10">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-xs uppercase tracking-widest">
            <Cpu className="w-4 h-4" />
            <span>GBS COMPANY OF MANAGEMENT SYSTEMS</span>
          </div>
          <div className="space-y-3">
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-sky-500/20 text-sky-300 border border-sky-500/40 inline-block">
              Selected Role: {roleMeta.badge}
            </span>
            <h1 className="text-3xl font-extrabold text-white">GBS UIMDES Main Sign-In Portal</h1>
            <p className="text-sm text-slate-300 max-w-lg leading-relaxed">
              Sign in to your Developer-approved live production organization with strict role verification, or launch the isolated Demo Learning Environment to explore all 6 roles safely.
            </p>
          </div>
        </div>
      </div>

      {/* Right Unified Main Login Form */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-5">
          <div className="flex items-center justify-between">
            <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline">
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Public Portal
            </Link>
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5" /> Live Production Auth
            </span>
          </div>

          <div className="gbs-panel overflow-hidden lg:hidden">
            <img src={roleMeta.image} alt={roleMeta.label} className="w-full h-36 object-cover" />
          </div>

          <div className="gbs-panel p-6 space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-white">Sign In to GBS UIMDES</h2>
              <p className="text-xs text-slate-400 mt-1">Select your approved organization role and enter your credentials.</p>
            </div>

            {err && (
              <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="gbs-label">Organization Role</label>
                <select
                  aria-label="Organization Role"
                  value={roleCode}
                  onChange={(e) => setRoleCode(e.target.value)}
                  className="gbs-input"
                >
                  {ROLE_OPTIONS.map(([code, meta]) => (
                    <option key={code} value={code}>{meta.label}</option>
                  ))}
                </select>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {ROLE_OPTIONS.map(([code, meta]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setRoleCode(code)}
                      className={`px-2 py-1 rounded text-[10px] font-bold border transition ${
                        roleCode === code
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {meta.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="gbs-label">Organization Tenant Code</label>
                <input
                  required
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value)}
                  placeholder="e.g. GBS-ACM-0001"
                  className="gbs-input font-mono"
                />
              </div>

              <div>
                <label className="gbs-label">Work Email Address</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organization.com"
                  className="gbs-input"
                />
              </div>

              <div>
                <label className="gbs-label">Password</label>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="gbs-input"
                />
              </div>

              <button type="submit" disabled={loading} className="gbs-btn-primary w-full py-2.5">
                <LogIn className="w-4 h-4" />
                <span>{loading ? 'Authenticating...' : `Sign In as ${roleMeta.shortLabel}`}</span>
              </button>
            </form>

            <div className="space-y-2.5 pt-3 border-t border-slate-800 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                <span>New staff member?</span>
                <Link to={`/signup/${roleCode}`} className="text-sky-400 hover:underline font-semibold">
                  Register as {roleMeta.shortLabel}
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Link to="/register-institution" className="gbs-btn-secondary py-2 text-[11px] justify-center">
                  <Building2 className="w-3.5 h-3.5" /> Register Company
                </Link>
                <button type="button" onClick={handleLaunchDemo} disabled={loading} className="gbs-btn-secondary py-2 text-[11px] justify-center border-emerald-500/40 text-emerald-300">
                  <Play className="w-3.5 h-3.5" /> Try Live Demo
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
