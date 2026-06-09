import React, { useState, useRef } from 'react';
import { UploadCloud, FileSpreadsheet, MapPin, Download, Loader2, LogIn, LogOut, User, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { processGeocoding } from './lib/geo';

const CREDENTIALS = { user: 'admin', pass: 'admin' };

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
  const fileInputRef = useRef<HTMLInputElement>(null);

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

    try {
      const blob = await processGeocoding(file, { agresivo }, (msg, prog, st) => {
        setStatusMsg(msg);
        setProgress(prog);
        if (st) setStats(st);
      });
      const url = URL.createObjectURL(blob);
      setDownloadUrl(url);
      setStatusMsg('¡Proceso completado exitosamente!');
      setDone(true);
    } catch (err) {
      console.error(err);
      setStatusMsg('Error durante el procesamiento. Revisa la consola.');
    } finally {
      setIsProcessing(false);
    }
  };

  const pct = stats.total > 0 ? Math.round((stats.geolocated / stats.total) * 100) : 0;

  return (
    <div className="container">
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

        {/* Progress */}
        {(isProcessing || progress > 0) && (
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

      <style>{`@keyframes spin { 100% { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────
export default function App() {
  const [logged, setLogged] = useState(false);

  if (!logged) return <LoginScreen onLogin={() => setLogged(true)} />;
  return <Dashboard onLogout={() => setLogged(false)} />;
}
