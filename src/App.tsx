import React, { useState, useRef, lazy, Suspense } from 'react';
import { UploadCloud, FileSpreadsheet, MapPin, Download, Loader2, LogIn, LogOut, User, Lock, AlertCircle, CheckCircle2, Map as MapIcon, BarChart3, History, PieChart, Trash2 } from 'lucide-react';
import { processGeocoding } from './lib/geo';
import type { PuntoGeo } from './lib/geo';

// Carga diferida: Leaflet solo se descarga cuando hay resultados que mostrar.
const ResultsMap = lazy(() => import('./components/ResultsMap').then(m => ({ default: m.ResultsMap })));

// Historial de corridas (persistido en localStorage)
interface Corrida {
  id: number;
  fecha: string;
  archivo: string;
  total: number;
  geolocalizadas: number;
  noValidas: number;
  tasa: number;
}
interface DetalleCorrida {
  puntos: PuntoGeo[];
  porProvincia: { provincia: string; count: number }[];
  porEstatus: { geolocalizada: number; interseccion: number; noValida: number };
}
const HIST_KEY = 'geodir_historial';
const DET_KEY = 'geodir_historial_detalle';

function cargarHistorial(): Corrida[] {
  try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch { return []; }
}
function guardarHistorial(h: Corrida[]) {
  try { localStorage.setItem(HIST_KEY, JSON.stringify(h)); } catch { /* ignorar */ }
}
function cargarDetalles(): Record<number, DetalleCorrida> {
  try { return JSON.parse(localStorage.getItem(DET_KEY) || '{}'); } catch { return {}; }
}
// Guarda los detalles; si se excede la cuota, descarta los más viejos hasta que entre.
function guardarDetalles(d: Record<number, DetalleCorrida>) {
  const obj = { ...d };
  for (;;) {
    try { localStorage.setItem(DET_KEY, JSON.stringify(obj)); return; }
    catch {
      const ids = Object.keys(obj).map(Number).sort((a, b) => a - b);
      if (ids.length === 0) { try { localStorage.removeItem(DET_KEY); } catch { /* */ } return; }
      delete obj[ids[0]];
    }
  }
}

const CREDENTIALS = {
  user: import.meta.env.VITE_APP_USER ?? 'admin',
  pass: import.meta.env.VITE_APP_PASS ?? 'admin',
};

// ─── Login Screen ─────────────────────────────────────────────────────────────
function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setTimeout(() => {
      if (user === CREDENTIALS.user && pass === CREDENTIALS.pass) {
        onLogin();
      } else {
        setError('Usuario o contraseña incorrectos.');
        setLoading(false);
      }
    }, 600);
  };

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--bg-dark)',
      backgroundImage: 'radial-gradient(at 20% 20%, rgba(59,130,246,0.18) 0px, transparent 50%), radial-gradient(at 80% 80%, rgba(139,92,246,0.14) 0px, transparent 50%)',
      padding: '1rem',
    }}>
      <div style={{ width: '100%', maxWidth: '420px', animation: 'fadeInUp 0.6s ease-out both' }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
          <div style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: '72px', height: '72px', borderRadius: '20px',
            background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
            marginBottom: '1.25rem', boxShadow: '0 8px 32px rgba(59,130,246,0.35)',
          }}>
            <MapPin size={36} color="white" />
          </div>
          <h1 style={{
            fontSize: '1.9rem', fontWeight: 800,
            background: 'linear-gradient(135deg, #60a5fa, #a78bfa)',
            WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
            marginBottom: '0.35rem'
          }}>GeoDir AR</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem' }}>
            Sistema de Geocodificación de Direcciones
          </p>
        </div>

        {/* Card */}
        <div className="card" style={{ padding: '2.25rem' }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: '1.75rem', color: 'var(--text-main)' }}>
            Iniciar sesión
          </h2>

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <User size={14} /> Usuario
              </label>
              <input
                id="login-user"
                type="text"
                className="input-field"
                placeholder="admin"
                value={user}
                onChange={e => { setUser(e.target.value); setError(''); }}
                autoComplete="username"
                autoFocus
              />
            </div>

            <div className="form-group">
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Lock size={14} /> Contraseña
              </label>
              <input
                id="login-pass"
                type="password"
                className="input-field"
                placeholder="••••••"
                value={pass}
                onChange={e => { setPass(e.target.value); setError(''); }}
                autoComplete="current-password"
              />
            </div>

            {error && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: '8px',
                background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)',
                borderRadius: '0.5rem', padding: '0.65rem 0.9rem',
                color: '#f87171', fontSize: '0.875rem', marginBottom: '1rem'
              }}>
                <AlertCircle size={16} /> {error}
              </div>
            )}

            <button
              type="submit"
              className="btn"
              disabled={loading}
              style={{ width: '100%', marginTop: '0.5rem', padding: '0.85rem' }}
            >
              {loading
                ? <><Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /> Ingresando...</>
                : <><LogIn size={18} /> Ingresar</>
              }
            </button>
          </form>
        </div>
      </div>
      <style>{`@keyframes spin { 100% { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

// ─── Donut de estatus ─────────────────────────────────────────────────────────
function DonutEstatus({ data }: { data: { geolocalizada: number; interseccion: number; noValida: number } }) {
  const segs = [
    { label: 'Geolocalizadas', value: data.geolocalizada, color: '#34d399' },
    { label: 'Intersección', value: data.interseccion, color: '#fbbf24' },
    { label: 'No Válidas', value: data.noValida, color: '#f87171' },
  ].filter(s => s.value > 0);
  const total = segs.reduce((a, s) => a + s.value, 0) || 1;
  const pctExito = Math.round((data.geolocalizada / total) * 100);
  const R = 52, C = 2 * Math.PI * R;
  let offset = 0;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '1.75rem', flexWrap: 'wrap' }}>
      <svg width="150" height="150" viewBox="0 0 140 140" style={{ flexShrink: 0 }}>
        <circle cx="70" cy="70" r={R} fill="none" stroke="var(--border)" strokeWidth="20" />
        {segs.map(s => {
          const len = (s.value / total) * C;
          const el = (
            <circle
              key={s.label}
              cx="70" cy="70" r={R} fill="none"
              stroke={s.color} strokeWidth="20"
              strokeDasharray={`${len} ${C - len}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 70 70)"
              strokeLinecap="butt"
            />
          );
          offset += len;
          return el;
        })}
        <text x="70" y="64" textAnchor="middle" fill="#f8fafc" fontSize="26" fontWeight="800">{pctExito}%</text>
        <text x="70" y="84" textAnchor="middle" fill="#94a3b8" fontSize="11">éxito</text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', flex: 1, minWidth: '140px' }}>
        {segs.map(s => (
          <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.85rem' }}>
            <span style={{ width: '11px', height: '11px', borderRadius: '3px', background: s.color, flexShrink: 0 }} />
            <span style={{ color: 'var(--text-muted)', flex: 1 }}>{s.label}</span>
            <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{s.value.toLocaleString('es-AR')}</span>
            <span style={{ color: 'var(--text-muted)', width: '42px', textAlign: 'right' }}>
              {Math.round((s.value / total) * 100)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [stats, setStats] = useState({ total: 0, processed: 0, geolocated: 0, invalid: 0 });
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [agresivo, setAgresivo] = useState(false);
  const [puntos, setPuntos] = useState<PuntoGeo[]>([]);
  const [porProvincia, setPorProvincia] = useState<{ provincia: string; count: number }[]>([]);
  const [porEstatus, setPorEstatus] = useState<{ geolocalizada: number; interseccion: number; noValida: number } | null>(null);
  const [historial, setHistorial] = useState<Corrida[]>(cargarHistorial);
  const [detIds, setDetIds] = useState<Set<number>>(() => new Set(Object.keys(cargarDetalles()).map(Number)));
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filtroProv, setFiltroProv] = useState('');
  const [procError, setProcError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Muestra en el panel el mapa/gráficos de una corrida guardada
  const verCorrida = (c: Corrida) => {
    const det = cargarDetalles()[c.id];
    if (!det) return;
    setPuntos(det.puntos);
    setPorProvincia(det.porProvincia);
    setPorEstatus(det.porEstatus);
    setStats({ total: c.total, processed: c.total, geolocated: c.geolocalizadas, invalid: c.noValidas });
    setSelectedId(c.id);
    setFiltroProv('');
    setDone(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setFile(e.target.files[0]);
      setDownloadUrl(null);
      setProgress(0);
      setDone(false);
      setStats({ total: 0, processed: 0, geolocated: 0, invalid: 0 });
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files[0];
    if (dropped) {
      setFile(dropped);
      setDownloadUrl(null);
      setProgress(0);
      setDone(false);
      setStats({ total: 0, processed: 0, geolocated: 0, invalid: 0 });
    }
  };

  const startProcessing = async () => {
    if (!file) return;
    setIsProcessing(true);
    setDone(false);
    setDownloadUrl(null);
    setPuntos([]);
    setPorProvincia([]);
    setPorEstatus(null);
    setFiltroProv('');
    setProcError('');

    try {
      const res = await processGeocoding(file, { agresivo }, (msg, prog, st) => {
        setStatusMsg(msg);
        setProgress(prog);
        if (st) setStats(st);
      });
      const url = URL.createObjectURL(res.blob);
      setDownloadUrl(url);
      setPuntos(res.puntos);
      setPorProvincia(res.porProvincia);
      setPorEstatus(res.porEstatus);
      const id = Date.now();
      const corrida: Corrida = {
        id,
        fecha: new Date().toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        archivo: file.name,
        total: res.stats.total,
        geolocalizadas: res.stats.geolocated,
        noValidas: res.stats.invalid,
        tasa: res.stats.total > 0 ? Math.round((res.stats.geolocated / res.stats.total) * 100) : 0,
      };
      setHistorial(prev => {
        const next = [corrida, ...prev].slice(0, 10);
        guardarHistorial(next);
        // Guardar el detalle de esta corrida y conservar solo los de las corridas vigentes
        const prevDet = cargarDetalles();
        const nextDet: Record<number, DetalleCorrida> = {
          [id]: { puntos: res.puntos, porProvincia: res.porProvincia, porEstatus: res.porEstatus },
        };
        for (const c of next) if (c.id !== id && prevDet[c.id]) nextDet[c.id] = prevDet[c.id];
        guardarDetalles(nextDet);
        setDetIds(new Set(Object.keys(cargarDetalles()).map(Number)));
        return next;
      });
      setSelectedId(id);
      setStatusMsg('¡Proceso completado exitosamente!');
      setDone(true);
    } catch (err) {
      console.error(err);
      setProcError(err instanceof Error ? err.message : 'Error durante el procesamiento.');
      setStatusMsg('');
      setProgress(0);
    } finally {
      setIsProcessing(false);
    }
  };

  const pct = stats.total > 0 ? Math.round((stats.geolocated / stats.total) * 100) : 0;

  return (
    <div className="container container-wide">
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2.5rem', animation: 'fadeInDown 0.6s ease-out' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: '48px', height: '48px', borderRadius: '12px',
            background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
            boxShadow: '0 4px 16px rgba(59,130,246,0.3)'
          }}>
            <MapPin size={24} color="white" />
          </div>
          <div>
            <h1 style={{
              fontSize: '1.5rem', fontWeight: 800, margin: 0,
              background: 'linear-gradient(135deg, #60a5fa, #a78bfa)',
              WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent'
            }}>GeoDir AR Web</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', margin: 0 }}>Geocodificación de Direcciones Argentinas</p>
          </div>
        </div>
        <button
          className="btn"
          onClick={onLogout}
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: '0.875rem', padding: '0.5rem 1rem' }}
        >
          <LogOut size={16} /> Cerrar sesión
        </button>
      </div>

      {/* Drop Zone */}
      <div className="card">
        <input
          type="file"
          accept=".csv,.xlsx"
          ref={fileInputRef}
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
        <div
          className={`dropzone ${file ? 'active' : ''}`}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={e => e.preventDefault()}
          onDrop={handleDrop}
        >
          {file ? (
            <>
              <FileSpreadsheet className="icon" size={48} color="#3b82f6" />
              <h3 style={{ marginTop: '0.5rem' }}>{file.name}</h3>
              <p style={{ color: 'var(--text-muted)', marginTop: '0.25rem', fontSize: '0.875rem' }}>
                {(file.size / 1024 / 1024).toFixed(2)} MB — Hacé clic para cambiar
              </p>
            </>
          ) : (
            <>
              <UploadCloud className="icon" size={48} color="#3b82f6" />
              <h3 style={{ marginTop: '0.75rem' }}>Subir Base de Datos</h3>
              <p style={{ color: 'var(--text-muted)', marginTop: '0.35rem', fontSize: '0.875rem' }}>
                Arrastrá o hacé clic para seleccionar un archivo <strong>.CSV</strong> o <strong>.XLSX</strong>
              </p>
            </>
          )}
        </div>

        {/* Opciones */}
        <label style={{
          marginTop: '1.25rem', display: 'flex', alignItems: 'flex-start', gap: '0.6rem',
          cursor: 'pointer', userSelect: 'none', fontSize: '0.875rem'
        }}>
          <input
            type="checkbox"
            checked={agresivo}
            onChange={e => setAgresivo(e.target.checked)}
            disabled={isProcessing}
            style={{ marginTop: '2px', width: '16px', height: '16px', accentColor: '#3b82f6', cursor: 'pointer' }}
          />
          <span>
            <strong style={{ color: 'var(--text-main)' }}>Limpieza agresiva (bases AMEX)</strong>
            <span style={{ display: 'block', color: 'var(--text-muted)', fontSize: '0.8rem', marginTop: '2px' }}>
              Decodifica artefactos del origen: <code>A</code> intercalada en la altura = dígito <code>5</code> y
              sufijo <code>L</code> = Local. Activá solo si la base tiene estos errores de codificación.
            </span>
          </span>
        </label>

        {/* Actions */}
        <div style={{ marginTop: '1.5rem', display: 'flex', gap: '1rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button className="btn" disabled={!file || isProcessing} onClick={startProcessing} style={{ minWidth: '200px' }}>
            {isProcessing
              ? <><Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} /> Procesando...</>
              : <><MapPin size={20} /> Iniciar Geocodificación</>
            }
          </button>

          {downloadUrl && (
            <a href={downloadUrl} download={`procesado_${file?.name?.replace(/\.(csv|xlsx)$/i, '')}.xlsx`} className="btn btn-success" style={{ textDecoration: 'none', minWidth: '200px' }}>
              <Download size={20} /> Descargar Resultado
            </a>
          )}
        </div>

        {/* Error */}
        {procError && (
          <div style={{
            marginTop: '1.5rem', display: 'flex', alignItems: 'flex-start', gap: '10px',
            background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)',
            borderRadius: '0.5rem', padding: '0.85rem 1rem', color: '#f87171', fontSize: '0.875rem',
          }}>
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
            <div style={{ flex: 1 }}>
              <strong>No se pudo completar el proceso.</strong>
              <div style={{ marginTop: '2px', color: '#fca5a5' }}>{procError}</div>
            </div>
            <button onClick={() => setProcError('')} style={{ background: 'transparent', border: 'none', color: '#f87171', cursor: 'pointer', fontSize: '1.1rem', lineHeight: 1 }}>×</button>
          </div>
        )}

        {/* Progress */}
        {!procError && (isProcessing || progress > 0) && (
          <div className="progress-container">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <span style={{ fontSize: '0.875rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                {done && <CheckCircle2 size={16} color="#10b981" />}
                {statusMsg}
              </span>
              <span style={{ fontSize: '0.875rem', color: 'var(--text-muted)', fontWeight: 700 }}>{progress}%</span>
            </div>
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${progress}%` }}></div>
            </div>

            {/* Stats cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem', marginTop: '1.25rem' }}>
              {[
                { label: 'Total', value: stats.total, color: 'var(--text-main)', bg: 'var(--border)' },
                { label: 'Geolocalizadas', value: stats.geolocated, color: '#34d399', bg: 'rgba(16,185,129,0.12)' },
                { label: 'No Válidas', value: stats.invalid, color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
              ].map(s => (
                <div key={s.label} style={{
                  textAlign: 'center', padding: '1rem', borderRadius: '0.75rem',
                  background: s.bg, border: `1px solid ${s.color}33`
                }}>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: s.color }}>{s.value}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>{s.label}</div>
                </div>
              ))}
            </div>

            {stats.total > 0 && (
              <div style={{ marginTop: '1rem', fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                Tasa de éxito: <strong style={{ color: '#60a5fa' }}>{pct}%</strong>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Panel de resultados */}
      {done && (
        <div className="results-grid">
          {/* Donut de estatus */}
          {porEstatus && (
            <div className="card">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '1.05rem', fontWeight: 700, marginBottom: '1.5rem' }}>
                <PieChart size={18} color="#60a5fa" /> Distribución por estatus
              </h2>
              <DonutEstatus data={porEstatus} />
            </div>
          )}

          {/* Resumen por provincia */}
          {porProvincia.length > 0 && (
            <div className="card">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '1.05rem', fontWeight: 700, marginBottom: '1.5rem' }}>
                <BarChart3 size={18} color="#60a5fa" /> Geolocalizadas por provincia
              </h2>
              {(() => {
                const top = porProvincia.slice(0, 6);
                const max = Math.max(...top.map(p => p.count));
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
                    {top.map(p => (
                      <div key={p.provincia} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.85rem' }}>
                        <span style={{ width: '150px', flexShrink: 0, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={p.provincia}>
                          {p.provincia}
                        </span>
                        <div style={{ flex: 1, background: 'var(--border)', borderRadius: '6px', height: '18px', overflow: 'hidden' }}>
                          <div style={{ width: `${(p.count / max) * 100}%`, height: '100%', background: 'linear-gradient(90deg, #3b82f6, #8b5cf6)', borderRadius: '6px' }} />
                        </div>
                        <span style={{ width: '52px', textAlign: 'right', fontWeight: 700, color: 'var(--text-main)' }}>{p.count}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Mapa */}
          {puntos.length > 0 && (() => {
            const provincias = [...new Set(puntos.map(p => p.provincia).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
            const puntosFiltrados = filtroProv ? puntos.filter(p => p.provincia === filtroProv) : puntos;
            return (
            <div className="card span-2">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '1.05rem', fontWeight: 700, marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                <MapIcon size={18} color="#60a5fa" /> Mapa de puntos
                <select
                  value={filtroProv}
                  onChange={e => setFiltroProv(e.target.value)}
                  style={{
                    marginLeft: 'auto', background: 'rgba(15,23,42,0.6)', border: '1px solid var(--border)',
                    color: 'var(--text-main)', borderRadius: '0.5rem', padding: '0.4rem 0.7rem',
                    fontSize: '0.82rem', fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer',
                  }}
                >
                  <option value="">Todas las provincias</option>
                  {provincias.map(prov => <option key={prov} value={prov}>{prov}</option>)}
                </select>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  {puntosFiltrados.length.toLocaleString('es-AR')} puntos
                </span>
              </h2>
              {puntosFiltrados.length > 0
                ? <Suspense fallback={<div style={{ height: '440px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}><Loader2 size={22} style={{ animation: 'spin 1s linear infinite' }} /></div>}><ResultsMap puntos={puntosFiltrados} /></Suspense>
                : <p style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '2rem' }}>No hay puntos en {filtroProv}.</p>}
            </div>
            );
          })()}
        </div>
      )}

      {/* Historial de corridas (persistente) */}
      {historial.length > 0 && (
        <div className="card">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '1.05rem', fontWeight: 700, marginBottom: '1.25rem' }}>
            <History size={18} color="#60a5fa" /> Últimas {historial.length} corridas
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 400, marginLeft: '0.5rem' }}>· hacé clic en una fila para verla</span>
            <button
              onClick={() => { setHistorial([]); guardarHistorial([]); guardarDetalles({}); setDetIds(new Set()); setSelectedId(null); }}
              title="Borrar historial"
              style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '5px', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-muted)', borderRadius: '0.4rem', padding: '0.3rem 0.6rem', fontSize: '0.78rem', cursor: 'pointer' }}
            >
              <Trash2 size={13} /> Limpiar
            </button>
          </h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                  <th style={{ padding: '0.5rem 0.6rem', fontWeight: 600 }}>Fecha</th>
                  <th style={{ padding: '0.5rem 0.6rem', fontWeight: 600 }}>Base</th>
                  <th style={{ padding: '0.5rem 0.6rem', fontWeight: 600, textAlign: 'right' }}>Total</th>
                  <th style={{ padding: '0.5rem 0.6rem', fontWeight: 600, textAlign: 'right' }}>Geolocalizadas</th>
                  <th style={{ padding: '0.5rem 0.6rem', fontWeight: 600, textAlign: 'right' }}>No Válidas</th>
                  <th style={{ padding: '0.5rem 0.6rem', fontWeight: 600, textAlign: 'right' }}>Tasa</th>
                </tr>
              </thead>
              <tbody>
                {historial.map(c => {
                  const verdisponible = detIds.has(c.id);
                  const seleccionada = c.id === selectedId;
                  return (
                  <tr
                    key={c.id}
                    onClick={() => verdisponible && verCorrida(c)}
                    title={verdisponible ? 'Ver mapa y gráficos de esta corrida' : 'Detalle no disponible (limpiado por espacio)'}
                    style={{
                      borderTop: '1px solid var(--border)',
                      cursor: verdisponible ? 'pointer' : 'default',
                      background: seleccionada ? 'rgba(59,130,246,0.12)' : 'transparent',
                    }}
                  >
                    <td style={{ padding: '0.55rem 0.6rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{c.fecha}</td>
                    <td style={{ padding: '0.55rem 0.6rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.archivo}>
                      <FileSpreadsheet size={14} color="#60a5fa" style={{ flexShrink: 0 }} /> {c.archivo}
                    </td>
                    <td style={{ padding: '0.55rem 0.6rem', color: 'var(--text-main)', textAlign: 'right', fontWeight: 600 }}>{c.total.toLocaleString('es-AR')}</td>
                    <td style={{ padding: '0.55rem 0.6rem', color: '#34d399', textAlign: 'right', fontWeight: 600 }}>{c.geolocalizadas.toLocaleString('es-AR')}</td>
                    <td style={{ padding: '0.55rem 0.6rem', color: '#f87171', textAlign: 'right', fontWeight: 600 }}>{c.noValidas.toLocaleString('es-AR')}</td>
                    <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right' }}>
                      <span className={`status-badge ${c.tasa >= 80 ? 'success' : c.tasa >= 50 ? 'warning' : 'error'}`}>{c.tasa}%</span>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <style>{`@keyframes spin { 100% { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────
const AUTH_KEY = 'geodir_auth';

export default function App() {
  const [logged, setLogged] = useState(() => sessionStorage.getItem(AUTH_KEY) === '1');

  const login = () => { sessionStorage.setItem(AUTH_KEY, '1'); setLogged(true); };
  const logout = () => { sessionStorage.removeItem(AUTH_KEY); setLogged(false); };

  if (!logged) return <LoginScreen onLogin={login} />;
  return <Dashboard onLogout={logout} />;
}
