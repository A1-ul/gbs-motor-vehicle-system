import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Box, AlertCircle, Lock, Unlock, Wrench } from 'lucide-react';
import { apiRequest } from '../services/api';

export default function Machine3DViewer({ machineId }) {
  const mountRef = useRef(null);
  const [explodePct, setExplodePct] = useState(35);
  const [modelData, setModelData] = useState(null);
  const [selectedComp, setSelectedComp] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');

  useEffect(() => {
    if (!machineId) return;
    setLoading(true);
    setLoadErr('');
    apiRequest(`/anatomy/machines/${machineId}/3d-model`)
      .then((res) => {
        setModelData(res);
        if (res?.components?.[0]) setSelectedComp(res.components[0]);
      })
      .catch((e) => {
        setModelData(null);
        setLoadErr(e.message || 'Unable to load 3D digital twin geometry.');
      })
      .finally(() => setLoading(false));
  }, [machineId]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || !modelData?.components) return;

    const width = container.clientWidth || 640;
    const height = 340;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#060d1f');

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(4.5, 3.2, 5.5);
    camera.lookAt(0, 0, 0);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      return undefined;
    }
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    scene.add(new THREE.GridHelper(10, 14, 0x1e3a8a, 0x0f172a));
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dirLight = new THREE.DirectionalLight(0x38bdf8, 1.2);
    dirLight.position.set(5, 8, 5);
    scene.add(dirLight);

    const group = new THREE.Group();
    scene.add(group);

    const activeFaultIds = new Set(modelData.digitalTwin?.activeFaultComponentIds || []);
    const factor = explodePct / 100;

    modelData.components.forEach((c, idx) => {
      const basePos = Array.isArray(c.position) ? c.position : [idx - 1, 0, 0];
      const expPos = Array.isArray(c.explodedPosition) ? c.explodedPosition : [basePos[0] * 1.4, basePos[1] + 1, basePos[2]];
      const isFaulty = activeFaultIds.has(c.id) || c.isFaultHighlighted;
      const isSelected = selectedComp?.id === c.id;

      const geo = new THREE.BoxGeometry(0.85, 0.65, 0.85);
      const mat = new THREE.MeshStandardMaterial({
        color: isFaulty ? 0xef4444 : (isSelected ? 0x38bdf8 : 0x10b981),
        roughness: 0.35,
        metalness: 0.45
      });
      const mesh = new THREE.Mesh(geo, mat);
      const ix = basePos[0] + (expPos[0] - basePos[0]) * factor;
      const iy = basePos[1] + (expPos[1] - basePos[1]) * factor;
      const iz = basePos[2] + (expPos[2] - basePos[2]) * factor;
      mesh.position.set(ix * 0.25 + (idx - 1) * 1.05, Math.abs(iy) * 0.25 + 0.5, iz * 0.25);
      group.add(mesh);

      const edges = new THREE.EdgesGeometry(geo);
      const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: isSelected ? 0xffffff : 0x0f172a }));
      line.position.copy(mesh.position);
      group.add(line);
    });

    let isDragging = false;
    let prevX = 0;
    const onDown = (e) => {
      isDragging = true;
      prevX = e.clientX || (e.touches?.[0]?.clientX ?? 0);
    };
    const onMove = (e) => {
      if (!isDragging) return;
      const cx = e.clientX || (e.touches?.[0]?.clientX ?? 0);
      group.rotation.y += (cx - prevX) * 0.01;
      prevX = cx;
    };
    const onUp = () => {
      isDragging = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener('mousedown', onDown);
    dom.addEventListener('touchstart', onDown, { passive: true });
    window.addEventListener('mousemove', onMove);
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchend', onUp);

    let frameId;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      if (!isDragging) group.rotation.y += 0.0025;
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      dom.removeEventListener('mousedown', onDown);
      dom.removeEventListener('touchstart', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchend', onUp);
      renderer.dispose();
    };
  }, [modelData, explodePct, selectedComp]);

  if (!machineId) {
    return <div className="gbs-panel p-6 text-sm text-slate-400">Select a machine to inspect its 3D Exploded Digital Twin &amp; MAAIE Anatomy.</div>;
  }

  const combinedSequences = [
    ...(modelData?.sequences?.disassembly || []),
    ...(modelData?.sequences?.assembly || [])
  ];

  return (
    <div className="space-y-4">
      <div className="gbs-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <Box className="w-5 h-5 text-sky-400" />
            <h3 className="font-bold text-white">MAAIE Interactive 3D Exploded Digital Twin</h3>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="text-slate-400">Exploded Expansion: {explodePct}%</span>
            <input
              type="range"
              min="0"
              max="100"
              value={explodePct}
              onChange={(e) => setExplodePct(Number(e.target.value))}
              className="accent-sky-400"
            />
          </div>
        </div>

        <div ref={mountRef} className="w-full h-[340px] rounded-lg border border-slate-800 bg-slate-950 overflow-hidden" />
        <p className="text-[11px] text-slate-400 mt-2">
          Drag 3D viewport to orbit. Red blocks = Active Confirmed Fault Components synced from Digital Twin; Cyan = Selected; Emerald = Healthy.
        </p>

        {modelData?.components && (
          <div className="mt-4 flex flex-wrap gap-2">
            {modelData.components.map((c) => {
              const faulty = (modelData.digitalTwin?.activeFaultComponentIds || []).includes(c.id) || c.isFaultHighlighted;
              const selected = selectedComp?.id === c.id;
              return (
                <button
                  key={c.id}
                  onClick={() => setSelectedComp(c)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    faulty
                      ? 'bg-red-500/20 border-red-500/60 text-red-200'
                      : selected
                      ? 'bg-sky-500/25 border-sky-400 text-white'
                      : 'bg-slate-800/80 border-slate-700 text-slate-300'
                  }`}
                >
                  {c.component_code}: {c.name}
                </button>
              );
            })}
          </div>
        )}

        {selectedComp && (
          <div className="mt-4 p-3 rounded-lg bg-slate-950/90 border border-slate-800 grid sm:grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-slate-400">OEM Part Number &amp; Classification</div>
              <div className="text-white font-semibold mt-0.5">{selectedComp.oem_part_number || 'Disclosed OEM Reference'} ({selectedComp.part_classification})</div>
              <p className="text-slate-300 mt-1">{selectedComp.function_description}</p>
            </div>
            <div>
              <div className="text-slate-400">Service Strategy &amp; Mounting Zone</div>
              <div className="text-emerald-300 font-semibold mt-0.5">
                {selectedComp.is_smallest_replaceable_unit ? 'Replaceable Individually (Avoid Whole Assembly)' : 'Sub-Assembly Servicing Required'}
              </div>
              <p className="text-slate-300 mt-1">{selectedComp.location_description}</p>
            </div>
          </div>
        )}
      </div>

      {modelData?.blueprints && (
        <div className="gbs-panel p-4 space-y-2">
          <h4 className="font-bold text-sm text-white">Versioned Manufacturing Blueprints &amp; OEM Disclosures</h4>
          <div className="grid sm:grid-cols-2 gap-3">
            {modelData.blueprints.map((bp) => (
              <div key={bp.id} className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sky-300">{bp.blueprint_code} (Rev {bp.revision})</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    bp.documentation_completeness === 'VERIFIED_COMPLETE' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                  }`}>
                    {bp.documentation_completeness}
                  </span>
                </div>
                <div className="text-white">{bp.title}</div>
                {Array.isArray(bp.missing_specifications) && bp.missing_specifications.length > 0 && (
                  <div className="text-amber-300 flex items-center gap-1 pt-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>OEM Disclosure Gaps: {bp.missing_specifications.join(', ')}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {combinedSequences.length > 0 && (
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-sky-400" />
            <h4 className="font-bold text-sm text-white">Assembly &amp; Disassembly Sequences with Torque Specifications</h4>
          </div>
          <div className="space-y-2">
            {combinedSequences.map((seq) => (
              <div key={seq.id} className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-bold mr-2">
                    {seq.sequence_mode} #{seq.step_number}
                  </span>
                  <span className="font-semibold text-white">{seq.action_title}</span>
                  <p className="text-slate-400 mt-1">{seq.technical_instruction}</p>
                </div>
                <div className="flex items-center gap-2 text-slate-300 shrink-0">
                  {seq.depends_on_step_number ? (
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <Lock className="w-3.5 h-3.5" /> Dep #{seq.depends_on_step_number}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <Unlock className="w-3.5 h-3.5" /> Entry Step
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {loadErr && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{loadErr}</div>}
      {loading && <div className="text-xs text-slate-400">Synchronizing 3D geometry...</div>}
    </div>
  );
}
