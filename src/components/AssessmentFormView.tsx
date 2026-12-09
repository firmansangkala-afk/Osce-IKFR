import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellRing,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Timer,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api.ts';
import { playOsceBell, unlockOsceAudio } from '../lib/soundUtils.ts';
import type {
  Assessment,
  ExamStatus,
  ExamTimerState,
  GlobalRating,
  OsceExam,
  PassStatus,
  Rubric,
  SystemSettings,
  UserAccount,
} from '../types/osce.ts';

export interface AssessmentEditTarget {
  examId?: string | null;
  rubricId: string;
  studentId: string;
}

interface AssessmentFormViewProps {
  token: string;
  currentUser: UserAccount;
  settings: SystemSettings;
  exams: OsceExam[];
  rubrics: Rubric[];
  users: UserAccount[];
  existingAssessments: Assessment[];
  editTarget?: AssessmentEditTarget | null;
  onClearEditTarget?: () => void;
  onSubmitted: () => Promise<void>;
  onNavigateToRubrics: () => void;
}

function computeCountdownSeconds(timer: ExamTimerState | null, clockOffsetMs: number): number {
  if (!timer) return 0;
  if (timer.timerStatus !== 'running' || !timer.timerStartedAt) {
    return Math.max(0, timer.timerRemainingSeconds);
  }
  const startedMs = Date.parse(timer.timerStartedAt);
  if (Number.isNaN(startedMs)) return Math.max(0, timer.timerRemainingSeconds);
  const adjustedNowMs = Date.now() - clockOffsetMs;
  const elapsedSec = Math.max(0, Math.floor((adjustedNowMs - startedMs) / 1000));
  return Math.max(0, timer.timerRemainingSeconds - elapsedSec);
}

function formatSecClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function AssessmentFormView({
  token,
  currentUser,
  settings,
  exams,
  rubrics,
  users,
  existingAssessments,
  editTarget,
  onClearEditTarget,
  onSubmitted,
  onNavigateToRubrics,
}: AssessmentFormViewProps) {
  const [selectedExamId, setSelectedExamId] = useState<string>(
    exams.find((e) => e.status === 'berlangsung')?.id || exams[0]?.id || ''
  );

  const activeExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || exams[0] || null,
    [exams, selectedExamId]
  );

  useEffect(() => {
    if (!selectedExamId && exams[0]?.id) {
      setSelectedExamId(exams.find((e) => e.status === 'berlangsung')?.id || exams[0].id);
    }
  }, [exams, selectedExamId]);

  const examRubrics = useMemo(() => {
    if (!activeExam) return [];
    return rubrics
      .filter(
        (rb) =>
          (rb.examId === activeExam.id || (!rb.examId && rb.rotationId === activeExam.rotationId)) &&
          rb.stationNumber <= activeExam.stationCount
      )
      .sort((a, b) => a.stationNumber - b.stationNumber);
  }, [activeExam, rubrics]);

  const myAssignedStations = useMemo(() => {
    if (!activeExam || currentUser.role === 'admin') return null;
    if (activeExam.examiners.length === 0) return null;
    const entry = activeExam.examiners.find((ex) => ex.examinerId === currentUser.id);
    if (!entry) return []; // Not assigned to this exam
    return entry.stationNumbers; // Empty array means all stations allowed
  }, [activeExam, currentUser.id, currentUser.role]);

  const allowedRubrics = useMemo(() => {
    if (currentUser.role === 'admin' || myAssignedStations === null) return examRubrics;
    if (myAssignedStations.length === 0) {
      const inExaminers = activeExam?.examiners.some((ex) => ex.examinerId === currentUser.id);
      return inExaminers ? examRubrics : [];
    }
    return examRubrics.filter((rb) => myAssignedStations.includes(rb.stationNumber));
  }, [activeExam?.examiners, currentUser.id, currentUser.role, examRubrics, myAssignedStations]);

  const [selectedRubricId, setSelectedRubricId] = useState<string>('');
  const activeRubric = useMemo(
    () => examRubrics.find((r) => r.id === selectedRubricId) || allowedRubrics[0] || examRubrics[0] || null,
    [allowedRubrics, examRubrics, selectedRubricId]
  );

  useEffect(() => {
    if (examRubrics.length > 0 && !examRubrics.some((r) => r.id === selectedRubricId)) {
      setSelectedRubricId(allowedRubrics[0]?.id || examRubrics[0].id);
    }
  }, [allowedRubrics, examRubrics, selectedRubricId]);

  // Auto-advance station toggle when moving between students
  const [autoRotateStation, setAutoRotateStation] = useState<boolean>(true);

  // Ordered student queue from activeExam.students (#1, #2, #3...)
  const orderedStudents = useMemo(() => {
    const allMhs = users.filter((u) => u.role === 'mahasiswa' && u.isActive);
    if (!activeExam || activeExam.students.length === 0) {
      return allMhs.map((m, idx) => ({
        studentId: m.id,
        queueOrder: idx + 1,
        fullName: m.fullName,
        identifier: m.identifier,
        sessionGroup: m.departmentOrCohort,
      }));
    }
    return [...activeExam.students]
      .sort((a, b) => a.queueOrder - b.queueOrder)
      .map((s) => ({
        studentId: s.studentId,
        queueOrder: s.queueOrder,
        fullName: s.fullName || '',
        identifier: s.identifier || '',
        sessionGroup: s.sessionGroup || s.departmentOrCohort || '',
      }));
  }, [activeExam, users]);

  const examiners = useMemo(() => {
    const allStaff = users.filter((u) => (u.role === 'dosen' || u.role === 'admin') && u.isActive);
    if (activeExam && activeExam.examiners.length > 0) {
      const ids = new Set(activeExam.examiners.map((e) => e.examinerId));
      return allStaff.filter((s) => ids.has(s.id) || s.role === 'admin');
    }
    return allStaff;
  }, [activeExam, users]);

  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [selectedExaminerId, setSelectedExaminerId] = useState<string>(currentUser.id);
  const [itemScores, setItemScores] = useState<Record<string, { score: number | null; note: string }>>({});
  const [globalRating, setGlobalRating] = useState<GlobalRating | null>(null);
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [briefTab, setBriefTab] = useState<'scenario' | 'examiner' | 'sp' | 'equipment'>('scenario');
  const [showWeightBreakdown, setShowWeightBreakdown] = useState(false);

  // Jump directly to target assessment when clicking Edit / Koreksi from Grades/History
  useEffect(() => {
    if (!editTarget) return;
    if (editTarget.examId) setSelectedExamId(editTarget.examId);
    setSelectedRubricId(editTarget.rubricId);
    setSelectedStudentId(editTarget.studentId);
    setBanner(null);
    onClearEditTarget?.();
  }, [editTarget, onClearEditTarget]);

  // Server-Synchronized OSCE Timer State
  const [syncedTimer, setSyncedTimer] = useState<ExamTimerState | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [liveRemaining, setLiveRemaining] = useState(600);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const warnedRunKeyRef = useRef<string>('');
  const endedRunKeyRef = useRef<string>('');
  const [timerBusy, setTimerBusy] = useState(false);

  const bellOptions = useMemo(
    () => ({
      volumePercent: settings.bellVolumePercent ?? 135,
      customWarningAudioUrl: settings.customWarningAudioDataUrl,
      customEndAudioUrl: settings.customEndAudioDataUrl,
    }),
    [settings.bellVolumePercent, settings.customEndAudioDataUrl, settings.customWarningAudioDataUrl]
  );

  const syncTimerNow = useCallback(async () => {
    if (!activeExam) return;
    try {
      const res = await apiRequest<{ timer: ExamTimerState; examStatus: ExamStatus }>(
        `/api/exams/${activeExam.id}/timer`,
        { token }
      );
      const serverMs = Date.parse(res.timer.serverNow);
      const offset = Number.isNaN(serverMs) ? 0 : Date.now() - serverMs;
      setClockOffsetMs(offset);
      setSyncedTimer(res.timer);
      setLiveRemaining(computeCountdownSeconds(res.timer, offset));
    } catch {
      // Fallback to activeExam embedded timer fields
      if (activeExam) {
        const fallback: ExamTimerState = {
          examId: activeExam.id,
          stationCount: activeExam.stationCount,
          timerDurationMinutes: activeExam.timerDurationMinutes,
          timerStatus: activeExam.timerStatus,
          timerStartedAt: activeExam.timerStartedAt,
          timerRemainingSeconds: activeExam.timerRemainingSeconds,
          timerWarningSeconds: activeExam.timerWarningSeconds,
          liveRemainingSeconds: activeExam.liveRemainingSeconds,
          serverNow: activeExam.serverNow,
        };
        setSyncedTimer(fallback);
        setLiveRemaining(fallback.liveRemainingSeconds);
      }
    }
  }, [activeExam, token]);

  useEffect(() => {
    if (!activeExam) return;
    syncTimerNow();
    const pollId = window.setInterval(syncTimerNow, 2000);
    return () => window.clearInterval(pollId);
  }, [activeExam, syncTimerNow]);

  useEffect(() => {
    if (!syncedTimer) return;
    const tick = () => {
      const rem = computeCountdownSeconds(syncedTimer, clockOffsetMs);
      setLiveRemaining(rem);

      const runKey = `${syncedTimer.examId}_${syncedTimer.timerStartedAt || 'idle'}_${syncedTimer.timerDurationMinutes}`;
      if (syncedTimer.timerStatus === 'running' && soundEnabled) {
        if (
          syncedTimer.timerWarningSeconds > 0 &&
          rem > 0 &&
          rem <= syncedTimer.timerWarningSeconds &&
          warnedRunKeyRef.current !== runKey
        ) {
          warnedRunKeyRef.current = runKey;
          playOsceBell('warning', bellOptions);
        }
        if (rem === 0 && endedRunKeyRef.current !== runKey) {
          endedRunKeyRef.current = runKey;
          playOsceBell('end', bellOptions);
        }
      }
    };

    tick();
    const tickId = window.setInterval(tick, 500);
    return () => window.clearInterval(tickId);
  }, [bellOptions, clockOffsetMs, soundEnabled, syncedTimer]);

  const handleAdminTimerAction = async (action: 'start' | 'pause' | 'reset') => {
    if (!activeExam || currentUser.role !== 'admin') return;
    unlockOsceAudio();
    setAudioUnlocked(true);
    setTimerBusy(true);
    try {
      const res = await apiRequest<{ timer: ExamTimerState }>(
        `/api/exams/${activeExam.id}/timer`,
        {
          method: 'POST',
          token,
          body: { action },
        }
      );
      const serverMs = Date.parse(res.timer.serverNow);
      const offset = Number.isNaN(serverMs) ? 0 : Date.now() - serverMs;
      setClockOffsetMs(offset);
      setSyncedTimer(res.timer);
      setLiveRemaining(computeCountdownSeconds(res.timer, offset));
      if (action === 'reset') {
        warnedRunKeyRef.current = '';
        endedRunKeyRef.current = '';
      }
    } finally {
      setTimerBusy(false);
    }
  };

  useEffect(() => {
    if (orderedStudents.length > 0 && !orderedStudents.some((s) => s.studentId === selectedStudentId)) {
      setSelectedStudentId(orderedStudents[0].studentId);
    }
  }, [orderedStudents, selectedStudentId]);

  // Existing assessment lookup for (activeRubric.id, selectedStudentId) scoped to current examiner for 'dosen'
  const existingRecord = useMemo(() => {
    if (!activeRubric || !selectedStudentId) return null;
    return (
      existingAssessments.find(
        (a) =>
          a.rubricId === activeRubric.id &&
          a.studentId === selectedStudentId &&
          (currentUser.role === 'admin' || a.examinerId === currentUser.id)
      ) || null
    );
  }, [activeRubric, currentUser.id, currentUser.role, existingAssessments, selectedStudentId]);

  const buildEmptyItemScores = useCallback((rubric: Rubric | null) => {
    const empty: Record<string, { score: number | null; note: string }> = {};
    if (!rubric) return empty;
    for (const item of rubric.items) {
      empty[item.id] = { score: null, note: '' };
    }
    return empty;
  }, []);

  // Hydrate rubric item scores whenever switching station or student:
  // Unassessed students ALWAYS start blank (score: null, globalRating: null) — never pre-selected!
  useEffect(() => {
    if (!activeRubric) return;
    if (existingRecord) {
      const hydrated: Record<string, { score: number | null; note: string }> = {};
      for (const item of activeRubric.items) {
        const saved = existingRecord.itemScores?.[item.id];
        hydrated[item.id] = {
          score:
            saved && typeof saved.score === 'number'
              ? Math.max(0, Math.min(item.maxScore, Number(saved.score)))
              : null,
          note: saved?.note || '',
        };
      }
      setItemScores(hydrated);
      setGlobalRating(existingRecord.globalRating || null);
      setFeedback(existingRecord.feedback || '');
      if (existingRecord.examinerId && currentUser.role === 'admin') {
        setSelectedExaminerId(existingRecord.examinerId);
      }
    } else {
      setItemScores(buildEmptyItemScores(activeRubric));
      setGlobalRating(null);
      setFeedback('');
    }
  }, [activeRubric, selectedStudentId, existingRecord, currentUser.role, buildEmptyItemScores]);

  // Weighted rubric evaluation matching server.ts identically
  const { rawScore, maxRawScore, finalScore, criticalFailed, estimatedPass, unscoredCount } = useMemo(() => {
    if (!activeRubric) {
      return {
        rawScore: 0,
        maxRawScore: 0,
        finalScore: 0,
        criticalFailed: false,
        estimatedPass: 'Belum Dinilai' as string,
        unscoredCount: 0,
      };
    }
    let raw = 0;
    let maxRaw = 0;
    let critFail = false;
    let missing = 0;
    for (const item of activeRubric.items) {
      const sc = itemScores[item.id]?.score;
      maxRaw += item.maxScore * item.weight;
      if (sc === null || sc === undefined) {
        missing++;
      } else {
        raw += sc * item.weight;
        if (item.isCritical && sc === 0) critFail = true;
      }
    }
    const pct = maxRaw > 0 ? Math.round((raw / maxRaw) * 1000) / 10 : 0;
    if (missing > 0 || !globalRating) {
      return {
        rawScore: raw,
        maxRawScore: maxRaw,
        finalScore: pct,
        criticalFailed: critFail,
        estimatedPass: 'Belum Lengkap',
        unscoredCount: missing,
      };
    }
    const status: PassStatus =
      critFail || globalRating === 'Tidak Lulus'
        ? 'Tidak Lulus'
        : pct >= activeRubric.passingScore && (globalRating === 'Lulus' || globalRating === 'Superior')
        ? 'Lulus'
        : pct >= Math.max(0, activeRubric.passingScore - 10)
        ? 'Remedial'
        : 'Tidak Lulus';
    return {
      rawScore: raw,
      maxRawScore: maxRaw,
      finalScore: pct,
      criticalFailed: critFail,
      estimatedPass: status,
      unscoredCount: missing,
    };
  }, [activeRubric, globalRating, itemScores]);

  const isExamOpen = activeExam?.status === 'berlangsung';
  const isStationAllowedForUser = useMemo(() => {
    if (!activeRubric) return false;
    if (currentUser.role === 'admin') return true;
    if (myAssignedStations === null) return true;
    if (myAssignedStations.length === 0 && activeExam?.examiners.length) {
      return activeExam.examiners.some((ex) => ex.examinerId === currentUser.id);
    }
    return myAssignedStations.includes(activeRubric.stationNumber);
  }, [activeExam?.examiners, activeRubric, currentUser.id, currentUser.role, myAssignedStations]);

  const canScore = Boolean(isExamOpen && isStationAllowedForUser);

  const groupedItems = useMemo(() => {
    if (!activeRubric) return [];
    const groups: Array<{ category: string; items: typeof activeRubric.items }> = [];
    for (const it of activeRubric.items) {
      let g = groups.find((x) => x.category === it.category);
      if (!g) {
        g = { category: it.category, items: [] };
        groups.push(g);
      }
      g.items.push(it);
    }
    return groups;
  }, [activeRubric]);

  const stationProgressPct = useMemo(() => {
    const durSec = (syncedTimer?.timerDurationMinutes || activeRubric?.durationMinutes || 10) * 60;
    if (durSec <= 0) return 0;
    return Math.max(0, Math.min(100, (liveRemaining / durSec) * 100));
  }, [activeRubric?.durationMinutes, liveRemaining, syncedTimer?.timerDurationMinutes]);

  const handleAdminToggleExam = async (nextStatus: ExamStatus) => {
    if (!activeExam || currentUser.role !== 'admin') return;
    await apiRequest(`/api/exams/${activeExam.id}`, {
      method: 'PATCH',
      token,
      body: { status: nextStatus },
    });
    await onSubmitted();
  };

  // Student & Station rotation navigation (with immediate synchronous reset for clean transitions)
  const moveStudentAndMaybeRotateStation = (direction: -1 | 1) => {
    if (orderedStudents.length === 0) return;
    const currentIdx = orderedStudents.findIndex((s) => s.studentId === selectedStudentId);
    const baseIdx = currentIdx < 0 ? 0 : currentIdx;
    const nextIdx = (baseIdx + direction + orderedStudents.length) % orderedStudents.length;

    let nextRubricObj = activeRubric;
    if (autoRotateStation && allowedRubrics.length > 1 && activeRubric) {
      const stIdx = allowedRubrics.findIndex((r) => r.id === activeRubric.id);
      if (stIdx >= 0) {
        const nextStIdx = (stIdx + direction + allowedRubrics.length) % allowedRubrics.length;
        nextRubricObj = allowedRubrics[nextStIdx];
        setSelectedRubricId(nextRubricObj.id);
      }
    }

    setItemScores(buildEmptyItemScores(nextRubricObj));
    setGlobalRating(null);
    setFeedback('');
    setSelectedStudentId(orderedStudents[nextIdx].studentId);
    setBanner(null);
  };

  const stepStationOnly = (direction: -1 | 1) => {
    const list = allowedRubrics.length > 0 ? allowedRubrics : examRubrics;
    if (list.length <= 1 || !activeRubric) return;
    const idx = list.findIndex((r) => r.id === activeRubric.id);
    if (idx < 0) return;
    const nextIdx = (idx + direction + list.length) % list.length;
    setSelectedRubricId(list[nextIdx].id);
  };

  const handleSubmit = async (advanceAfterSave = false) => {
    if (!activeRubric || !selectedStudentId || !canScore) return;
    const missingItem = activeRubric.items.find(
      (it) => itemScores[it.id]?.score === null || itemScores[it.id]?.score === undefined
    );
    if (missingItem) {
      setBanner({
        type: 'error',
        text: `Harap lengkapi semua skor aspek rubrik sebelum menyimpan (belum dipilih: "${missingItem.title}").`,
      });
      return;
    }
    if (!globalRating) {
      setBanner({
        type: 'error',
        text: 'Silakan pilih Global Rating Penguji terlebih dahulu sebelum menyimpan penilaian.',
      });
      return;
    }

    unlockOsceAudio();
    setAudioUnlocked(true);
    setSubmitting(true);
    setBanner(null);

    const totalSec = (syncedTimer?.timerDurationMinutes || activeRubric.durationMinutes) * 60;
    const durationUsedSeconds = Math.max(0, totalSec - liveRemaining);

    try {
      const endpoint = existingRecord ? `/api/assessments/${existingRecord.id}` : '/api/assessments';
      const method = existingRecord ? 'PUT' : 'POST';
      await apiRequest(endpoint, {
        method,
        token,
        body: {
          rubricId: activeRubric.id,
          studentId: selectedStudentId,
          examinerId: selectedExaminerId,
          itemScores,
          globalRating,
          feedback,
          durationUsedSeconds,
        },
      });
      await onSubmitted();
      if (advanceAfterSave && orderedStudents.length > 0) {
        const savedStationNum = activeRubric.stationNumber;
        moveStudentAndMaybeRotateStation(1);
        setBanner({
          type: 'success',
          text: `Nilai Station ${savedStationNum} (${finalScore.toFixed(1)} · ${estimatedPass}) tersimpan. Berpindah ke peserta berikutnya dalam kondisi lembar kosong.`,
        });
      } else {
        setBanner({
          type: 'success',
          text: existingRecord
            ? `Koreksi nilai Station ${activeRubric.stationNumber} diperbarui (Skor Akhir: ${finalScore.toFixed(1)} · ${estimatedPass}).`
            : `Nilai Station ${activeRubric.stationNumber} disimpan (Skor Akhir: ${finalScore.toFixed(1)} · ${estimatedPass}).`,
        });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Gagal menyimpan penilaian.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (exams.length === 0) {
    return (
      <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Belum Ada Sesi Ujian OSCE IKFR-UH
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          Buat Nama Ujian OSCE, tentukan jumlah station &amp; timer, pilih dosen penguji Sp.KFR, dan susun urutan peserta di Panel Admin terlebih dahulu.
        </p>
      </div>
    );
  }

  const currentQueueIdx = orderedStudents.findIndex((s) => s.studentId === selectedStudentId);
  const timerStatus = syncedTimer?.timerStatus || 'idle';
  const warningThreshold = syncedTimer?.timerWarningSeconds ?? 60;
  const isTimeExpired = timerStatus === 'running' && liveRemaining === 0;
  const isTimeWarning = timerStatus === 'running' && liveRemaining > 0 && liveRemaining <= warningThreshold;

  const stationNavList = allowedRubrics.length > 0 ? allowedRubrics : examRubrics;
  const currentStationPos = activeRubric
    ? stationNavList.findIndex((r) => r.id === activeRubric.id)
    : -1;

  return (
    <div className="space-y-5">
      {/* Synchronized Time Expired Alert Banner */}
      {isTimeExpired && (
        <div className="p-4 rounded-xl bg-rose-600 text-white border border-rose-700 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center gap-3">
            <BellRing className="w-5 h-5 shrink-0" />
            <div>
              <div className="text-sm font-bold tracking-tight">
                WAKTU STASE HABIS (00:00) — SILAKAN ROTASI KE STATION BERIKUTNYA
              </div>
              <div className="text-xs text-rose-100">
                Timer tersinkron dari Administrator telah mencapai 00:00. Selesaikan penyimpanan nilai peserta lalu klik Simpan &amp; Lanjut.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => moveStudentAndMaybeRotateStation(1)}
            className="px-3.5 py-2 text-xs font-semibold bg-white text-rose-700 hover:bg-rose-50 rounded-lg transition-colors whitespace-nowrap"
          >
            Lanjut Peserta &amp; Station Berikutnya
          </button>
        </div>
      )}

      {/* Exam Gate Banner & Exam Selector */}
      <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[260px]">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Nama Ujian OSCE IKFR-UH
            </label>
            <select
              value={activeExam?.id || ''}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="w-full px-3.5 py-2 text-sm font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-teal-600"
            >
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.examName} — {ex.stationCount} Station (
                  {ex.status === 'berlangsung'
                    ? 'BERLANGSUNG'
                    : ex.status === 'draft'
                    ? 'TERKUNCI'
                    : 'SELESAI'}
                  )
                </option>
              ))}
            </select>
          </div>

          {activeExam && (
            <div className="flex flex-wrap items-center gap-3">
              <div
                className={`px-3.5 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 ${
                  activeExam.status === 'berlangsung'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                    : activeExam.status === 'draft'
                    ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {activeExam.status === 'berlangsung' ? (
                  <Unlock className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                <span>
                  {activeExam.status === 'berlangsung'
                    ? 'Ujian Dibuka · Penguji Dapat Menilai'
                    : activeExam.status === 'draft'
                    ? 'Ujian Terkunci · Menunggu Izin Admin'
                    : 'Ujian Selesai & Ditutup'}
                </span>
              </div>

              {currentUser.role === 'admin' && (
                <div className="flex items-center gap-2">
                  {activeExam.status !== 'berlangsung' ? (
                    <button
                      type="button"
                      onClick={() => handleAdminToggleExam('berlangsung')}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Izinkan &amp; Mulai Ujian
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleAdminToggleExam('draft')}
                      className="px-3.5 py-2 text-xs font-medium text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/70 hover:bg-amber-200 dark:hover:bg-amber-900/70 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Kunci Sementara
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Station Circuit Strip & Auto-Rotate Control */}
        {examRubrics.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Sirkuit Station OSCE ({examRubrics.length} dari {activeExam?.stationCount} Station)
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoRotateStation}
                    onChange={(e) => setAutoRotateStation(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-teal-700 focus:ring-teal-600"
                  />
                  <RefreshCw className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>Auto Pindah Station saat Ganti Peserta</span>
                </label>

                {stationNavList.length > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => stepStationOnly(-1)}
                      className="px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors"
                    >
                      &lt; St. Prev
                    </button>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 px-1 tabular-nums">
                      {currentStationPos + 1}/{stationNavList.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => stepStationOnly(1)}
                      className="px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors"
                    >
                      St. Next &gt;
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {examRubrics.map((rb) => {
                const isSelected = activeRubric?.id === rb.id;
                const assessedCount = orderedStudents.filter((st) =>
                  existingAssessments.some((a) => a.rubricId === rb.id && a.studentId === st.studentId)
                ).length;
                const isAllowed =
                  currentUser.role === 'admin' ||
                  myAssignedStations === null ||
                  myAssignedStations.length === 0 ||
                  myAssignedStations.includes(rb.stationNumber);
                return (
                  <button
                    key={rb.id}
                    type="button"
                    onClick={() => setSelectedRubricId(rb.id)}
                    className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                      isSelected
                        ? 'bg-teal-700 dark:bg-teal-600 border-teal-700 dark:border-teal-500 text-white'
                        : isAllowed
                        ? 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        : 'bg-slate-50/50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 opacity-70'
                    }`}
                  >
                    <div className="text-xs font-semibold">Station {rb.stationNumber}</div>
                    <div
                      className={`text-[11px] truncate max-w-[170px] ${
                        isSelected ? 'text-teal-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {rb.stationName}
                    </div>
                    <div
                      className={`text-[10px] font-mono mt-0.5 tabular-nums ${
                        isSelected ? 'text-teal-200' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {assessedCount}/{orderedStudents.length} selesai
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Ordered Student Queue (With Back / Next) & Examiner Selector */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="md:col-span-8 space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Urutan Peserta Ujian &amp; Navigasi Koreksi (Sebelumnya / Berikutnya)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={orderedStudents.length <= 1}
                onClick={() => moveStudentAndMaybeRotateStation(-1)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
                title="Kembali ke peserta sebelumnya (dan station sebelumnya jika Auto Pindah aktif)"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Sebelumnya</span>
              </button>

              <select
                value={selectedStudentId}
                onChange={(e) => {
                  setItemScores(buildEmptyItemScores(activeRubric));
                  setGlobalRating(null);
                  setFeedback('');
                  setSelectedStudentId(e.target.value);
                  setBanner(null);
                }}
                className="flex-1 min-w-[210px] px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-teal-600"
              >
                {orderedStudents.length === 0 ? (
                  <option value="">Belum ada peserta dalam antrean</option>
                ) : (
                  orderedStudents.map((st) => {
                    const done = activeRubric
                      ? existingAssessments.some(
                          (a) => a.rubricId === activeRubric.id && a.studentId === st.studentId
                        )
                      : false;
                    return (
                      <option key={st.studentId} value={st.studentId}>
                        #{st.queueOrder} — {st.identifier} · {st.fullName}{' '}
                        {done ? '✓ (Sudah Dinilai)' : '(Menunggu)'}
                      </option>
                    );
                  })
                )}
              </select>

              <button
                type="button"
                disabled={orderedStudents.length <= 1}
                onClick={() => moveStudentAndMaybeRotateStation(1)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
                title="Pindah ke peserta berikutnya (otomatis pindah ke station berikutnya bila diaktifkan)"
              >
                <span>Berikutnya</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {orderedStudents.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {orderedStudents.map((st, idx) => {
                  const isCur = st.studentId === selectedStudentId;
                  const done = activeRubric
                    ? existingAssessments.some(
                        (a) => a.rubricId === activeRubric.id && a.studentId === st.studentId
                      )
                    : false;
                  return (
                    <button
                      key={st.studentId}
                      type="button"
                      onClick={() => {
                        setItemScores(buildEmptyItemScores(activeRubric));
                        setGlobalRating(null);
                        setFeedback('');
                        setSelectedStudentId(st.studentId);
                        setBanner(null);
                      }}
                      className={`px-2 py-1 text-[11px] font-mono rounded-md border transition-colors tabular-nums ${
                        isCur
                          ? 'bg-teal-700 dark:bg-teal-600 border-teal-700 text-white font-semibold'
                          : done
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                      title={`${st.fullName} (${done ? 'Sudah Dinilai — Klik untuk koreksi' : 'Belum Dinilai'})`}
                    >
                      #{idx + 1} {done ? '✓' : ''}
                    </button>
                  );
                })}
                <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-1 tabular-nums">
                  Peserta {currentQueueIdx + 1} dari {orderedStudents.length}
                </span>
              </div>
            )}
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Dosen Penguji Bertugas
            </label>
            {currentUser.role === 'admin' ? (
              <select
                value={selectedExaminerId}
                onChange={(e) => setSelectedExaminerId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-teal-600"
              >
                {examiners.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.fullName}
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 truncate">
                {currentUser.fullName}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mode Koreksi Notice when editing previously submitted score */}
      {existingRecord && (
        <div className="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 flex flex-wrap items-center justify-between gap-3 text-xs text-teal-900 dark:text-teal-200">
          <div>
            <span className="font-semibold">Mode Koreksi Nilai Tersimpan:</span> Nilai peserta ini untuk Station{' '}
            {activeRubric?.stationNumber} sudah pernah diisi (Skor tersimpan:{' '}
            <span className="font-mono font-bold tabular-nums">{existingRecord.finalScore.toFixed(1)}</span> ·{' '}
            {existingRecord.passStatus}). Ubah butir yang perlu dikoreksi lalu tekan{' '}
            <span className="font-semibold">Perbarui Nilai</span>.
          </div>
        </div>
      )}

      {/* Exam Gate / Assignment Lock Warning */}
      {activeExam && !isExamOpen && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
          <div>
            <div className="font-semibold">Pengisian Nilai Dikunci</div>
            <p className="mt-0.5 text-amber-800 dark:text-amber-300">
              {activeExam.status === 'draft'
                ? 'Administrator belum menekan tombol Mulai Ujian untuk sesi OSCE IKFR-UH ini. Penguji hanya dapat meninjau skenario station hingga ujian dibuka.'
                : 'Ujian OSCE ini telah ditutup oleh Administrator.'}
            </p>
          </div>
        </div>
      )}

      {activeExam && isExamOpen && !isStationAllowedForUser && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 flex items-start gap-3 text-xs text-rose-900 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700 dark:text-rose-400" />
          <div>
            <div className="font-semibold">Penugasan Penguji Berbeda</div>
            <p className="mt-0.5">
              Anda tidak ditugaskan sebagai penguji untuk Station {activeRubric?.stationNumber} pada ujian ini. Pilih station penugasan Anda atau hubungi Administrator.
            </p>
          </div>
        </div>
      )}

      {banner && (
        <div
          className={`p-3.5 text-sm font-medium rounded-xl border ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          {banner.text}
        </div>
      )}

      {!activeRubric ? (
        <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-4">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Belum Ada Station Rubrik yang Tersedia
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {currentUser.role === 'admin'
              ? 'Silakan isi rubrik untuk setiap station pada menu Kelola Station & Rubrik.'
              : 'Administrator / Koordinator OSCE belum menetapkan rubrik station untuk akun penguji Anda pada ujian ini.'}
          </p>
          {currentUser.role === 'admin' && (
            <button
              type="button"
              onClick={onNavigateToRubrics}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              Buka Kelola Rubrik
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Stage: Station Briefing & Rubric Matrix */}
          <div className="xl:col-span-8 space-y-5">
            <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Station {activeRubric.stationNumber} · {activeRubric.clinicalDomain} · Durasi{' '}
                  {syncedTimer?.timerDurationMinutes || activeRubric.durationMinutes} menit · NBL {activeRubric.passingScore}
                </div>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {activeRubric.stationName}
              </h2>

              {/* Standard OSCE Station Briefing Tabs */}
              <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg w-fit">
                {[
                  { id: 'scenario' as const, label: 'Skenario Peserta' },
                  { id: 'examiner' as const, label: 'Instruksi Penguji' },
                  { id: 'sp' as const, label: 'Pasien Standar (SP)' },
                  { id: 'equipment' as const, label: 'Alat & Bahan' },
                ].map((bt) => (
                  <button
                    key={bt.id}
                    type="button"
                    onClick={() => setBriefTab(bt.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      briefTab === bt.id
                        ? 'bg-white dark:bg-[#16212B] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {bt.label}
                  </button>
                ))}
              </div>

              <div className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3.5 min-h-[54px]">
                {briefTab === 'scenario' && (activeRubric.scenario || 'Belum ada skenario peserta.')}
                {briefTab === 'examiner' &&
                  (activeRubric.examinerInstructions || 'Belum ada instruksi khusus penguji.')}
                {briefTab === 'sp' && (activeRubric.spInstructions || 'Belum ada skenario pasien standar.')}
                {briefTab === 'equipment' &&
                  (activeRubric.equipmentList || 'Belum ada daftar alat station.')}
              </div>
            </div>

            {groupedItems.map((group) => (
              <div
                key={group.category}
                className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
              >
                <div className="px-5 py-3 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {group.category}
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {group.items.length} aspek
                  </span>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {group.items.map((item) => {
                    const currentScore = itemScores[item.id]?.score ?? null;
                    const currentNote = itemScores[item.id]?.note ?? '';
                    const scaleArr = Array.from({ length: item.maxScore + 1 }, (_, i) => i);

                    return (
                      <div key={item.id} className="p-5 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 max-w-2xl">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {item.orderIndex}. {item.title}{' '}
                              {item.isCritical && (
                                <span className="ml-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                  · Langkah Kritis
                                </span>
                              )}
                            </div>
                            {item.description && (
                              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                                {item.description}
                              </p>
                            )}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                            Bobot {item.weight}x · Maks {item.maxScore} · Terbobot{' '}
                            <span className="text-teal-700 dark:text-teal-400 font-semibold">
                              {currentScore !== null ? (currentScore * item.weight).toFixed(1) : '--'}/
                              {(item.maxScore * item.weight).toFixed(1)}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                          {scaleArr.map((val) => {
                            const selected = currentScore === val;
                            const labelText = item.scaleLabels[val] || `Skor ${val}`;
                            return (
                              <button
                                key={val}
                                type="button"
                                disabled={!canScore}
                                onClick={() =>
                                  setItemScores((prev) => ({
                                    ...prev,
                                    [item.id]: { score: val, note: currentNote },
                                  }))
                                }
                                className={`text-left p-2.5 rounded-lg border transition-colors disabled:opacity-60 ${
                                  selected
                                    ? 'bg-teal-50 dark:bg-teal-950/70 border-teal-600 dark:border-teal-500 text-teal-950 dark:text-teal-100'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                <div className="flex items-center justify-between mb-1">
                                  <span className="font-mono text-xs font-semibold tabular-nums">Skor {val}</span>
                                  {selected && <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />}
                                </div>
                                <div className="text-xs leading-snug text-slate-600 dark:text-slate-400">
                                  {labelText}
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        <input
                          type="text"
                          disabled={!canScore}
                          placeholder="Catatan singkat penguji untuk aspek ini (opsional)..."
                          value={currentNote}
                          onChange={(e) =>
                            setItemScores((prev) => ({
                              ...prev,
                              [item.id]: { score: currentScore, note: e.target.value },
                            }))
                          }
                          className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-teal-600 disabled:opacity-60"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Right Deck: Admin-Synced OSCE Timer + Live Score & Weighted Audit */}
          <div className="xl:col-span-4 space-y-5 xl:sticky xl:top-20">
            <div
              className={`border rounded-xl p-5 space-y-4 transition-colors ${
                isTimeExpired
                  ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-700'
                  : isTimeWarning
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700'
                  : 'bg-white dark:bg-[#111921] border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <Timer className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>Timer OSCE Tersinkron Admin</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      unlockOsceAudio();
                      setAudioUnlocked(true);
                      playOsceBell('test', bellOptions);
                    }}
                    className="px-2 py-1 text-[11px] font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-md hover:bg-teal-100 dark:hover:bg-teal-900/60 whitespace-nowrap"
                    title="Aktifkan izin audio browser & uji suara bel peringatan"
                  >
                    {audioUnlocked ? 'Tes Bel' : 'Aktifkan Bel'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      unlockOsceAudio();
                      setAudioUnlocked(true);
                      setSoundEnabled((v) => !v);
                    }}
                    className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md"
                    title={soundEnabled ? 'Bisukan bel' : 'Aktifkan bel audio'}
                  >
                    {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-baseline justify-between">
                <div
                  className={`text-4xl font-mono font-bold tabular-nums ${
                    isTimeExpired
                      ? 'text-rose-700 dark:text-rose-400'
                      : isTimeWarning
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {formatSecClock(liveRemaining)}
                </div>
                <div className="text-right text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  <div>
                    Durasi {syncedTimer?.timerDurationMinutes || activeRubric.durationMinutes}:00
                  </div>
                  <div className="text-[11px]">
                    {timerStatus === 'running'
                      ? 'Berjalan (Live)'
                      : timerStatus === 'paused'
                      ? 'Dijeda Admin'
                      : 'Siap'}
                  </div>
                </div>
              </div>

              <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${
                    isTimeExpired
                      ? 'bg-rose-600'
                      : isTimeWarning
                      ? 'bg-amber-500'
                      : 'bg-teal-600 dark:bg-teal-500'
                  }`}
                  style={{ width: `${stationProgressPct}%` }}
                />
              </div>

              {currentUser.role === 'admin' ? (
                <div className="flex items-center gap-2">
                  {timerStatus !== 'running' ? (
                    <button
                      type="button"
                      disabled={timerBusy}
                      onClick={() => handleAdminTimerAction('start')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{timerStatus === 'paused' ? 'Lanjutkan' : 'Mulai Timer'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={timerBusy}
                      onClick={() => handleAdminTimerAction('pause')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/70 hover:bg-amber-200 dark:hover:bg-amber-900/70 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Jeda Timer</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={timerBusy}
                    onClick={() => handleAdminTimerAction('reset')}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors"
                    aria-label="Reset Timer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Timer dikendalikan terpusat dari panel Administrator. Bel berbunyi di detik ke-{warningThreshold} &amp; 00:00.
                </p>
              )}
            </div>

            <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-baseline justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Nilai Akhir Terbobot
                  </div>
                  <div className="text-4xl font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                    {finalScore.toFixed(1)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-1">
                    Skor: {rawScore.toFixed(1)} / {maxRawScore.toFixed(1)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Prediksi Status</div>
                  <div
                    className={`text-sm font-semibold mt-1 ${
                      estimatedPass === 'Lulus'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : estimatedPass === 'Remedial'
                        ? 'text-amber-700 dark:text-amber-400'
                        : estimatedPass === 'Belum Lengkap'
                        ? 'text-slate-500 dark:text-slate-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {estimatedPass}
                  </div>
                  <div className="text-xs text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                    NBL: {activeRubric.passingScore}
                  </div>
                </div>
              </div>

              {unscoredCount > 0 && (
                <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300">
                  {unscoredCount} aspek rubrik belum dipilih skornya. Pilih skor di sebelah kiri (belum otomatis terisi).
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowWeightBreakdown((v) => !v)}
                className="w-full flex items-center justify-between text-xs text-teal-700 dark:text-teal-400 font-medium py-1"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Calculator className="w-3.5 h-3.5" />
                  <span>Rincian Perhitungan Bobot</span>
                </span>
                {showWeightBreakdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {showWeightBreakdown && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-1.5 text-[11px] font-mono tabular-nums">
                  {activeRubric.items.map((it) => {
                    const sc = itemScores[it.id]?.score ?? null;
                    return (
                      <div
                        key={it.id}
                        className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300"
                      >
                        <span className="truncate">
                          #{it.orderIndex} ({sc !== null ? `${sc}×${it.weight}` : `--×${it.weight}`})
                        </span>
                        <span>
                          {sc !== null ? (sc * it.weight).toFixed(1) : '--'} / {(it.maxScore * it.weight).toFixed(1)}
                        </span>
                      </div>
                    );
                  })}
                  <div className="pt-1.5 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                    <span>({rawScore.toFixed(1)} / {maxRawScore.toFixed(1)}) × 100</span>
                    <span>= {finalScore.toFixed(1)}</span>
                  </div>
                </div>
              )}

              {criticalFailed && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
                  Perhatian: Terdapat Langkah Kritis bernilai 0 sehingga status otomatis menjadi Tidak Lulus.
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Global Rating Penguji
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['Tidak Lulus', 'Borderline', 'Lulus', 'Superior'] as GlobalRating[]).map((gr) => (
                    <button
                      key={gr}
                      type="button"
                      disabled={!canScore}
                      onClick={() => setGlobalRating(gr)}
                      className={`py-2 px-3 text-xs font-medium rounded-lg border transition-colors disabled:opacity-60 whitespace-nowrap ${
                        globalRating === gr
                          ? 'bg-teal-700 dark:bg-teal-600 border-teal-700 dark:border-teal-500 text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {gr}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Umpan Balik &amp; Catatan Klinis
                </label>
                <textarea
                  rows={3}
                  disabled={!canScore}
                  placeholder="Tuliskan kekuatan peserta dan aspek klinis IKFR yang perlu diperbaiki..."
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-teal-600 disabled:opacity-60"
                />
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={submitting || !selectedStudentId || !canScore}
                  onClick={() => handleSubmit(false)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50"
                >
                  {existingRecord ? <Save className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                  <span>
                    {!isExamOpen
                      ? 'Menunggu Ujian Dimulai Admin'
                      : submitting
                      ? 'Menyimpan...'
                      : existingRecord
                      ? 'Perbarui Nilai Station'
                      : 'Simpan Nilai Station'}
                  </span>
                </button>

                {orderedStudents.length > 1 && isExamOpen && (
                  <button
                    type="button"
                    disabled={submitting || !selectedStudentId || !canScore}
                    onClick={() => handleSubmit(true)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 border border-teal-200 dark:border-teal-800 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <span>
                      {existingRecord
                        ? 'Perbarui & Lanjut Berikutnya'
                        : autoRotateStation && allowedRubrics.length > 1
                        ? 'Simpan & Lanjut (Peserta + Station Berikutnya)'
                        : 'Simpan & Lanjut Peserta Berikutnya'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
