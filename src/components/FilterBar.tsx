import { FileSpreadsheet, FileText, RotateCcw, Search } from 'lucide-react';
import type { OsceExam, Rotation, Rubric, Semester, UserAccount } from '../types/osce.ts';

export interface FilterCriteria {
  examId: string;
  semesterId: string;
  rotationId: string;
  rubricId: string;
  examinerId: string;
  passStatus: string;
  dateFrom: string;
  dateTo: string;
  search: string;
}

interface FilterBarProps {
  filters: FilterCriteria;
  onChange: (next: FilterCriteria) => void;
  exams: OsceExam[];
  semesters: Semester[];
  rotations: Rotation[];
  rubrics: Rubric[];
  examiners: UserAccount[];
  hideExaminerAndStation?: boolean;
  hideExaminerFilter?: boolean;
  statusOptions?: string[];
  onExportExcel?: () => void;
  onExportPdf?: () => void;
}

export function FilterBar({
  filters,
  onChange,
  exams,
  semesters,
  rotations,
  rubrics,
  examiners,
  hideExaminerAndStation = false,
  hideExaminerFilter = false,
  statusOptions = ['Semua', 'Lulus', 'Remedial', 'Tidak Lulus'],
  onExportExcel,
  onExportPdf,
}: FilterBarProps) {
  const filteredRotations = filters.semesterId
    ? rotations.filter((r) => r.semesterId === filters.semesterId)
    : rotations;

  const filteredExams = filters.rotationId
    ? exams.filter((e) => e.rotationId === filters.rotationId)
    : filters.semesterId
    ? exams.filter((e) => e.semesterId === filters.semesterId)
    : exams;

  const filteredRubrics = filters.examId
    ? rubrics.filter((rb) => rb.examId === filters.examId)
    : filters.rotationId
    ? rubrics.filter((rb) => rb.rotationId === filters.rotationId)
    : rubrics;

  const handleReset = () => {
    onChange({
      examId: '',
      semesterId: '',
      rotationId: '',
      rubricId: '',
      examinerId: '',
      passStatus: 'Semua',
      dateFrom: '',
      dateTo: '',
      search: '',
    });
  };

  const selectClass =
    'px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-teal-600 dark:focus:border-teal-500';

  return (
    <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 no-print">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder="Cari nama peserta, NIM, ujian, station..."
            value={filters.search}
            onChange={(e) => onChange({ ...filters, search: e.target.value })}
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-teal-600 dark:focus:border-teal-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filter</span>
          </button>

          {onExportExcel && (
            <button
              type="button"
              onClick={onExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Ekspor Excel</span>
            </button>
          )}

          {onExportPdf && (
            <button
              type="button"
              onClick={onExportPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Ekspor PDF</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5 pt-1">
        <select
          value={filters.examId}
          onChange={(e) => onChange({ ...filters, examId: e.target.value, rubricId: '' })}
          className={`${selectClass} xl:col-span-2`}
          aria-label="Filter Nama Ujian OSCE"
        >
          <option value="">Semua Nama Ujian OSCE</option>
          {filteredExams.map((ex) => (
            <option key={ex.id} value={ex.id}>
              {ex.examName}
            </option>
          ))}
        </select>

        <select
          value={filters.semesterId}
          onChange={(e) =>
            onChange({
              ...filters,
              semesterId: e.target.value,
              rotationId: '',
              examId: '',
              rubricId: '',
            })
          }
          className={selectClass}
          aria-label="Filter Semester"
        >
          <option value="">Semua Semester</option>
          {semesters.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={filters.rotationId}
          onChange={(e) =>
            onChange({ ...filters, rotationId: e.target.value, examId: '', rubricId: '' })
          }
          className={selectClass}
          aria-label="Filter Rotasi Akademik"
        >
          <option value="">Semua Rotasi</option>
          {filteredRotations.map((r) => (
            <option key={r.id} value={r.id}>
              {r.code} — {r.name}
            </option>
          ))}
        </select>

        {!hideExaminerAndStation && (
          <>
            <select
              value={filters.rubricId}
              onChange={(e) => onChange({ ...filters, rubricId: e.target.value })}
              className={selectClass}
              aria-label="Filter Station"
            >
              <option value="">Semua Station</option>
              {filteredRubrics.map((rb) => (
                <option key={rb.id} value={rb.id}>
                  Station {rb.stationNumber}: {rb.stationName}
                </option>
              ))}
            </select>

            {!hideExaminerFilter && (
              <select
                value={filters.examinerId}
                onChange={(e) => onChange({ ...filters, examinerId: e.target.value })}
                className={selectClass}
                aria-label="Filter Dosen Penguji"
              >
                <option value="">Semua Penguji</option>
                {examiners.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.fullName}
                  </option>
                ))}
              </select>
            )}
          </>
        )}

        <select
          value={filters.passStatus}
          onChange={(e) => onChange({ ...filters, passStatus: e.target.value })}
          className={selectClass}
          aria-label="Filter Status Kelulusan"
        >
          {statusOptions.map((st) => (
            <option key={st} value={st}>
              Status: {st}
            </option>
          ))}
        </select>
      </div>

      {!hideExaminerAndStation && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <span>Rentang Tanggal Ujian:</span>
          <input
            type="date"
            value={filters.dateFrom}
            onChange={(e) => onChange({ ...filters, dateFrom: e.target.value })}
            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-teal-600"
          />
          <span>s/d</span>
          <input
            type="date"
            value={filters.dateTo}
            onChange={(e) => onChange({ ...filters, dateTo: e.target.value })}
            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-teal-600"
          />
        </div>
      )}
    </div>
  );
}
