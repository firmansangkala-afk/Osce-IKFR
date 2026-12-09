import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { FilterBar, type FilterCriteria } from './FilterBar.tsx';
import { StatusLabel } from './StatusLabel.tsx';
import { formatDateId } from '../lib/exportUtils.ts';
import type { OsceExam, Rotation, Rubric, Semester, StudentRecap } from '../types/osce.ts';

interface StudentRecapViewProps {
  recaps: StudentRecap[];
  exams: OsceExam[];
  semesters: Semester[];
  rotations: Rotation[];
  rubrics: Rubric[];
  filters: FilterCriteria;
  onFiltersChange: (next: FilterCriteria) => void;
  onExportExcel: () => void;
  onExportPdf: () => void;
}

export function StudentRecapView({
  recaps,
  exams,
  semesters,
  rotations,
  rubrics,
  filters,
  onFiltersChange,
  onExportExcel,
  onExportPdf,
}: StudentRecapViewProps) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const summary = useMemo(() => {
    const total = recaps.length;
    const lulus = recaps.filter((r) => r.overallStatus === 'Lulus').length;
    const remedial = recaps.filter((r) => r.overallStatus === 'Remedial').length;
    const avg =
      total > 0 ? recaps.reduce((s, r) => s + r.averageScore, 0) / total : 0;
    return { total, lulus, remedial, avg };
  }, [recaps]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Peserta</div>
          <div className="text-2xl font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
            {summary.total}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Rata-Rata OSCE</div>
          <div className="text-2xl font-mono font-semibold text-teal-700 dark:text-teal-400 tabular-nums mt-1">
            {summary.avg.toFixed(1)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Lulus Semua Station</div>
          <div className="text-2xl font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
            {summary.lulus}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Perlu Remedial</div>
          <div className="text-2xl font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums mt-1">
            {summary.remedial}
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
        examiners={[]}
        hideExaminerAndStation
        statusOptions={['Semua', 'Lulus', 'Remedial', 'Tidak Lulus', 'Belum Lengkap']}
        onExportExcel={onExportExcel}
        onExportPdf={onExportPdf}
      />

      {recaps.length === 0 ? (
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Belum Ada Rekapitulasi Mahasiswa
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tempatkan peserta PPDS/mahasiswa pada sesi ujian OSCE IKFR-UH dan lakukan penilaian station untuk melihat rekapitulasi otomatis.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-4">Mahasiswa / PPDS</th>
                  <th className="py-3 px-4">Ujian &amp; Rotasi</th>
                  <th className="py-3 px-4 text-center">Progres Station</th>
                  <th className="py-3 px-4 text-center">Station Lulus</th>
                  <th className="py-3 px-4 text-right">Rata-Rata</th>
                  <th className="py-3 px-4">Status Akhir</th>
                  <th className="py-3 px-4 text-right">Rincian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {recaps.map((r) => {
                  const rowKey = `${r.examId || r.rotationId}_${r.studentId}`;
                  const isOpen = expandedKey === rowKey;
                  return (
                    <Fragment key={rowKey}>
                      <tr
                        onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{r.fullName}</div>
                          <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {r.identifier} · {r.cohort || '-'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800 dark:text-slate-200">{r.examName}</div>
                          <div className="text-slate-500 dark:text-slate-400">{r.rotationName}</div>
                        </td>
                        <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {r.completedStations} / {r.totalStations}
                        </td>
                        <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {r.passedStations}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {r.averageScore.toFixed(1)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusLabel status={r.overallStatus} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-medium">
                            <span>{isOpen ? 'Tutup' : 'Station'}</span>
                            {isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </span>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-50/70 dark:bg-slate-900/50">
                          <td colSpan={7} className="p-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                              {r.stationScores.map((st) => (
                                <div
                                  key={st.rubricId}
                                  className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-700 rounded-lg p-3.5 space-y-2"
                                >
                                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                                    <span>Station {st.stationNumber}</span>
                                    <span className="tabular-nums">NBL {st.passingScore}</span>
                                  </div>
                                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 min-h-[2rem]">
                                    {st.stationName}
                                  </div>
                                  <div className="flex items-baseline justify-between pt-1">
                                    <span className="text-xl font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                                      {st.finalScore !== null ? st.finalScore.toFixed(1) : '-'}
                                    </span>
                                    <StatusLabel status={st.passStatus || 'Belum Dinilai'} />
                                  </div>
                                  {st.finalScore !== null && (
                                    <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                      <div
                                        className={`h-full ${
                                          st.passStatus === 'Lulus'
                                            ? 'bg-emerald-600'
                                            : st.passStatus === 'Remedial'
                                            ? 'bg-amber-500'
                                            : 'bg-rose-600'
                                        }`}
                                        style={{ width: `${Math.min(100, st.finalScore)}%` }}
                                      />
                                    </div>
                                  )}
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {st.examinerName
                                      ? `${st.examinerName} · ${formatDateId(st.assessedAt)}`
                                      : 'Menunggu penilaian penguji'}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
