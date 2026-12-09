import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  KeyRound,
  Moon,
  QrCode,
  ShieldCheck,
  Stethoscope,
  Sun,
  Upload,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api.ts';
import type { AuthSession, SystemSettings } from '../types/osce.ts';

interface LoginPortalProps {
  needsAdminSetup: boolean;
  settings: SystemSettings;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onLoginSuccess: (session: AuthSession, updatedSettings: SystemSettings) => void;
}

export function LoginPortal({
  needsAdminSetup,
  settings,
  theme = 'light',
  onToggleTheme,
  onLoginSuccess,
}: LoginPortalProps) {
  const [loginMode, setLoginMode] = useState<'manual' | 'qr'>('manual');
  const [error, setError] = useState<string>('');
  const [loading, setLoading] = useState(false);

  // First-run Admin Setup state
  const [setupName, setSetupName] = useState('Koordinator OSCE IKFR-UH');
  const [setupUsername, setSetupUsername] = useState('admin');
  const [setupIdentifier, setSetupIdentifier] = useState('ADM-IKFR-01');
  const [setupPassword, setSetupPassword] = useState('');
  const [includeSampleData, setIncludeSampleData] = useState(true);

  // Manual Login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // QR Login state
  const [qrInput, setQrInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const [imgError, setImgError] = useState(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const submitQrToken = useCallback(
    async (tokenText: string) => {
      const cleaned = tokenText.trim();
      if (!cleaned) {
        setError('Kode QR kosong atau tidak valid.');
        return;
      }
      setError('');
      setLoading(true);
      try {
        const res = await apiRequest<{ token: string; user: AuthSession['user']; settings: SystemSettings }>(
          '/api/auth/login-qr',
          { method: 'POST', body: { qrToken: cleaned } }
        );
        stopCamera();
        onLoginSuccess({ token: res.token, user: res.user }, res.settings);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Gagal memverifikasi QR Code.');
      } finally {
        setLoading(false);
      }
    },
    [onLoginSuccess, stopCamera]
  );

  const startCamera = async () => {
    setError('');
    setCameraStatus('Meminta izin kamera...');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      setCameraStatus('Arahkan kartu QR Code Dosen / Admin IKFR-UH ke kamera...');
    } catch {
      setCameraActive(false);
      setCameraStatus('');
      setError('Kamera tidak dapat diakses. Anda dapat mengunggah gambar kartu QR atau memasukkan token QR.');
    }
  };

  useEffect(() => {
    if (!cameraActive || !streamRef.current || !videoRef.current) return;
    const video = videoRef.current;
    video.srcObject = streamRef.current;
    video.play().catch(() => {});

    let scanning = true;
    const scanFrame = () => {
      if (!scanning || !videoRef.current || !canvasRef.current) return;
      const v = videoRef.current;
      const c = canvasRef.current;
      if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const imageData = ctx.getImageData(0, 0, c.width, c.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height);
          if (code && code.data) {
            scanning = false;
            setQrInput(code.data);
            submitQrToken(code.data);
            return;
          }
        }
      }
      rafRef.current = requestAnimationFrame(scanFrame);
    };

    rafRef.current = requestAnimationFrame(scanFrame);
    return () => {
      scanning = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [cameraActive, submitQrToken]);

  const handleQrImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height);
        if (code && code.data) {
          setQrInput(code.data);
          submitQrToken(code.data);
        } else {
          setError('QR Code tidak ditemukan pada gambar yang diunggah. Pastikan gambar cukup jelas.');
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleBootstrapAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthSession['user']; settings: SystemSettings }>(
        '/api/auth/bootstrap-admin',
        {
          method: 'POST',
          body: {
            fullName: setupName,
            username: setupUsername,
            identifier: setupIdentifier,
            password: setupPassword,
            includeSampleData,
          },
        }
      );
      onLoginSuccess({ token: res.token, user: res.user }, res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal membuat akun Administrator.');
    } finally {
      setLoading(false);
    }
  };

  const handleManualLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthSession['user']; settings: SystemSettings }>(
        '/api/auth/login-manual',
        { method: 'POST', body: { username, password } }
      );
      onLoginSuccess({ token: res.token, user: res.user }, res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Username atau kata sandi salah.');
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 dark:focus:border-teal-500';

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-100/70 dark:bg-[#090F14] transition-colors">
      {/* Left Clinical Editorial Panel */}
      <div className="relative hidden lg:flex lg:col-span-5 xl:col-span-6 bg-[#0B2220] overflow-hidden">
        {!imgError ? (
          <img
            src="/src/assets/images/osce_clinical_studio_1796540759554.jpg"
            alt="Suasana stase ujian klinis OSCE Ilmu Kedokteran Fisik dan Rehabilitasi"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-80"
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-t from-[#061816]/95 via-[#082220]/70 to-[#061816]/50" />

        <div className="relative z-10 flex flex-col justify-between p-12 xl:p-16 text-white w-full">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-teal-500/20 border border-teal-400/30 flex items-center justify-center">
              <Stethoscope className="w-5 h-5 text-teal-300" />
            </div>
            <div>
              <p className="text-base font-semibold tracking-tight text-white">OSCE IKFR-UH</p>
              <p className="text-xs text-teal-200/80">{settings.institutionName}</p>
            </div>
          </div>

          <div className="max-w-lg space-y-5">
            <h1 className="text-3xl xl:text-4xl font-semibold tracking-tight leading-tight text-balance">
              Sistem Evaluasi &amp; Ujian Klinis OSCE IKFR-UH
            </h1>
            <p className="text-sm text-slate-200 leading-relaxed">
              Platform terintegrasi Departemen Ilmu Kedokteran Fisik &amp; Rehabilitasi Fakultas Kedokteran Universitas Hasanuddin untuk pengelolaan multi-station rubrik terbobot, sinkronisasi waktu ujian dengan alarm bel otomatis, rotasi peserta, serta ekspor laporan Excel &amp; PDF.
            </p>
            <div className="pt-4 border-t border-white/15 grid grid-cols-3 gap-5 text-xs text-slate-200">
              <div>
                <div className="font-semibold text-white">Timer Tersinkron</div>
                <div className="text-slate-300 mt-0.5">Kontrol waktu &amp; bel oleh Admin</div>
              </div>
              <div>
                <div className="font-semibold text-white">Rotasi Station IKFR</div>
                <div className="text-slate-300 mt-0.5">Rubrik berbobot &amp; koreksi cepat</div>
              </div>
              <div>
                <div className="font-semibold text-white">Kartu QR Terpilih</div>
                <div className="text-slate-300 mt-0.5">Cetak &amp; PDF kartu penguji pilihan</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication / First-Run Setup Panel */}
      <div className="lg:col-span-7 xl:col-span-6 flex flex-col items-center justify-center p-6 sm:p-10 relative">
        {onToggleTheme && (
          <div className="w-full max-w-md flex justify-end mb-4">
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              title="Ubah mode tampilan terang / gelap"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span>Mode Terang</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-600" />
                  <span>Mode Gelap</span>
                </>
              )}
            </button>
          </div>
        )}

        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-teal-800 flex items-center justify-center text-white">
              <Stethoscope className="w-4 h-4" />
            </div>
            <div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">OSCE IKFR-UH</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">{settings.institutionName}</div>
            </div>
          </div>

          {needsAdminSetup ? (
            <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-2xl p-7 sm:p-8 shadow-sm space-y-6">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Konfigurasi Pertama Kali</span>
                </div>
                <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Aktivasi Akun Administrator IKFR-UH
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Buat akun Administrator utama untuk mengelola sesi ujian OSCE IKFR-UH, timer tersinkron, daftar penguji Sp.KFR, urutan peserta, dan cetak QR Code.
                </p>
              </div>

              {error && (
                <div className="p-3 text-xs font-medium text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg">
                  {error}
                </div>
              )}

              <form onSubmit={handleBootstrapAdmin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Nama Lengkap Administrator
                  </label>
                  <input
                    type="text"
                    required
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Username Login
                    </label>
                    <input
                      type="text"
                      required
                      value={setupUsername}
                      onChange={(e) => setSetupUsername(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      NIP / Kode Admin
                    </label>
                    <input
                      type="text"
                      required
                      value={setupIdentifier}
                      onChange={(e) => setSetupIdentifier(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Kata Sandi Administrator
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="Minimal 6 karakter"
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    className={inputClass}
                  />
                </div>

                <label className="flex items-start gap-2.5 p-3 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSampleData}
                    onChange={(e) => setIncludeSampleData(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-teal-700 focus:ring-teal-600"
                  />
                  <span className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    Muat data simulasi OSCE IKFR-UH (Semester, Rotasi IKFR, 6 Station Neurorehab/Muskuloskeletal/Ortotik/Paru/Pediatri, 3 Penguji Sp.KFR, 6 Peserta &amp; riwayat nilai).
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50"
                >
                  {loading ? 'Menyiapkan Sistem...' : 'Simpan & Masuk ke Panel Admin'}
                </button>
              </form>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-2xl p-7 sm:p-8 shadow-sm space-y-6">
              <div className="space-y-1">
                <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  Portal Penguji &amp; Administrator IKFR-UH
                </div>
                <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Masuk ke Ruang Penilaian OSCE
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Khusus Administrator dan Dosen Penguji. Masuk dengan akun manual atau pindai Kartu QR Penguji.
                </p>
              </div>

              {/* Segmented Login Mode Toggle */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-transparent dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    setError('');
                    setLoginMode('manual');
                  }}
                  className={`flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    loginMode === 'manual'
                      ? 'bg-white dark:bg-[#16212B] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Login Manual</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setLoginMode('qr');
                  }}
                  className={`flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    loginMode === 'qr'
                      ? 'bg-white dark:bg-[#16212B] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Scan QR Penguji</span>
                </button>
              </div>

              {error && (
                <div className="p-3 text-xs font-medium text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg">
                  {error}
                </div>
              )}

              {loginMode === 'manual' ? (
                <form onSubmit={handleManualLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Username / NIDN / Kode Admin
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Masukkan username atau NIDN"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Kata Sandi / PIN Akses
                    </label>
                    <input
                      type="password"
                      required
                      placeholder="Masukkan kata sandi"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50"
                  >
                    {loading ? 'Memverifikasi...' : 'Masuk ke Aplikasi'}
                  </button>
                  {!settings.allowManualLogin && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      Catatan: Login manual untuk Dosen Penguji sedang dibatasi Admin (Admin tetap dapat masuk).
                    </p>
                  )}
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden bg-slate-950">
                    {cameraActive ? (
                      <div className="relative aspect-4/3 bg-slate-950">
                        <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
                        <canvas ref={canvasRef} className="hidden" />
                        <div className="absolute inset-0 pointer-events-none border-2 border-teal-400/70 m-8 rounded-lg" />
                      </div>
                    ) : (
                      <div className="py-10 px-6 flex flex-col items-center justify-center text-center bg-slate-50 dark:bg-slate-900 space-y-3">
                        <QrCode className="w-10 h-10 text-teal-700 dark:text-teal-400" />
                        <div className="text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                          Pindai Kartu QR Code Dosen Penguji atau Administrator IKFR-UH melalui kamera atau unggah gambar kartu QR.
                        </div>
                      </div>
                    )}
                  </div>

                  {cameraStatus && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 text-center">{cameraStatus}</p>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    {!cameraActive ? (
                      <button
                        type="button"
                        onClick={startCamera}
                        className="flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Buka Kamera QR</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <CameraOff className="w-4 h-4" />
                        <span>Matikan Kamera</span>
                      </button>
                    )}

                    <label className="flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer transition-colors whitespace-nowrap">
                      <Upload className="w-4 h-4" />
                      <span>Unggah Gambar QR</span>
                      <input type="file" accept="image/*" onChange={handleQrImageUpload} className="hidden" />
                    </label>
                  </div>

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Atau Tempel Kode Token QR dari Admin
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Contoh: OSCE-QR-..."
                        value={qrInput}
                        onChange={(e) => setQrInput(e.target.value)}
                        className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                      <button
                        type="button"
                        disabled={loading || !qrInput.trim()}
                        onClick={() => submitQrToken(qrInput)}
                        className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        Verifikasi
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
