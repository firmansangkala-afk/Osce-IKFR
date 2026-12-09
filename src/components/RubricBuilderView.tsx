import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Copy,
  Edit3,
  Layers,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api.ts';
import type { OsceExam, Rotation, Rubric, UserAccount } from '../types/osce.ts';

interface RubricBuilderViewProps {
  token: string;
  currentUser: UserAccount;
  exams: OsceExam[];
  rotations: Rotation[];
  rubrics: Rubric[];
  onRefresh: () => Promise<void>;
}

interface DraftItem {
  id?: string;
  category: string;
  title: string;
  description: string;
  maxScore: number;
  weight: number;
  isCritical: boolean;
  scaleLabels: string[];
}

function defaultScaleLabels(maxScore: number): string[] {
  if (maxScore === 1) return ['Tidak dilakukan', 'Dilakukan dengan tepat'];
  if (maxScore === 2) return ['Tidak dilakukan', 'Dilakukan kurang lengkap', 'Dilakukan lengkap & tepat'];
  if (maxScore === 3) {
    return ['Tidak dilakukan', 'Dilakukan minimal', 'Dilakukan cukup baik', 'Dilakukan sempurna'];
  }
  return Array.from({ length: maxScore + 1 }, (_, i) => `Skor ${i}`);
}

export function RubricBuilderView({
  token,
  currentUser,
  exams,
  rotations,
  rubrics,
  onRefresh,
}: RubricBuilderViewProps) {
  const [selectedExamId, setSelectedExamId] = useState<string>(exams[0]?.id || '');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);

  const [examId, setExamId] = useState(exams[0]?.id || '');
  const [rotationId, setRotationId] = useState(rotations[0]?.id || '');
  const [stationNumber, setStationNumber] = useState(1);
  const [stationName, setStationName] = useState('');
  const [clinicalDomain, setClinicalDomain] = useState('Neurorehabilitasi (IKFR)');
  const [scenario, setScenario] = useState('');
  const [examinerInstructions, setExaminerInstructions] = useState('');
  const [spInstructions, setSpInstructions] = useState('');
  const [equipmentList, setEquipmentList] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [passingScore, setPassingScore] = useState(75);
  const [items, setItems] = useState<DraftItem[]>([
    {
      category: 'Komunikasi & Profesionalisme',
      title: 'Salam, perkenalan diri, dan informed consent pemeriksaan rehabilitasi',
      description: '',
      maxScore: 2,
      weight: 1,
      isCritical: false,
      scaleLabels: defaultScaleLabels(2),
    },
  ]);

  const [customStationCount, setCustomStationCount] = useState<number>(
    exams.find((e) => e.id === selectedExamId)?.stationCount || 4
  );
  const [scaffolding, setScaffolding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [cloneSource, setCloneSource] = useState<Rubric | null>(null);
  const [cloneTargetExamId, setCloneTargetExamId] = useState('');

  const activeExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const filteredRubrics = useMemo(
    () =>
      rubrics
        .filter((rb) => (selectedExamId ? rb.examId === selectedExamId : true))
        .sort((a, b) => a.stationNumber - b.stationNumber),
    [rubrics, selectedExamId]
  );

  const draftWeightSummary = useMemo(() => {
    const totalWeight = items.reduce((sum, it) => sum + (Number(it.weight) || 0), 0);
    const totalMaxWeighted = items.reduce(
      (sum, it) => sum + (Number(it.maxScore) || 0) * (Number(it.weight) || 0),
      0
    );
    const criticalCount = items.filter((it) => it.isCritical).length;
    return { totalWeight, totalMaxWeighted, criticalCount };
  }, [items]);

  const handleExamSelect = (nextId: string) => {
    setSelectedExamId(nextId);
    const ex = exams.find((e) => e.id === nextId);
    if (ex) setCustomStationCount(ex.stationCount);
  };

  const handleScaffoldStations = async () => {
    if (!selectedExamId) return;
    setScaffolding(true);
    try {
      await apiRequest(`/api/exams/${selectedExamId}/scaffold-stations`, {
        method: 'POST',
        token,
        body: { stationCount: customStationCount },
      });
      await onRefresh();
    } finally {
      setScaffolding(false);
    }
  };

  const openNewForm = (presetStationNumber?: number) => {
    const targetEx = activeExam || exams[0];
    const nextNum =
      presetStationNumber ||
      filteredRubrics.reduce((m, r) => Math.max(m, r.stationNumber), 0) + 1;
    setEditingId(null);
    setExamId(targetEx?.id || '');
    setRotationId(targetEx?.rotationId || rotations[0]?.id || '');
    setStationNumber(nextNum);
    setStationName(`Station ${nextNum} — `);
    setClinicalDomain('Rehabilitasi Medik (IKFR)');
    setScenario('');
    setExaminerInstructions('');
    setSpInstructions('');
    setEquipmentList('');
    setDurationMinutes(targetEx?.timerDurationMinutes || 10);
    setPassingScore(75);
    setItems([
      {
        category: 'Komunikasi & Profesionalisme',
        title: 'Salam, perkenalan diri, dan informed consent pemeriksaan rehabilitasi',
        description: '',
        maxScore: 2,
        weight: 1,
        isCritical: false,
        scaleLabels: defaultScaleLabels(2),
      },
    ]);
    setError('');
    setIsFormOpen(true);
  };

  const openEditForm = (rb: Rubric) => {
    setEditingId(rb.id);
    setExamId(rb.examId || '');
    setRotationId(rb.rotationId);
    setStationNumber(rb.stationNumber);
    setStationName(rb.stationName);
    setClinicalDomain(rb.clinicalDomain);
    setScenario(rb.scenario);
    setExaminerInstructions(rb.examinerInstructions || '');
    setSpInstructions(rb.spInstructions || '');
    setEquipmentList(rb.equipmentList || '');
    setDurationMinutes(rb.durationMinutes);
    setPassingScore(rb.passingScore);
    setItems(
      rb.items.map((it) => ({
        id: it.id,
        category: it.category,
        title: it.title,
        description: it.description,
        maxScore: it.maxScore,
        weight: it.weight,
        isCritical: Boolean(it.isCritical),
        scaleLabels: [...it.scaleLabels],
      }))
    );
    setError('');
    setIsFormOpen(true);
  };

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      {
        category: 'Pemeriksaan Fisik & Fungsional IKFR',
        title: '',
        description: '',
        maxScore: 2,
        weight: 1,
        isCritical: false,
        scaleLabels: defaultScaleLabels(2),
      },
    ]);
  };

  const updateItem = (idx: number, patch: Partial<DraftItem>) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const next = { ...it, ...patch };
        if (patch.maxScore !== undefined && patch.maxScore !== it.maxScore) {
          const updatedLabels: string[] = [];
          for (let s = 0; s <= patch.maxScore; s++) {
            updatedLabels.push(
              it.scaleLabels[s] || defaultScaleLabels(patch.maxScore)[s] || `Skor ${s}`
            );
          }
          next.scaleLabels = updatedLabels;
        }
        return next;
      })
    );
  };

  const moveItem = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    setItems(copy);
  };

  const removeItem = (idx: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    setError('');
    if ((!examId && !rotationId) || !stationName.trim()) {
      setError('Ujian OSCE dan nama station wajib diisi.');
      return;
    }
    const validItems = items.filter((it) => it.title.trim().length > 0);
    if (validItems.length === 0) {
      setError('Minimal harus ada 1 aspek penilaian dengan judul terisi.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        examId: examId || null,
        rotationId,
        stationNumber,
        stationName,
        clinicalDomain,
        scenario,
        examinerInstructions,
        spInstructions,
        equipmentList,
        durationMinutes,
        passingScore,
        items: validItems,
      };
      if (editingId) {
        await apiRequest(`/api/rubrics/${editingId}`, { method: 'PUT', token, body: payload });
      } else {
        await apiRequest('/api/rubrics', { method: 'POST', token, body: payload });
      }
      await onRefresh();
      setIsFormOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal menyimpan rubrik.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRubric = async (id: string) => {
    await apiRequest(`/api/rubrics/${id}`, { method: 'DELETE', token });
    await onRefresh();
  };

  const handleClone = async () => {
    if (!cloneSource || !cloneTargetExamId) return;
    await apiRequest(`/api/rubrics/${cloneSource.id}/clone`, {
      method: 'POST',
      token,
      body: { targetExamId: cloneTargetExamId },
    });
    setCloneSource(null);
    await onRefresh();
  };

  const stationSlots = useMemo(() => {
    if (!activeExam) return [];
    const total = Math.max(activeExam.stationCount, filteredRubrics.length);
    return Array.from({ length: total }, (_, idx) => {
      const num = idx + 1;
      const rubric = filteredRubrics.find((r) => r.stationNumber === num) || null;
      return { num, rubric };
    });
  }, [activeExam, filteredRubrics]);

  const inputBase =
    'px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-teal-600 dark:focus:border-teal-500';

  return (
    <div className="space-y-5">
      {/* Top Exam & Station Count Configuration Bar */}
      <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Pilih Ujian OSCE IKFR-UH
            </label>
            <select
              value={selectedExamId}
              onChange={(e) => handleExamSelect(e.target.value)}
              className={`${inputBase} min-w-[260px]`}
            >
              <option value="">Semua Ujian OSCE</option>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.examName} ({ex.stationCount} Station)
                </option>
              ))}
            </select>
          </div>

          {activeExam && (
            <div className="flex items-end gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Jumlah Station (1–30)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={customStationCount}
                  onChange={(e) =>
                    setCustomStationCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))
                  }
                  className={`${inputBase} w-24 font-mono`}
                />
              </div>
              <button
                type="button"
                disabled={scaffolding}
                onClick={handleScaffoldStations}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 border border-teal-200 dark:border-teal-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{scaffolding ? 'Menyiapkan...' : 'Terapkan Slot Station'}</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => openNewForm()}
          disabled={exams.length === 0 && rotations.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah Station Manual</span>
        </button>
      </div>

      {/* Interactive Station Map when an Exam is selected */}
      {activeExam && (
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Peta Sirkuit Station: {activeExam.examName}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Klik setiap station untuk mengisi rubrik penilaian IKFR-UH, bobot butir, skenario, alat rehabilitasi, dan langkah kritis.
              </p>
            </div>
            <div className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
              {filteredRubrics.length} / {activeExam.stationCount} Station Terisi
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {stationSlots.map(({ num, rubric }) => {
              const totalWeighted = rubric
                ? rubric.items.reduce((s, it) => s + it.maxScore * it.weight, 0)
                : 0;
              return (
                <div
                  key={num}
                  className={`border rounded-xl p-4 flex flex-col justify-between gap-3 transition-colors ${
                    rubric
                      ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#16212B] hover:border-teal-300 dark:hover:border-teal-700'
                      : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-teal-800 dark:text-teal-400">
                        Station {num}
                      </span>
                      {rubric && (
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {rubric.durationMinutes} mnt · NBL {rubric.passingScore}
                        </span>
                      )}
                    </div>
                    {rubric ? (
                      <>
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">
                          {rubric.stationName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {rubric.clinicalDomain} · {rubric.items.length} aspek (maks {totalWeighted.toFixed(1)} poin)
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
                        Belum ada rubrik untuk Station {num}.
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/70">
                    {rubric ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditForm(rubric)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 rounded-md transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Isi / Edit Rubrik</span>
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setCloneSource(rubric);
                              setCloneTargetExamId(exams[0]?.id || '');
                            }}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                            title="Salin ke ujian lain"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          {currentUser.role === 'admin' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRubric(rubric.id)}
                              className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                              title="Hapus station"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openNewForm(num)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Buat Rubrik Station {num}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* All Rubrics List when "Semua Ujian OSCE" selected */}
      {!activeExam && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredRubrics.map((rb) => (
            <div
              key={rb.id}
              className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Station {rb.stationNumber} · {rb.clinicalDomain}
                  </span>
                  <span className="font-mono tabular-nums">
                    {rb.durationMinutes} mnt · NBL {rb.passingScore}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {rb.stationName}
                </h3>
                <div className="text-xs text-teal-700 dark:text-teal-400 font-medium">
                  {rb.examName || rb.rotationName}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                    {rb.items.length}
                  </span>{' '}
                  aspek penilaian terbobot
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => openEditForm(rb)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 border border-teal-200 dark:border-teal-800 rounded-lg"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Rubrik</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Manual Rubric Editor Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {editingId ? `Edit Rubrik Station ${stationNumber}` : 'Input Rubrik Station OSCE IKFR-UH'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Lengkapi skenario klinis rehabilitasi medik, instruksi penguji, pasien standar, peralatan, dan bobot penilaian manual.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              {error && (
                <div className="p-3 text-xs font-medium text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Ujian OSCE
                  </label>
                  <select
                    value={examId}
                    onChange={(e) => {
                      setExamId(e.target.value);
                      const found = exams.find((x) => x.id === e.target.value);
                      if (found) setRotationId(found.rotationId);
                    }}
                    className={`${inputBase} w-full`}
                  >
                    {exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.examName} ({ex.rotationName})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nomor Station
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={stationNumber}
                    onChange={(e) => setStationNumber(Number(e.target.value) || 1)}
                    className={`${inputBase} w-full font-mono`}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nama Station / Kompetensi IKFR-UH
                  </label>
                  <input
                    type="text"
                    placeholder="Contoh: Pemeriksaan MMT, Spastisitas & Peresepan AFO Stroke"
                    value={stationName}
                    onChange={(e) => setStationName(e.target.value)}
                    className={`${inputBase} w-full`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Bidang / Divisi IKFR
                  </label>
                  <input
                    type="text"
                    placeholder="Neurorehabilitasi / Muskuloskeletal / Pediatri / Kardiorespirasi"
                    value={clinicalDomain}
                    onChange={(e) => setClinicalDomain(e.target.value)}
                    className={`${inputBase} w-full`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Durasi Station (Menit)
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={60}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value) || 10)}
                    className={`${inputBase} w-full font-mono`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nilai Batas Lulus / NBL (0–100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={passingScore}
                    onChange={(e) => setPassingScore(Number(e.target.value) || 75)}
                    className={`${inputBase} w-full font-mono`}
                  />
                </div>
              </div>

              {/* Standard OSCE Station Briefing Fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Skenario Klinis &amp; Tugas Peserta
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Skenario pasien rehabilitasi medik yang dibaca kandidat sebelum masuk station..."
                    value={scenario}
                    onChange={(e) => setScenario(e.target.value)}
                    className={`${inputBase} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Instruksi Khusus Penguji
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Langkah kritis & aspek evaluasi ICF / fungsional yang wajib diamati..."
                    value={examinerInstructions}
                    onChange={(e) => setExaminerInstructions(e.target.value)}
                    className={`${inputBase} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Skenario Pasien Standar (SP)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Peran, keterbatasan gerak/nyeri, atau respons pasien standar..."
                    value={spInstructions}
                    onChange={(e) => setSpInstructions(e.target.value)}
                    className={`${inputBase} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Daftar Alat &amp; Bahan Station IKFR
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Contoh: Goniometer, palu refleks, AFO, kruk aksila, oksimeter, bed periksa..."
                    value={equipmentList}
                    onChange={(e) => setEquipmentList(e.target.value)}
                    className={`${inputBase} w-full`}
                  />
                </div>
              </div>

              {/* Manual Rubric Items */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Aspek Penilaian Manual ({items.length})
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                      Total Bobot: {draftWeightSummary.totalWeight.toFixed(1)} · Total Skor Maks Terbobot:{' '}
                      {draftWeightSummary.totalMaxWeighted.toFixed(1)} · Langkah Kritis: {draftWeightSummary.criticalCount}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addItem}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 border border-teal-200 dark:border-teal-800 rounded-lg transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Aspek</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {items.map((item, idx) => (
                    <div
                      key={idx}
                      className="border border-slate-200 dark:border-slate-700 rounded-lg p-4 bg-slate-50/60 dark:bg-slate-900/60 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-200">
                            Aspek #{idx + 1}
                          </span>
                          <label className="inline-flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={item.isCritical}
                              onChange={(e) => updateItem(idx, { isCritical: e.target.checked })}
                              className="rounded border-slate-300 dark:border-slate-600 text-amber-600"
                            />
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>Langkah Kritis (Skor 0 = Tidak Lulus)</span>
                          </label>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveItem(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveItem(idx, 1)}
                            disabled={idx === items.length - 1}
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeItem(idx)}
                            disabled={items.length <= 1}
                            className="p-1 text-rose-600 dark:text-rose-400 hover:text-rose-800 disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Kategori
                          </label>
                          <input
                            type="text"
                            value={item.category}
                            onChange={(e) => updateItem(idx, { category: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                          />
                        </div>
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Judul Aspek
                          </label>
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) => updateItem(idx, { title: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                          />
                        </div>
                        <div className="sm:col-span-3 grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Skor Maks
                            </label>
                            <select
                              value={item.maxScore}
                              onChange={(e) => updateItem(idx, { maxScore: Number(e.target.value) })}
                              className="w-full px-2 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                            >
                              {[1, 2, 3, 4, 5].map((n) => (
                                <option key={n} value={n}>
                                  0–{n}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Bobot (0.5–100)
                            </label>
                            <input
                              type="number"
                              step={0.5}
                              min={0.5}
                              max={100}
                              value={item.weight}
                              onChange={(e) =>
                                updateItem(idx, { weight: Math.max(0.5, Number(e.target.value) || 1) })
                              }
                              className="w-full px-2 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                            />
                          </div>
                        </div>
                      </div>

                      <input
                        type="text"
                        placeholder="Deskripsi observasi penguji (opsional)..."
                        value={item.description}
                        onChange={(e) => updateItem(idx, { description: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-md"
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                        {Array.from({ length: item.maxScore + 1 }, (_, s) => (
                          <div key={s}>
                            <label className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-0.5">
                              Label Skor {s}
                            </label>
                            <input
                              type="text"
                              value={item.scaleLabels[s] || ''}
                              onChange={(e) => {
                                const nextLabels = [...item.scaleLabels];
                                nextLabels[s] = e.target.value;
                                updateItem(idx, { scaleLabels: nextLabels });
                              }}
                              className="w-full px-2 py-1 text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3 bg-slate-50 dark:bg-slate-900/80">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Menyimpan...' : 'Simpan Rubrik Station'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clone Rubric Modal */}
      {cloneSource && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Salin Rubrik ke Ujian Lain
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Salin &ldquo;{cloneSource.stationName}&rdquo; beserta {cloneSource.items.length} butir penilaiannya ke ujian OSCE tujuan.
            </p>
            <select
              value={cloneTargetExamId}
              onChange={(e) => setCloneTargetExamId(e.target.value)}
              className={`${inputBase} w-full`}
            >
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.examName} ({ex.rotationName})
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCloneSource(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleClone}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
              >
                Salin Rubrik
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
