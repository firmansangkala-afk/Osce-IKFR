import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Download, FileText, Printer, RefreshCw, X } from 'lucide-react';
import { exportSingleQrCardPdf } from '../lib/exportUtils.ts';
import type { SystemSettings, UserAccount } from '../types/osce.ts';

interface QrCodeModalProps {
  user: UserAccount;
  settings: SystemSettings;
  onClose: () => void;
  onRegenerate: (userId: string) => Promise<void>;
}

export function QrCodeModal({ user, settings, onClose, onRegenerate }: QrCodeModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user.qrToken) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(user.qrToken, {
      width: 320,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [user.qrToken]);

  const handleDownloadCardPng = async () => {
    if (!user.qrToken || !qrDataUrl) return;
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 460;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#0B2D2A';
    ctx.fillRect(0, 0, canvas.width, 96);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('KARTU AKSES LOGIN OSCE IKFR-UH', 36, 44);
    ctx.font = '15px sans-serif';
    ctx.fillStyle = '#99F6E4';
    ctx.fillText(settings.institutionName, 36, 72);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(user.fullName, 36, 152);

    ctx.fillStyle = '#475569';
    ctx.font = '16px sans-serif';
    const roleLabel =
      user.role === 'admin' ? 'Administrator Sistem' : 'Dosen Penguji OSCE IKFR-UH';
    ctx.fillText(`Peran: ${roleLabel}`, 36, 190);
    ctx.fillText(`NIDN / Kode: ${user.identifier}`, 36, 222);
    ctx.fillText(`Username Manual: ${user.username}`, 36, 254);
    if (user.departmentOrCohort) {
      ctx.fillText(user.departmentOrCohort.slice(0, 44), 36, 286);
    }

    ctx.fillStyle = '#0F766E';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(user.qrToken, 36, 360);

    ctx.fillStyle = '#64748B';
    ctx.font = '12px sans-serif';
    ctx.fillText('Pindai QR Code ini pada portal login OSCE IKFR-UH untuk masuk otomatis.', 36, 404);

    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 430, 124, 256, 256);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.strokeRect(426, 120, 264, 264);

      const link = document.createElement('a');
      link.download = `QR_IKFR_UH_${user.identifier}_${user.username}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    };
    img.src = qrDataUrl;
  };

  const handleDownloadPdf = async () => {
    await exportSingleQrCardPdf(user, settings);
  };

  const handleCopy = async () => {
    if (!user.qrToken) return;
    await navigator.clipboard.writeText(user.qrToken).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleRegenerate = async () => {
    setBusy(true);
    try {
      await onRegenerate(user.id);
    } finally {
      setBusy(false);
    }
  };

  const roleText = user.role === 'admin' ? 'Administrator' : 'Dosen Penguji IKFR-UH';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 no-print">
      <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Kartu Akses QR Code IKFR-UH
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {roleText} · {user.identifier}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            aria-label="Tutup modal QR"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="border border-slate-200 dark:border-slate-700 rounded-lg p-5 bg-slate-50/80 dark:bg-slate-900/70 flex flex-col sm:flex-row items-center gap-6">
            <div className="w-44 h-44 bg-white border border-slate-200 dark:border-slate-700 rounded-lg p-2 flex items-center justify-center shrink-0">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt={`QR Code ${user.fullName}`} className="w-full h-full object-contain" />
              ) : (
                <span className="text-xs text-slate-400 text-center px-2">QR Code belum dibuat</span>
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
              <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                {settings.institutionName}
              </div>
              <div className="text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                {user.fullName}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <div>
                  NIDN / Kode:{' '}
                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                    {user.identifier}
                  </span>
                </div>
                <div>
                  Username Manual:{' '}
                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                    {user.username}
                  </span>
                </div>
                {user.departmentOrCohort && (
                  <div className="text-slate-500 dark:text-slate-400">{user.departmentOrCohort}</div>
                )}
              </div>
              {user.qrToken && (
                <div className="pt-2">
                  <button
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 hover:text-teal-700 dark:hover:text-teal-400 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 rounded-md transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[190px]">{copied ? 'Token Disalin!' : user.qrToken}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <button
              onClick={handleRegenerate}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>{user.qrToken ? 'Generate Ulang' : 'Buat QR Baru'}</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak</span>
              </button>
              <button
                onClick={handleDownloadCardPng}
                disabled={!qrDataUrl}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-lg hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PNG</span>
              </button>
              <button
                onClick={handleDownloadPdf}
                disabled={!qrDataUrl}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Unduh PDF</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
