import { useMemo, useState } from 'react';
import { Edit3, Eye, Shield, Trash2, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatDateTimeId } from '../lib/exportUtils.ts';
import { StatusLabel } from './StatusLabel.tsx';
import { FilterBar, type FilterCriteria } from './FilterBar.tsx';
import type {
  Assessment,
  OsceExam,
  Rotation,
  Rubric,
  Semester,
  UserAccount,
} from '../types/osce.ts';

interface GradesAndHistoryViewProps {
  mode: 'grades' | 'history';
  token: string;
  currentUser: UserAccount;
  assessments: Assessment[];
  exams: OsceExam[];
  semesters: Semester[];
  rotations: Rotation[];
  rubrics: Rubric[];
  users: UserAccount[];
  filters: FilterCriteria;
  onFiltersChange: (next: FilterCriteria) => void;
  onRefresh: () => Promise<void>;
  onEditAssessment?: (assessment: Assessment) => void;
  onExportExcel: () => void;
  onExportPdf: () => void;
}

export function GradesAndHistoryView({
  mode,
  token,
  currentUser,
  assessments,
  exams,
  semesters,
  rotations,
  rubrics,
  users,
  filters,
  onFiltersChange,
  onRefresh,
  onEditAssessment,
  onExportExcel,
  onExportPdf,
}: GradesAndHistoryViewProps) {
  const [selectedAssessment, setSelectedAssessment] = useState<Assessment | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const examiners = useMemo(
    () => users.filter((u) => u.role === 'dosen' || u.role === 'admin'),
    [users]
  );

  const stats = useMemo(() => {
    const total = assessments.length;
    const lulus = assessments.filter((a) => a.passStatus === 'Lulus').length;
    const remedial = assessments.filter((a) => a.passStatus === 'Remedial').length;
    const avg =
      total > 0
        ? assessments.reduce((sum, a) => sum + a.finalScore, 0) / total
        : 0;
    return { total, lulus, remedial, avg };
  }, [assessments]);

  const selectedRubric = useMemo(() => {
    if (!selectedAssessment) return null;
    return rubrics.find((r) => r.id === selectedAssessment.rubricId) || null;
  }, [rubrics, selectedAssessment]);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await apiRequest(`/api/assessments/${id}`, { method: 'DELETE', token });
      await onRefresh();
      if (selectedAssessment?.id === id) setSelectedAssessment(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {currentUser.role === 'dosen' && (
        <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 flex items-start gap-3 text-xs text-teal-900 dark:text-teal-200">
          <Shield className="w-4 h-4 shrink-0 mt-0.5 text-teal-700 dark:text-teal-400" />
          <div>
            <span className="font-semibold">Akses Terisolasi Per Penguji:</span> Halaman ini hanya menampilkan daftar nilai dan riwayat peserta yang Anda uji pada akun{' '}
            <span className="font-semibold">{currentUser.fullName}</span>. Nilai dari penguji pada station lain dirahasiakan sesuai standar OSCE. Klik <span className="font-semibold">Koreksi</span> bila ada kesalahan pengisian nilai.
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {currentUser.role === 'dosen' ? 'Peserta Telah Saya Uji' : 'Total Penilaian'}
          </div>
          <div className="text-2xl font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
            {stats.total}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Rata-Rata Skor</div>
          <div className="text-2xl font-mono font-semibold text-teal-700 dark:text-teal-400 tabular-nums mt-1">
            {stats.avg.toFixed(1)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Lulus Station</div>
          <div className="text-2xl font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
            {stats.lulus}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Remedial</div>
          <div className="text-2xl font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums mt-1">
            {stats.remedial}
          </div>
        </div>
      </div>

      <FilterBar
        filters={filters}
        onChange={onFiltersChange}
        exams={exams}
        semesters={semesters}
        rotations={rotations}
        rubrics={rubrics}
        examiners={examiners}
        hideExaminerFilter={currentUser.role === 'dosen'}
        onExportExcel={onExportExcel}
        onExportPdf={onExportPdf}
      />

      {assessments.length === 0 ? (
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Belum Ada Data Penilaian
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tidak ditemukan data nilai atau riwayat penilaian yang cocok dengan filter aktif.
          </p>
        </div>
      ) : mode === 'grades' ? (
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-4">Mahasiswa / PPDS</th>
                  <th className="py-3 px-4">Ujian &amp; Station</th>
                  <th className="py-3 px-4">Penguji</th>
                  <th className="py-3 px-4 text-right">Skor Terbobot</th>
                  <th className="py-3 px-4 text-right">Nilai Akhir</th>
                  <th className="py-3 px-4">Global Rating</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {assessments.map((a) => (
                  <tr
                    key={a.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{a.studentName}</div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {a.studentIdentifier} · {a.studentCohort || '-'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        Station {a.stationNumber}: {a.stationName}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                        {a.examName || a.rotationName}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{a.examinerName}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {a.rawScore.toFixed(1)} / {a.maxRawScore.toFixed(1)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-sm tabular-nums text-slate-900 dark:text-slate-100">
                      {a.finalScore.toFixed(1)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel status={a.globalRating} />
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel status={a.passStatus} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {onEditAssessment && (
                        <button
                          type="button"
                          onClick={() => onEditAssessment(a)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded-md transition-colors mr-1"
                          title="Buka di form penilaian untuk mengoreksi nilai"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Koreksi</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedAssessment(a)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/60 rounded-md transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Detail</span>
                      </button>
                      {currentUser.role === 'admin' && (
                        <button
                          type="button"
                          disabled={deletingId === a.id}
                          onClick={() => handleDelete(a.id)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md transition-colors ml-1"
                          title="Hapus penilaian"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {assessments.map((a) => (
            <div
              key={a.id}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">{formatDateTimeId(a.assessedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{a.examName || a.rotationName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{a.semesterName}</span>
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {a.studentName}{' '}
                  <span className="font-mono font-normal text-xs text-slate-500 dark:text-slate-400">
                    ({a.studentIdentifier})
                  </span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Station {a.stationNumber}: {a.stationName} · Penguji: {a.examinerName}
                </div>
                {a.feedback && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 italic bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-md px-3 py-1.5 mt-1">
                    “{a.feedback}”
                  </p>
                )}
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                <div className="text-right">
                  <div className="text-xl font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {a.finalScore.toFixed(1)}
                  </div>
                  <div className="flex items-center gap-3 justify-end mt-0.5">
                    <StatusLabel status={a.globalRating} />
                    <StatusLabel status={a.passStatus} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onEditAssessment && (
                    <button
                      type="button"
                      onClick={() => onEditAssessment(a)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Koreksi Nilai</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedAssessment(a)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Lihat Lembar Rubrik</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedAssessment && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Lembar Hasil Penilaian Station {selectedAssessment.stationNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedAssessment.stationName} · {formatDateTimeId(selectedAssessment.assessedAt)}
                </p>
              </div>
              <button
                onClick={() => setSelectedAssessment(null)}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Mahasiswa</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {selectedAssessment.studentName}
                  </div>
                  <div className="font-mono text-slate-500 dark:text-slate-400">
                    {selectedAssessment.studentIdentifier}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Dosen Penguji</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {selectedAssessment.examinerName}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Nilai Akhir Terbobot</div>
                  <div className="text-lg font-mono font-semibold text-teal-700 dark:text-teal-400 tabular-nums">
                    {selectedAssessment.finalScore.toFixed(1)}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    ({selectedAssessment.rawScore.toFixed(1)} / {selectedAssessment.maxRawScore.toFixed(1)}) × 100
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Keputusan (NBL {selectedAssessment.passingScore ?? 75})</div>
                  <div className="mt-1 space-y-1">
                    <StatusLabel status={selectedAssessment.passStatus} />
                    <div className="text-slate-600 dark:text-slate-300">
                      Rating: {selectedAssessment.globalRating}
                    </div>
                  </div>
                </div>
              </div>

              {selectedRubric ? (
                <div className="border border-slate-200 dark:border-slate-700 rounded-lg divide-y divide-slate-200 dark:divide-slate-700">
                  {selectedRubric.items.map((it) => {
                    const scored = selectedAssessment.itemScores[it.id];
                    const val = scored?.score ?? 0;
                    const weightedEarned = val * it.weight;
                    const weightedMax = it.maxScore * it.weight;
                    const label = it.scaleLabels[val] || `Skor ${val}`;
                    return (
                      <div key={it.id} className="p-3.5 flex items-start justify-between gap-4 text-xs">
                        <div className="space-y-1">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {it.orderIndex}. {it.title}{' '}
                            {it.isCritical && (
                              <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 ml-1">
                                [Langkah Kritis]
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">
                            {it.category} · Bobot {it.weight}x · {label}
                          </div>
                          {scored?.note && (
                            <div className="text-slate-700 dark:text-slate-300 italic">
                              Catatan: {scored.note}
                            </div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {val} / {it.maxScore}
                          </div>
                          <div className="font-mono text-[11px] text-teal-700 dark:text-teal-400 tabular-nums">
                            {weightedEarned.toFixed(1)} / {weightedMax.toFixed(1)} poin
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">Rincian item rubrik tidak tersedia.</p>
              )}

              {selectedAssessment.feedback && (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs space-y-1">
                  <div className="font-medium text-slate-700 dark:text-slate-300">Umpan Balik Penguji</div>
                  <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                    {selectedAssessment.feedback}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
