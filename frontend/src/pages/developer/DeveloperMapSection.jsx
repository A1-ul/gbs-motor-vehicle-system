import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { MapPin, Siren, ShieldPlus, Trash2 } from 'lucide-react';
import { apiRequest } from '../../services/api';
import EmptyState from '../../components/EmptyState';

export default function DeveloperMapSection({ locationsData = null, tenants = [], onRefresh, onFeedback, onError }) {
  const pins = locationsData?.pins || [];
  const geofences = locationsData?.geofences || [];
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const [fenceForm, setFenceForm] = useState({ tenantId: '', name: '', centerLatitude: '5.6037', centerLongitude: '-0.1870', radiusMeters: '5000' });

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current) return undefined;
    if (!mapRef.current) {
      mapRef.current = L.map(mapContainerRef.current).setView([7.9465, -1.0232], 3);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(mapRef.current);
    }
    const layer = L.layerGroup().addTo(mapRef.current);
    pins.forEach((loc) => {
      if (loc.latitude !== null && loc.longitude !== null) {
        L.circleMarker([Number(loc.latitude), Number(loc.longitude)], {
          radius: 8,
          color: loc.emergency_flag ? '#ef4444' : '#38bdf8',
          fillColor: loc.emergency_flag ? '#dc2626' : '#0ea5e9',
          fillOpacity: 0.85
        })
          .bindPopup(`<strong>${loc.tenant_name || loc.branch_name}</strong><br/>${loc.city || ''}, ${loc.country || ''}<br/>Status: ${loc.online_status}`)
          .addTo(layer);
      }
    });
    return () => {
      layer.clearLayers();
    };
  }, [pins]);

  const handleCreateGeofence = async (e) => {
    e.preventDefault();
    onError('');
    try {
      const res = await apiRequest('/dev-control/geofences', {
        method: 'POST',
        isDeveloper: true,
        body: {
          tenantId: fenceForm.tenantId,
          name: fenceForm.name,
          centerLatitude: Number(fenceForm.centerLatitude),
          centerLongitude: Number(fenceForm.centerLongitude),
          radiusMeters: Number(fenceForm.radiusMeters),
          alertOnExit: true
        }
      });
      onFeedback(`Geofence "${res.geofence.name}" created cleanly.`);
      setFenceForm((p) => ({ ...p, name: '' }));
      await onRefresh();
    } catch (ex) {
      onError(ex.message);
    }
  };

  const handleDeleteGeofence = async (geofenceId) => {
    onError('');
    try {
      await apiRequest(`/dev-control/geofences/${geofenceId}`, { method: 'DELETE', isDeveloper: true });
      onFeedback('Geofence removed cleanly.');
      await onRefresh();
    } catch (ex) {
      onError(ex.message);
    }
  };

  const handleDispatchEmergency = async (tenantId, tenantName) => {
    onError('');
    try {
      await apiRequest(`/dev-control/locations/${tenantId}/emergency-dispatch`, {
        method: 'POST',
        isDeveloper: true,
        body: { supportTeam: 'GBS Rapid Engineering Response Desk', notes: 'Dispatched from Developer Control Center' }
      });
      onFeedback(`Emergency support dispatched for ${tenantName}.`);
      await onRefresh();
    } catch (ex) {
      onError(ex.message);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <MapPin className="w-4 h-4" />
            <span>Developer-Only Live Tenant GPS Map ({pins.length} Active Pins)</span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            Provider: {locationsData?.mapProvider === 'google_maps' ? 'Google Maps + Leaflet' : 'OpenStreetMap / Leaflet'} (Strictly Hidden from Tenants)
          </span>
        </div>
        <div ref={mapContainerRef} className="w-full h-80 rounded-lg border border-slate-800 z-10" />
        {pins.length === 0 && (
          <EmptyState title="No records available" description="No live tenant GPS heartbeats recorded yet." />
        )}
        {pins.length > 0 && (
          <div className="grid sm:grid-cols-2 gap-2">
            {pins.map((p) => (
              <div key={p.id} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-white">{p.tenant_name || p.branch_name}</div>
                  <div className="text-slate-400 font-mono">{Number(p.latitude).toFixed(4)}, {Number(p.longitude).toFixed(4)} • {p.city}, {p.country}</div>
                </div>
                <button
                  onClick={() => handleDispatchEmergency(p.tenant_id, p.tenant_name || p.branch_name)}
                  className="gbs-btn-danger py-1 px-2 text-[11px]"
                >
                  <Siren className="w-3.5 h-3.5" /> Emergency Dispatch
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <form onSubmit={handleCreateGeofence} className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <ShieldPlus className="w-4 h-4" />
            <span>Create Tenant Geofence</span>
          </div>
          <div className="grid sm:grid-cols-2 gap-2">
            <div className="sm:col-span-2">
              <label className="gbs-label">Target Organization</label>
              <select required value={fenceForm.tenantId} onChange={(e) => setFenceForm((p) => ({ ...p, tenantId: e.target.value }))} className="gbs-input">
                <option value="">Select organization...</option>
                {tenants.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.tenant_code})</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="gbs-label">Perimeter Name</label>
              <input required value={fenceForm.name} onChange={(e) => setFenceForm((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Accra Yard Perimeter" className="gbs-input" />
            </div>
            <div><label className="gbs-label">Latitude</label><input required value={fenceForm.centerLatitude} onChange={(e) => setFenceForm((p) => ({ ...p, centerLatitude: e.target.value }))} className="gbs-input font-mono" /></div>
            <div><label className="gbs-label">Longitude</label><input required value={fenceForm.centerLongitude} onChange={(e) => setFenceForm((p) => ({ ...p, centerLongitude: e.target.value }))} className="gbs-input font-mono" /></div>
            <div className="sm:col-span-2"><label className="gbs-label">Radius (meters)</label><input required type="number" value={fenceForm.radiusMeters} onChange={(e) => setFenceForm((p) => ({ ...p, radiusMeters: e.target.value }))} className="gbs-input font-mono" /></div>
          </div>
          <button type="submit" disabled={tenants.length === 0} className="gbs-btn-primary text-xs">Create Geofence</button>
        </form>

        <div className="gbs-panel p-4 space-y-3">
          <h4 className="font-bold text-white text-sm">Active Geofences ({geofences.length})</h4>
          {geofences.length === 0 ? (
            <EmptyState title="No records available" description="No geofences configured yet." />
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {geofences.map((g) => (
                <div key={g.id} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-white">{g.name}</div>
                    <div className="text-slate-400 font-mono">Radius: {g.radius_meters}m</div>
                  </div>
                  <button onClick={() => handleDeleteGeofence(g.id)} className="gbs-btn-danger py-1 px-2 text-[11px]">
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
