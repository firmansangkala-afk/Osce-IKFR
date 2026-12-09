import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import {
  ArrowDown,
  ArrowUp,
  BellRing,
  CalendarClock,
  Check,
  CheckSquare,
  Database,
  FileText,
  KeyRound,
  Lock,
  Mic,
  Pause,
  Play,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Square,
  Timer,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api.ts';
import { exportBatchQrCardsPdf } from '../lib/exportUtils.ts';
import { playOsceBell, stopOsceBell, unlockOsceAudio } from '../lib/soundUtils.ts';
import { StatusLabel } from './StatusLabel.tsx';
import type {
  ExamStatus,
  ExamTimerState,
  OsceExam,
  Rotation,
  RotationEnrollment,
  Semester,
  SystemSettings,
  UserAccount,
  UserRole,
} from '../types/osce.ts';

interface AdminPanelViewProps {
  token: string;
  currentUser: UserAccount;
  exams: OsceExam[];
  semesters: Semester[];
  rotations: Rotation[];
  users: UserAccount[];
  enrollments: RotationEnrollment[];
  settings: SystemSettings;
  onRefresh: () => Promise<void>;
  onOpenQrModal: (user: UserAccount) => void;
  onSessionUserUpdated: (user: UserAccount) => void;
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

export function AdminPanelView({
  token,
  currentUser,
  exams,
  semesters,
  rotations,
  users,
  enrollments,
  settings,
  onRefresh,
  onOpenQrModal,
  onSessionUserUpdated,
}: AdminPanelViewProps) {
  const [tab, setTab] = useState<'exams' | 'academic' | 'mahasiswa' | 'dosen' | 'admin_profile'>('exams');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // OSCE Exam creation & management
  const [newExamName, setNewExamName] = useState('');
  const [newExamRotId, setNewExamRotId] = useState(rotations[0]?.id || '');
  const [newExamDate, setNewExamDate] = useState(new Date().toISOString().slice(0, 10));
  const [newExamStations, setNewExamStations] = useState(4);
  const [newExamDuration, setNewExamDuration] = useState(10);
  const [newExamNotes, setNewExamNotes] = useState('');
  const [autoScaffold, setAutoScaffold] = useState(true);

  const [selectedExamId, setSelectedExamId] = useState<string>(exams[0]?.id || '');
  const activeExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || exams[0] || null,
    [exams, selectedExamId]
  );

  // Synced Timer controls for activeExam
  const [timerDraftStationCount, setTimerDraftStationCount] = useState(4);
  const [timerDraftMinutes, setTimerDraftMinutes] = useState(10);
  const [timerDraftWarningSec, setTimerDraftWarningSec] = useState(60);
  const [syncedTimer, setSyncedTimer] = useState<ExamTimerState | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [liveRemaining, setLiveRemaining] = useState(600);
  const [adminSoundOn, setAdminSoundOn] = useState(true);
  const [timerBusy, setTimerBusy] = useState(false);
  const warnedRunKeyRef = useRef<string>('');
  const endedRunKeyRef = useRef<string>('');

  // Custom Bell Volume & Audio Studio state
  const [bellVolume, setBellVolume] = useState<number>(settings.bellVolumePercent ?? 135);
  const [savingAudio, setSavingAudio] = useState(false);
  const [recordingTarget, setRecordingTarget] = useState<'warning' | 'end' | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);

  useEffect(() => {
    setBellVolume(settings.bellVolumePercent ?? 135);
  }, [settings.bellVolumePercent]);

  const bellOptions = useMemo(
    () => ({
      volumePercent: bellVolume,
      customWarningAudioUrl: settings.customWarningAudioDataUrl,
      customEndAudioUrl: settings.customEndAudioDataUrl,
    }),
    [bellVolume, settings.customEndAudioDataUrl, settings.customWarningAudioDataUrl]
  );

  useEffect(() => {
    if (!activeExam) return;
    setTimerDraftStationCount(activeExam.stationCount || 4);
    setTimerDraftMinutes(activeExam.timerDurationMinutes || 10);
    setTimerDraftWarningSec(activeExam.timerWarningSeconds ?? 60);
  }, [activeExam?.id, activeExam?.stationCount, activeExam?.timerDurationMinutes, activeExam?.timerWarningSeconds]);

  const syncTimerNow = useCallback(async () => {
    if (!activeExam) return;
    try {
      const res = await apiRequest<{ timer: ExamTimerState }>(`/api/exams/${activeExam.id}/timer`, {
        token,
      });
      const serverMs = Date.parse(res.timer.serverNow);
      const offset = Number.isNaN(serverMs) ? 0 : Date.now() - serverMs;
      setClockOffsetMs(offset);
      setSyncedTimer(res.timer);
      setLiveRemaining(computeCountdownSeconds(res.timer, offset));
    } catch {
      // Fallback
    }
  }, [activeExam, token]);

  useEffect(() => {
    if (!activeExam || tab !== 'exams') return;
    syncTimerNow();
    const id = window.setInterval(syncTimerNow, 2000);
    return () => window.clearInterval(id);
  }, [activeExam, syncTimerNow, tab]);

  useEffect(() => {
    if (!syncedTimer) return;
    const tick = () => {
      const rem = computeCountdownSeconds(syncedTimer, clockOffsetMs);
      setLiveRemaining(rem);

      const runKey = `${syncedTimer.examId}_${syncedTimer.timerStartedAt || 'idle'}_${syncedTimer.timerDurationMinutes}`;
      if (syncedTimer.timerStatus === 'running' && adminSoundOn) {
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
  }, [adminSoundOn, bellOptions, clockOffsetMs, syncedTimer]);

  // Exam Examiner assignment draft
  const [examinerDraft, setExaminerDraft] = useState<Record<string, { selected: boolean; stationsText: string }>>({});
  // Exam Student ordered queue draft
  const [studentQueueDraft, setStudentQueueDraft] = useState<Array<{ studentId: string; sessionGroup: string }>>([]);

  useEffect(() => {
    if (!activeExam) return;
    const exMap: Record<string, { selected: boolean; stationsText: string }> = {};
    for (const ex of activeExam.examiners) {
      exMap[ex.examinerId] = {
        selected: true,
        stationsText: ex.stationNumbers.join(', '),
      };
    }
    setExaminerDraft(exMap);

    setStudentQueueDraft(
      [...activeExam.students]
        .sort((a, b) => a.queueOrder - b.queueOrder)
        .map((s) => ({ studentId: s.studentId, sessionGroup: s.sessionGroup || '' }))
    );
  }, [activeExam]);

  // Selectable QR Code cards printing state
  const [selectedQrIds, setSelectedQrIds] = useState<string[]>([]);
  const [includeAdminsInQrPrint, setIncludeAdminsInQrPrint] = useState(false);
  const [qrPrintPreviewOpen, setQrPrintPreviewOpen] = useState(false);
  const [qrPreviewImages, setQrPreviewImages] = useState<Record<string, string>>({});

  // Academic form states
  const [semCode, setSemCode] = useState('');
  const [semName, setSemName] = useState('');
  const [rotSemId, setRotSemId] = useState(semesters[0]?.id || '');
  const [rotCode, setRotCode] = useState('');
  const [rotName, setRotName] = useState('');
  const [rotStart, setRotStart] = useState(new Date().toISOString().slice(0, 10));
  const [rotEnd, setRotEnd] = useState(new Date().toISOString().slice(0, 10));
  const [manageRotId, setManageRotId] = useState(rotations[0]?.id || '');
  const [bulkUserIds, setBulkUserIds] = useState<string[]>([]);
  const [bulkGroupLabel, setBulkGroupLabel] = useState('Kelompok IKFR A');

  // Add user state
  const [newFullName, setNewFullName] = useState('');
  const [newIdentifier, setNewIdentifier] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newDeptCohort, setNewDeptCohort] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRotId, setNewRotId] = useState(rotations[0]?.id || '');
  const [newGroupLabel, setNewGroupLabel] = useState('');
  const [newQrEnabled, setNewQrEnabled] = useState(true);
  const [newManualEnabled, setNewManualEnabled] = useState(true);

  // Batch import
  const [batchText, setBatchText] = useState('');
  const [batchRotationId] = useState(rotations[0]?.id || '');

  // Credential edit modal
  const [credEditUser, setCredEditUser] = useState<UserAccount | null>(null);
  const [credUsername, setCredUsername] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [credQrEnabled, setCredQrEnabled] = useState(true);
  const [credManualEnabled, setCredManualEnabled] = useState(true);

  // Admin self-profile & password change state
  const [profName, setProfName] = useState(currentUser.fullName);
  const [profIdentifier, setProfIdentifier] = useState(currentUser.identifier);
  const [profUsername, setProfUsername] = useState(currentUser.username);
  const [profEmail, setProfEmail] = useState(currentUser.email);
  const [oldPass, setOldPass] = useState('');
  const [newPassSelf, setNewPassSelf] = useState('');
  const [confirmPassSelf, setConfirmPassSelf] = useState('');

  // Settings form
  const [instName, setInstName] = useState(settings.institutionName);
  const [facName, setFacName] = useState(settings.facultyName);
  const [allowQr, setAllowQr] = useState(settings.allowQrLogin);
  const [allowManual, setAllowManual] = useState(settings.allowManualLogin);
  const [defaultPass, setDefaultPass] = useState(settings.defaultPassingScore);

  const students = useMemo(() => users.filter((u) => u.role === 'mahasiswa'), [users]);
  const lecturers = useMemo(() => users.filter((u) => u.role === 'dosen'), [users]);
  const admins = useMemo(() => users.filter((u) => u.role === 'admin'), [users]);

  const qrEligibleCandidates = useMemo(
    () => (includeAdminsInQrPrint ? [...lecturers, ...admins] : lecturers),
    [admins, includeAdminsInQrPrint, lecturers]
  );

  // Pre-select active QR lecturers on first load when list populates
  useEffect(() => {
    setSelectedQrIds((prev) => {
      const validSet = new Set([...lecturers, ...admins].map((u) => u.id));
      const kept = prev.filter((id) => validSet.has(id));
      if (kept.length > 0) return kept;
      return lecturers.filter((u) => u.qrEnabled && u.qrToken).map((u) => u.id);
    });
  }, [admins, lecturers]);

  const selectedQrUsers = useMemo(
    () =>
      qrEligibleCandidates.filter(
        (u) => selectedQrIds.includes(u.id) && u.qrEnabled && Boolean(u.qrToken)
      ),
    [qrEligibleCandidates, selectedQrIds]
  );

  useEffect(() => {
    if (!qrPrintPreviewOpen) return;
    let active = true;
    Promise.all(
      selectedQrUsers.map(async (u) => {
        const url = u.qrToken
          ? await QRCode.toDataURL(u.qrToken, {
              width: 240,
              margin: 1,
              color: { dark: '#0F172A', light: '#FFFFFF' },
            })
          : '';
        return [u.id, url] as const;
      })
    ).then((pairs) => {
      if (!active) return;
      const map: Record<string, string> = {};
      pairs.forEach(([id, url]) => {
        map[id] = url;
      });
      setQrPreviewImages(map);
    });
    return () => {
      active = false;
    };
  }, [qrPrintPreviewOpen, selectedQrUsers]);

  const activeManageRotId = manageRotId || rotations[0]?.id || '';
  const rotEnrollments = useMemo(
    () => enrollments.filter((e) => e.rotationId === activeManageRotId),
    [activeManageRotId, enrollments]
  );

  const showMsg = (type: 'ok' | 'err', text: string) => setNotice({ type, text });

  // --- Exam & Timer Handlers ---
  const handleCreateExam = async (e: FormEvent) => {
    e.preventDefault();
    const targetRot = newExamRotId || rotations[0]?.id;
    if (!targetRot) {
      showMsg('err', 'Buat semester dan rotasi akademik IKFR-UH terlebih dahulu.');
      return;
    }
    try {
      const res = await apiRequest<{ createdExamId: string }>('/api/exams', {
        method: 'POST',
        token,
        body: {
          rotationId: targetRot,
          examName: newExamName,
          examDate: newExamDate,
          stationCount: newExamStations,
          timerDurationMinutes: newExamDuration,
          notes: newExamNotes,
          autoCreateStations: autoScaffold,
          status: 'draft',
        },
      });
      setNewExamName('');
      setNewExamNotes('');
      setSelectedExamId(res.createdExamId);
      await onRefresh();
      showMsg(
        'ok',
        `Sesi ujian "${newExamName}" (${newExamStations} Station, ${newExamDuration} menit/station) berhasil dibuat.`
      );
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal membuat ujian OSCE.');
    }
  };

  const handleSetExamStatus = async (examId: string, status: ExamStatus) => {
    await apiRequest(`/api/exams/${examId}`, { method: 'PATCH', token, body: { status } });
    await onRefresh();
    showMsg(
      'ok',
      status === 'berlangsung'
        ? 'Ujian OSCE IKFR-UH DIBUKA. Dosen penguji kini dapat mengisi nilai.'
        : status === 'draft'
        ? 'Ujian OSCE DIKUNCI sementara.'
        : 'Ujian OSCE DITUTUP dan diselesaikan.'
    );
  };

  const handleTimerAction = async (action: 'configure' | 'start' | 'pause' | 'reset') => {
    if (!activeExam) return;
    unlockOsceAudio();
    setTimerBusy(true);
    try {
      const res = await apiRequest<{ timer: ExamTimerState }>(
        `/api/exams/${activeExam.id}/timer`,
        {
          method: 'POST',
          token,
          body: {
            action,
            stationCount: action === 'configure' ? timerDraftStationCount : undefined,
            durationMinutes: timerDraftMinutes,
            warningSeconds: timerDraftWarningSec,
          },
        }
      );
      const serverMs = Date.parse(res.timer.serverNow);
      const offset = Number.isNaN(serverMs) ? 0 : Date.now() - serverMs;
      setClockOffsetMs(offset);
      setSyncedTimer(res.timer);
      setLiveRemaining(computeCountdownSeconds(res.timer, offset));
      if (action === 'configure' || action === 'reset') {
        warnedRunKeyRef.current = '';
        endedRunKeyRef.current = '';
      }
      await onRefresh();
      showMsg(
        'ok',
        action === 'configure'
          ? `Pengaturan timer tersinkron ditetapkan: ${timerDraftStationCount} Station berjalan, durasi ${timerDraftMinutes} menit, peringatan ${timerDraftWarningSec} detik.`
          : action === 'start'
          ? 'Timer ujian dimulai & tersinkron ke seluruh perangkat penguji.'
          : action === 'pause'
          ? 'Timer ujian dijeda sementara.'
          : 'Timer ujian di-reset ke durasi awal.'
      );
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal mengatur timer ujian.');
    } finally {
      setTimerBusy(false);
    }
  };

  const persistAudioSettings = async (partial: Partial<SystemSettings>, okMessage: string) => {
    setSavingAudio(true);
    try {
      await apiRequest('/api/settings', {
        method: 'PUT',
        token,
        body: partial,
      });
      await onRefresh();
      showMsg('ok', okMessage);
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal menyimpan pengaturan audio bel.');
    } finally {
      setSavingAudio(false);
    }
  };

  const handleUploadBellAudio = async (
    target: 'warning' | 'end',
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      showMsg('err', 'Ukuran file suara terlalu besar (maksimal 3 MB). Gunakan klip pendek 2–10 detik.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:audio/')) {
        showMsg('err', 'File yang dipilih bukan format audio yang valid (gunakan MP3/WAV/OGG/M4A).');
        return;
      }
      if (target === 'warning') {
        await persistAudioSettings(
          { customWarningAudioDataUrl: dataUrl, customWarningAudioName: file.name },
          `Audio kustom Bel Peringatan ("${file.name}") tersimpan dan aktif untuk semua penguji.`
        );
      } else {
        await persistAudioSettings(
          { customEndAudioDataUrl: dataUrl, customEndAudioName: file.name },
          `Audio kustom Bel Waktu Habis ("${file.name}") tersimpan dan aktif untuk semua penguji.`
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const handleToggleRecordBell = async (target: 'warning' | 'end') => {
    if (recordingTarget === target && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecordingTarget(null);
      return;
    }
    if (recordingTarget) return;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showMsg('err', 'Browser tidak mendukung perekaman mikrofon langsung. Silakan unggah file audio MP3/WAV.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 3 * 1024 * 1024) {
          showMsg('err', 'Rekaman terlalu panjang (> 3 MB). Rekam suara singkat 2–15 detik.');
          return;
        }
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!dataUrl.startsWith('data:audio/')) return;
          const label = `Rekaman Suara (${new Date().toLocaleTimeString('id-ID')})`;
          if (target === 'warning') {
            await persistAudioSettings(
              { customWarningAudioDataUrl: dataUrl, customWarningAudioName: label },
              'Rekaman suara Bel Peringatan berhasil disimpan untuk semua penguji.'
            );
          } else {
            await persistAudioSettings(
              { customEndAudioDataUrl: dataUrl, customEndAudioName: label },
              'Rekaman suara Bel Waktu Habis berhasil disimpan untuk semua penguji.'
            );
          }
        };
        reader.readAsDataURL(blob);
      };

      setRecordingTarget(target);
      recorder.start();
    } catch {
      showMsg('err', 'Izin mikrofon ditolak atau perangkat audio tidak tersedia.');
      setRecordingTarget(null);
    }
  };

  const handleDeleteExam = async (examId: string) => {
    await apiRequest(`/api/exams/${examId}`, { method: 'DELETE', token });
    await onRefresh();
  };

  const handleSaveExamExaminers = async () => {
    if (!activeExam) return;
    const payload = Object.entries(examinerDraft)
      .filter(([, v]) => v.selected)
      .map(([examinerId, v]) => {
        const nums = v.stationsText
          .split(/[,\s]+/)
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 30);
        return { examinerId, stationNumbers: nums };
      });
    await apiRequest(`/api/exams/${activeExam.id}/examiners`, {
      method: 'PUT',
      token,
      body: { examiners: payload },
    });
    await onRefresh();
    showMsg('ok', `Daftar ${payload.length} Dosen Penguji untuk ujian ini berhasil disimpan.`);
  };

  const handleSaveExamStudentQueue = async () => {
    if (!activeExam) return;
    const payload = studentQueueDraft.map((item, idx) => ({
      studentId: item.studentId,
      queueOrder: idx + 1,
      sessionGroup: item.sessionGroup,
    }));
    await apiRequest(`/api/exams/${activeExam.id}/students`, {
      method: 'PUT',
      token,
      body: { students: payload },
    });
    await onRefresh();
    showMsg('ok', `Urutan peserta (${payload.length} mahasiswa/PPDS) berhasil disimpan.`);
  };

  const moveQueueItem = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= studentQueueDraft.length) return;
    const copy = [...studentQueueDraft];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    setStudentQueueDraft(copy);
  };

  const addAllStudentsToQueue = () => {
    const existingIds = new Set(studentQueueDraft.map((s) => s.studentId));
    const additions = students
      .filter((s) => !existingIds.has(s.id))
      .map((s) => ({ studentId: s.id, sessionGroup: s.departmentOrCohort }));
    setStudentQueueDraft((prev) => [...prev, ...additions]);
  };

  // --- Academic & User Handlers ---
  const handleCreateSemester = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/semesters', {
        method: 'POST',
        token,
        body: { code: semCode, name: semName, isActive: true },
      });
      setSemCode('');
      setSemName('');
      await onRefresh();
      showMsg('ok', 'Semester akademik berhasil ditambahkan.');
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal menambah semester.');
    }
  };

  const handleToggleSemester = async (s: Semester) => {
    await apiRequest(`/api/semesters/${s.id}`, { method: 'PATCH', token, body: { isActive: !s.isActive } });
    await onRefresh();
  };

  const handleCreateRotation = async (e: FormEvent) => {
    e.preventDefault();
    const targetSemId = rotSemId || semesters[0]?.id;
    if (!targetSemId) {
      showMsg('err', 'Buat semester terlebih dahulu.');
      return;
    }
    try {
      await apiRequest('/api/rotations', {
        method: 'POST',
        token,
        body: {
          semesterId: targetSemId,
          code: rotCode,
          name: rotName,
          startDate: rotStart,
          endDate: rotEnd,
          isActive: true,
        },
      });
      setRotCode('');
      setRotName('');
      await onRefresh();
      showMsg('ok', 'Rotasi akademik IKFR berhasil ditambahkan.');
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal menambah rotasi.');
    }
  };

  const handleToggleRotation = async (r: Rotation) => {
    await apiRequest(`/api/rotations/${r.id}`, { method: 'PATCH', token, body: { isActive: !r.isActive } });
    await onRefresh();
  };

  const handleBulkEnroll = async () => {
    if (!activeManageRotId || bulkUserIds.length === 0) return;
    await apiRequest('/api/enrollments/bulk', {
      method: 'POST',
      token,
      body: { rotationId: activeManageRotId, userIds: bulkUserIds, groupLabel: bulkGroupLabel },
    });
    setBulkUserIds([]);
    await onRefresh();
    showMsg('ok', `${bulkUserIds.length} peserta/penguji ditempatkan pada rotasi.`);
  };

  const handleRemoveEnrollment = async (id: string) => {
    await apiRequest(`/api/enrollments/${id}`, { method: 'DELETE', token });
    await onRefresh();
  };

  const handleCreateUser = async (e: FormEvent, role: UserRole) => {
    e.preventDefault();
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        token,
        body: {
          role,
          fullName: newFullName,
          identifier: newIdentifier,
          username: newUsername || newIdentifier,
          departmentOrCohort: newDeptCohort,
          email: newEmail,
          password: role === 'mahasiswa' ? '' : newPassword,
          qrEnabled: role !== 'mahasiswa' && newQrEnabled,
          manualEnabled: role !== 'mahasiswa' && newManualEnabled,
          rotationId: role !== 'admin' ? newRotId || rotations[0]?.id || '' : '',
          groupLabel: newGroupLabel,
        },
      });
      setNewFullName('');
      setNewIdentifier('');
      setNewUsername('');
      setNewDeptCohort('');
      setNewEmail('');
      setNewPassword('');
      setNewGroupLabel('');
      await onRefresh();
      showMsg('ok', `Data ${role} berhasil ditambahkan.`);
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal menyimpan data pengguna.');
    }
  };

  const handleImportText = async (role: 'mahasiswa' | 'dosen') => {
    const lines = batchText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      showMsg('err', 'Masukkan minimal 1 baris data untuk diimpor.');
      return;
    }
    const rows = lines.map((line) => {
      const parts = line.split(/[,\t;]/).map((p) => p.trim());
      return {
        identifier: parts[0] || '',
        fullName: parts[1] || '',
        departmentOrCohort: parts[2] || '',
        email: parts[3] || '',
        password: parts[4] || '',
        groupLabel: parts[5] || '',
      };
    });
    try {
      const res = await apiRequest<{ createdCount: number; skippedCount: number }>('/api/users/import', {
        method: 'POST',
        token,
        body: { role, rows, rotationId: batchRotationId || rotations[0]?.id || '' },
      });
      setBatchText('');
      await onRefresh();
      showMsg(
        'ok',
        `Impor selesai: ${res.createdCount} ${role} ditambahkan, ${res.skippedCount} dilewati.`
      );
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal mengimpor data.');
    }
  };

  const handleImportExcelFile = async (e: ChangeEvent<HTMLInputElement>, role: 'mahasiswa' | 'dosen') => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
    const rows = jsonRows.map((r) => ({
      identifier: String(r.NIM || r.NIDN || r.NIP || r.nim || r.nidn || r.Kode || '').trim(),
      fullName: String(r.Nama || r['Nama Lengkap'] || r.nama || r.Name || '').trim(),
      departmentOrCohort: String(r.Angkatan || r.Kelompok || r.Departemen || r.Unit || '').trim(),
      email: String(r.Email || r.email || '').trim(),
      password: String(r.Password || r.PIN || r.Sandi || '').trim(),
      groupLabel: String(r.Kelompok || r.Stase || r.Group || '').trim(),
    }));
    try {
      const res = await apiRequest<{ createdCount: number; skippedCount: number }>('/api/users/import', {
        method: 'POST',
        token,
        body: { role, rows, rotationId: batchRotationId || rotations[0]?.id || '' },
      });
      await onRefresh();
      showMsg(
        'ok',
        `Impor Excel selesai: ${res.createdCount} ${role} ditambahkan, ${res.skippedCount} dilewati.`
      );
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal membaca file Excel.');
    }
    e.target.value = '';
  };

  const openCredentialModal = (u: UserAccount) => {
    setCredEditUser(u);
    setCredUsername(u.username);
    setCredPassword('');
    setCredQrEnabled(u.qrEnabled);
    setCredManualEnabled(u.manualEnabled);
  };

  const handleSaveCredentials = async (e: FormEvent) => {
    e.preventDefault();
    if (!credEditUser) return;
    try {
      await apiRequest(`/api/users/${credEditUser.id}`, {
        method: 'PATCH',
        token,
        body: {
          username: credUsername,
          password: credPassword || undefined,
          qrEnabled: credQrEnabled,
          manualEnabled: credManualEnabled,
        },
      });
      setCredEditUser(null);
      await onRefresh();
      showMsg('ok', 'Kredensial login manual & QR Code pengguna diperbarui.');
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal memperbarui kredensial.');
    }
  };

  const handleToggleUserActive = async (u: UserAccount) => {
    await apiRequest(`/api/users/${u.id}`, { method: 'PATCH', token, body: { isActive: !u.isActive } });
    await onRefresh();
  };

  const handleDeleteUser = async (id: string) => {
    await apiRequest(`/api/users/${id}`, { method: 'DELETE', token });
    await onRefresh();
  };

  const handleSaveSelfProfile = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/auth/profile', {
        method: 'PATCH',
        token,
        body: {
          fullName: profName,
          identifier: profIdentifier,
          username: profUsername,
          email: profEmail,
        },
      });
      onSessionUserUpdated(res.user);
      await onRefresh();
      showMsg('ok', 'Profil Administrator Anda berhasil diperbarui.');
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal memperbarui profil.');
    }
  };

  const handleChangeSelfPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassSelf !== confirmPassSelf) {
      showMsg('err', 'Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    try {
      const res = await apiRequest<{ user: UserAccount }>('/api/auth/change-password', {
        method: 'POST',
        token,
        body: { currentPassword: oldPass, newPassword: newPassSelf },
      });
      onSessionUserUpdated(res.user);
      setOldPass('');
      setNewPassSelf('');
      setConfirmPassSelf('');
      await onRefresh();
      showMsg('ok', 'Kata sandi Administrator Anda berhasil diubah.');
    } catch (err) {
      showMsg('err', err instanceof ApiError ? err.message : 'Gagal mengubah kata sandi.');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/settings', {
      method: 'PUT',
      token,
      body: {
        institutionName: instName,
        facultyName: facName,
        allowQrLogin: allowQr,
        allowManualLogin: allowManual,
        defaultPassingScore: defaultPass,
      },
    });
    await onRefresh();
    showMsg('ok', 'Pengaturan sistem IKFR-UH berhasil disimpan.');
  };

  const handleLoadSampleData = async () => {
    const res = await apiRequest<{ seeded: boolean; message: string }>('/api/admin/seed-sample', {
      method: 'POST',
      token,
      body: { forceReplaceDemo: true },
    });
    await onRefresh();
    showMsg(res.seeded ? 'ok' : 'err', res.message);
  };

  const toggleQrSelect = (id: string) => {
    setSelectedQrIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const cardClass =
    'bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl';
  const inputClass =
    'px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-teal-600 dark:focus:border-teal-500';

  const timerStatus = syncedTimer?.timerStatus || activeExam?.timerStatus || 'idle';
  const isTimeExpired = timerStatus === 'running' && liveRemaining === 0;

  return (
    <div className="space-y-6">
      {/* Sub-navigation Tabs */}
      <div className={`flex flex-wrap items-center justify-between gap-3 p-2 no-print ${cardClass}`}>
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'exams' as const, label: `Sesi, Timer & Kontrol (${exams.length})`, icon: CalendarClock },
            { id: 'academic' as const, label: 'Semester & Rotasi', icon: CheckSquare },
            { id: 'mahasiswa' as const, label: `Peserta (${students.length})`, icon: Users },
            { id: 'dosen' as const, label: `Penguji & Cetak QR (${lecturers.length})`, icon: UserPlus },
            { id: 'admin_profile' as const, label: 'Admin & Keamanan', icon: ShieldCheck },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-teal-700 dark:bg-teal-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {semesters.length === 0 && (
          <button
            type="button"
            onClick={handleLoadSampleData}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/60 rounded-lg transition-colors whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Muat Data Simulasi IKFR-UH</span>
          </button>
        )}
      </div>

      {notice && (
        <div
          className={`p-3.5 text-xs font-medium rounded-xl border no-print ${
            notice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* TAB 1: SESI, TIMER SINKRON & KONTROL UJIAN */}
      {tab === 'exams' && (
        <div className="space-y-6 no-print">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Create Named OSCE Exam */}
            <form onSubmit={handleCreateExam} className={`xl:col-span-5 p-5 space-y-4 ${cardClass}`}>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Buat Nama Ujian OSCE IKFR-UH Baru
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Input nama ujian manual, jumlah station, dan durasi timer default per station.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nama Ujian OSCE (Input Manual)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: OSCE PPDS IKFR-UH Modul Neurorehabilitasi"
                    value={newExamName}
                    onChange={(e) => setNewExamName(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Rotasi Akademik
                  </label>
                  <select
                    value={newExamRotId || rotations[0]?.id || ''}
                    onChange={(e) => setNewExamRotId(e.target.value)}
                    className={`${inputClass} w-full`}
                  >
                    {rotations.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.semesterName} · {r.code} — {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Tanggal
                    </label>
                    <input
                      type="date"
                      value={newExamDate}
                      onChange={(e) => setNewExamDate(e.target.value)}
                      className={`${inputClass} w-full`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Station (1–30)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={newExamStations}
                      onChange={(e) =>
                        setNewExamStations(Math.max(1, Math.min(30, Number(e.target.value) || 1)))
                      }
                      className={`${inputClass} w-full font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Timer (Menit)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={newExamDuration}
                      onChange={(e) =>
                        setNewExamDuration(Math.max(1, Math.min(120, Number(e.target.value) || 10)))
                      }
                      className={`${inputClass} w-full font-mono`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Catatan Sesi
                  </label>
                  <input
                    type="text"
                    placeholder="Lokasi skills lab / ruang rehabilitasi RSP Universitas Hasanuddin..."
                    value={newExamNotes}
                    onChange={(e) => setNewExamNotes(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoScaffold}
                    onChange={(e) => setAutoScaffold(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                  />
                  <span>Otomatis buat slot rubrik untuk Station 1 s/d {newExamStations}</span>
                </label>
              </div>

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Simpan Nama Ujian OSCE</span>
              </button>
            </form>

            {/* List of OSCE Exams & Live Exam Gate Control */}
            <div className={`xl:col-span-7 p-5 space-y-4 ${cardClass}`}>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Kontrol Mulai / Kunci Ujian OSCE
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Pilih ujian untuk mengatur gerbang penguji, timer tersinkron, dosen penguji, dan urutan peserta.
                </p>
              </div>

              <div className="space-y-3">
                {exams.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
                    Belum ada ujian OSCE dibuat.
                  </div>
                ) : (
                  exams.map((ex) => {
                    const isSelected = activeExam?.id === ex.id;
                    return (
                      <div
                        key={ex.id}
                        onClick={() => setSelectedExamId(ex.id)}
                        className={`border rounded-xl p-4 cursor-pointer transition-colors ${
                          isSelected
                            ? 'border-teal-600 dark:border-teal-500 bg-teal-50/40 dark:bg-teal-950/30'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#16212B] hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {ex.examName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {ex.rotationName} · {ex.examDate} ·{' '}
                              <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                                {ex.stationCount} Station ({ex.timerDurationMinutes} mnt)
                              </span>{' '}
                              · {ex.examiners.length} Penguji · {ex.students.length} Peserta
                            </div>
                          </div>

                          <div
                            className={`text-xs font-semibold flex items-center gap-1.5 ${
                              ex.status === 'berlangsung'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : ex.status === 'draft'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {ex.status === 'berlangsung' ? (
                              <Unlock className="w-3.5 h-3.5" />
                            ) : (
                              <Lock className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {ex.status === 'berlangsung'
                                ? 'Berlangsung'
                                : ex.status === 'draft'
                                ? 'Terkunci'
                                : 'Selesai'}
                            </span>
                          </div>
                        </div>

                        <div
                          className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-3 border-t border-slate-200/80 dark:border-slate-700/70"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            {ex.status !== 'berlangsung' && (
                              <button
                                type="button"
                                onClick={() => handleSetExamStatus(ex.id, 'berlangsung')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-md transition-colors"
                              >
                                <Play className="w-3 h-3" />
                                <span>Mulai Ujian</span>
                              </button>
                            )}
                            {ex.status === 'berlangsung' && (
                              <button
                                type="button"
                                onClick={() => handleSetExamStatus(ex.id, 'draft')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/70 hover:bg-amber-200 dark:hover:bg-amber-900/70 rounded-md transition-colors"
                              >
                                <Lock className="w-3 h-3" />
                                <span>Kunci / Jeda</span>
                              </button>
                            )}
                            {ex.status !== 'selesai' && (
                              <button
                                type="button"
                                onClick={() => handleSetExamStatus(ex.id, 'selesai')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors"
                              >
                                <Square className="w-3 h-3" />
                                <span>Akhiri</span>
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleDeleteExam(ex.id)}
                            className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                            title="Hapus ujian"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Selected Exam: Synchronized OSCE Timer Master Control */}
          {activeExam && (
            <div
              className={`p-5 border rounded-xl space-y-4 ${
                isTimeExpired
                  ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700'
                  : 'bg-white dark:bg-[#111921] border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-400">
                    <Timer className="w-4 h-4" />
                    <span>Kontrol Timer Terpusat Tersinkron ke Penguji: {activeExam.examName}</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Atur menit ujian station, jalankan/jeda hitung mundur, dan seluruh akun penguji akan tersinkron real-time serta membunyikan alarm saat waktu habis.
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      unlockOsceAudio();
                      playOsceBell('end', bellOptions);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-lg hover:bg-teal-100"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    <span>Tes Bel Habis</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      unlockOsceAudio();
                      stopOsceBell();
                      setAdminSoundOn((v) => !v);
                    }}
                    className="p-2 text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg"
                    title={adminSoundOn ? 'Bisukan audio di panel Admin' : 'Aktifkan audio di panel Admin'}
                  >
                    {adminSoundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="lg:col-span-4 flex items-center gap-4">
                  <div
                    className={`text-4xl font-mono font-bold tabular-nums px-4 py-2.5 rounded-xl border ${
                      isTimeExpired
                        ? 'bg-rose-600 text-white border-rose-700'
                        : timerStatus === 'running'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : 'bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {formatSecClock(liveRemaining)}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                    <div className="font-semibold">
                      {isTimeExpired
                        ? 'WAKTU HABIS (00:00)'
                        : timerStatus === 'running'
                        ? 'Sedang Berjalan'
                        : timerStatus === 'paused'
                        ? 'Dijeda'
                        : 'Siap Dimulai'}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {syncedTimer?.stationCount ?? activeExam.stationCount} Station ·{' '}
                      {syncedTimer?.timerDurationMinutes || activeExam.timerDurationMinutes} mnt · Peringatan{' '}
                      {syncedTimer?.timerWarningSeconds ?? activeExam.timerWarningSeconds} dtk
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-5 flex flex-wrap items-end gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Jumlah Station
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={timerDraftStationCount}
                      onChange={(e) =>
                        setTimerDraftStationCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))
                      }
                      className={`${inputClass} w-20 font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Durasi (Menit)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={timerDraftMinutes}
                      onChange={(e) =>
                        setTimerDraftMinutes(Math.max(1, Math.min(120, Number(e.target.value) || 1)))
                      }
                      className={`${inputClass} w-20 font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Peringatan (Dtk)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={600}
                      value={timerDraftWarningSec}
                      onChange={(e) =>
                        setTimerDraftWarningSec(Math.max(0, Math.min(600, Number(e.target.value) || 0)))
                      }
                      className={`${inputClass} w-20 font-mono`}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={timerBusy}
                    onClick={() => handleTimerAction('configure')}
                    className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Terapkan Setelan
                  </button>
                </div>

                <div className="lg:col-span-3 flex flex-wrap items-center justify-start lg:justify-end gap-2">
                  {timerStatus !== 'running' ? (
                    <button
                      type="button"
                      disabled={timerBusy}
                      onClick={() => handleTimerAction('start')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{timerStatus === 'paused' ? 'Lanjutkan' : 'Mulai Timer'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={timerBusy}
                      onClick={() => handleTimerAction('pause')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/70 hover:bg-amber-200 dark:hover:bg-amber-900/70 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Jeda</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={timerBusy}
                    onClick={() => handleTimerAction('reset')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              {/* Loud Bell Amplification & Custom Uploaded / Recorded Sound Controls */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Pengaturan Volume Bel &amp; Suara Kustom (Upload Audio / Rekam Suara Sendiri)
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Volume diperkuat hingga 200% agar terdengar jelas di ruang ujian, atau gunakan file audio/rekaman suara Anda sendiri.
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-mono font-semibold text-teal-700 dark:text-teal-400 tabular-nums">
                      Volume {bellVolume}%
                    </span>
                    <input
                      type="range"
                      min={50}
                      max={200}
                      step={5}
                      value={bellVolume}
                      onChange={(e) => setBellVolume(Number(e.target.value))}
                      className="w-32 accent-teal-700"
                    />
                    <button
                      type="button"
                      disabled={savingAudio}
                      onClick={() =>
                        persistAudioSettings(
                          { bellVolumePercent: bellVolume },
                          `Volume bel disetel ke ${bellVolume}% untuk Admin & Penguji.`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 rounded-md disabled:opacity-50"
                    >
                      <Check className="w-3 h-3" />
                      <span>Simpan Volume</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {/* End-of-time Bell Custom Sound */}
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        Suara Bel Waktu Habis (00:00)
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                        {settings.customEndAudioDataUrl
                          ? settings.customEndAudioName || 'Audio Kustom Aktif'
                          : 'Bel Bawaan Keras'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-md cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
                        <Upload className="w-3 h-3" />
                        <span>Upload MP3/WAV</span>
                        <input
                          type="file"
                          accept="audio/*"
                          onChange={(e) => handleUploadBellAudio('end', e)}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={savingAudio || (recordingTarget !== null && recordingTarget !== 'end')}
                        onClick={() => handleToggleRecordBell('end')}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors ${
                          recordingTarget === 'end'
                            ? 'bg-rose-600 border-rose-700 text-white'
                            : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        <Mic className="w-3 h-3" />
                        <span>{recordingTarget === 'end' ? 'Stop & Simpan' : 'Rekam Suara'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          unlockOsceAudio();
                          playOsceBell('end', bellOptions);
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-md"
                      >
                        Putar Tes
                      </button>
                      {settings.customEndAudioDataUrl && (
                        <button
                          type="button"
                          disabled={savingAudio}
                          onClick={() =>
                            persistAudioSettings(
                              { customEndAudioDataUrl: null, customEndAudioName: '' },
                              'Bel Waktu Habis dikembalikan ke suara bawaan keras.'
                            )
                          }
                          className="px-2 py-1.5 text-[11px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                        >
                          Pakai Bawaan
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Warning Bell Custom Sound */}
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        Suara Bel Peringatan (Sisa Detik)
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                        {settings.customWarningAudioDataUrl
                          ? settings.customWarningAudioName || 'Audio Kustom Aktif'
                          : 'Bel Bawaan Keras'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-md cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
                        <Upload className="w-3 h-3" />
                        <span>Upload MP3/WAV</span>
                        <input
                          type="file"
                          accept="audio/*"
                          onChange={(e) => handleUploadBellAudio('warning', e)}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={savingAudio || (recordingTarget !== null && recordingTarget !== 'warning')}
                        onClick={() => handleToggleRecordBell('warning')}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors ${
                          recordingTarget === 'warning'
                            ? 'bg-rose-600 border-rose-700 text-white'
                            : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        <Mic className="w-3 h-3" />
                        <span>{recordingTarget === 'warning' ? 'Stop & Simpan' : 'Rekam Suara'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          unlockOsceAudio();
                          playOsceBell('warning', bellOptions);
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-md"
                      >
                        Putar Tes
                      </button>
                      {settings.customWarningAudioDataUrl && (
                        <button
                          type="button"
                          disabled={savingAudio}
                          onClick={() =>
                            persistAudioSettings(
                              { customWarningAudioDataUrl: null, customWarningAudioName: '' },
                              'Bel Peringatan dikembalikan ke suara bawaan keras.'
                            )
                          }
                          className="px-2 py-1.5 text-[11px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                        >
                          Pakai Bawaan
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Selected Exam: Examiner Assignment & Ordered Student Queue */}
          {activeExam && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Choose Who Examines OSCE & Their Stations */}
              <div className={`lg:col-span-6 p-5 space-y-4 ${cardClass}`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Pilih Dosen Penguji: {activeExam.examName}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Centang dosen yang menguji dan isi nomor station tugas (kosongkan untuk semua station).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveExamExaminers}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg whitespace-nowrap"
                  >
                    Simpan Penguji
                  </button>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg max-h-80 overflow-y-auto">
                  {lecturers.length === 0 ? (
                    <div className="p-5 text-xs text-slate-500 dark:text-slate-400 text-center">
                      Belum ada data Dosen Penguji.
                    </div>
                  ) : (
                    lecturers.map((d) => {
                      const entry = examinerDraft[d.id] || { selected: false, stationsText: '' };
                      return (
                        <div key={d.id} className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={entry.selected}
                              onChange={(e) =>
                                setExaminerDraft((prev) => ({
                                  ...prev,
                                  [d.id]: { selected: e.target.checked, stationsText: entry.stationsText },
                                }))
                              }
                              className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {d.fullName}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {d.identifier}
                              </div>
                            </div>
                          </label>

                          <input
                            type="text"
                            disabled={!entry.selected}
                            placeholder="Station (mis: 1, 2)"
                            value={entry.stationsText}
                            onChange={(e) =>
                              setExaminerDraft((prev) => ({
                                ...prev,
                                [d.id]: { selected: entry.selected, stationsText: e.target.value },
                              }))
                            }
                            className={`${inputClass} w-36 font-mono disabled:opacity-40`}
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Order Students #1, #2, #3... */}
              <div className={`lg:col-span-6 p-5 space-y-4 ${cardClass}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Urutan Peserta (#1 s/d #{studentQueueDraft.length})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Atur peserta mana yang masuk urutan pertama, kedua, dan seterusnya.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={addAllStudentsToQueue}
                      className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                    >
                      + Semua Peserta
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveExamStudentQueue}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg whitespace-nowrap"
                    >
                      Simpan Urutan
                    </button>
                  </div>
                </div>

                <div className="flex gap-2">
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const stId = e.target.value;
                      if (!stId || studentQueueDraft.some((x) => x.studentId === stId)) return;
                      const stObj = students.find((s) => s.id === stId);
                      setStudentQueueDraft((prev) => [
                        ...prev,
                        { studentId: stId, sessionGroup: stObj?.departmentOrCohort || '' },
                      ]);
                      e.target.value = '';
                    }}
                    className={`${inputClass} flex-1`}
                  >
                    <option value="">+ Pilih peserta untuk ditambahkan ke antrean...</option>
                    {students
                      .filter((s) => !studentQueueDraft.some((q) => q.studentId === s.id))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.identifier} — {s.fullName}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg max-h-72 overflow-y-auto">
                  {studentQueueDraft.length === 0 ? (
                    <div className="p-5 text-xs text-slate-500 dark:text-slate-400 text-center">
                      Antrean peserta kosong. Tambahkan mahasiswa/PPDS di atas.
                    </div>
                  ) : (
                    studentQueueDraft.map((item, idx) => {
                      const st = students.find((s) => s.id === item.studentId);
                      if (!st) return null;
                      return (
                        <div key={item.studentId} className="p-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-7 h-7 rounded-md bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-mono font-semibold flex items-center justify-center shrink-0">
                              #{idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {st.fullName}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {st.identifier}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveQueueItem(idx, -1)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                              title="Naikkan urutan"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === studentQueueDraft.length - 1}
                              onClick={() => moveQueueItem(idx, 1)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                              title="Turunkan urutan"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setStudentQueueDraft((prev) => prev.filter((x) => x.studentId !== item.studentId))
                              }
                              className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SEMESTER & ROTASI AKADEMIK */}
      {tab === 'academic' && (
        <div className="space-y-6 no-print">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className={`p-5 space-y-4 ${cardClass}`}>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Kelola Semester Akademik
              </h3>
              <form onSubmit={handleCreateSemester} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Kode (2026-2)"
                  value={semCode}
                  onChange={(e) => setSemCode(e.target.value)}
                  className={`${inputClass} sm:col-span-4 font-mono`}
                />
                <input
                  type="text"
                  required
                  placeholder="Nama Semester"
                  value={semName}
                  onChange={(e) => setSemName(e.target.value)}
                  className={`${inputClass} sm:col-span-5`}
                />
                <button
                  type="submit"
                  className="sm:col-span-3 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah</span>
                </button>
              </form>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
                {semesters.map((s) => (
                  <div key={s.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {s.code}
                      </span>
                      <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
                      <span className="text-slate-700 dark:text-slate-300">{s.name}</span>
                    </div>
                    <button type="button" onClick={() => handleToggleSemester(s)} className="hover:underline">
                      <StatusLabel status={s.isActive ? 'Aktif' : 'Non-Aktif'} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className={`p-5 space-y-4 ${cardClass}`}>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Kelola Rotasi / Stase IKFR-UH
              </h3>
              <form onSubmit={handleCreateRotation} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={rotSemId || semesters[0]?.id || ''}
                    onChange={(e) => setRotSemId(e.target.value)}
                    className={inputClass}
                  >
                    {semesters.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Kode (IKFR-NEURO)"
                    value={rotCode}
                    onChange={(e) => setRotCode(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                  <input
                    type="text"
                    required
                    placeholder="Nama Rotasi / Stase"
                    value={rotName}
                    onChange={(e) => setRotName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="date"
                    value={rotStart}
                    onChange={(e) => setRotStart(e.target.value)}
                    className={inputClass}
                  />
                  <input
                    type="date"
                    value={rotEnd}
                    onChange={(e) => setRotEnd(e.target.value)}
                    className={inputClass}
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Buat Rotasi</span>
                  </button>
                </div>
              </form>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg max-h-56 overflow-y-auto">
                {rotations.map((r) => (
                  <div key={r.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        <span className="font-mono">{r.code}</span> — {r.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {r.semesterName} · {r.startDate} s/d {r.endDate}
                      </div>
                    </div>
                    <button type="button" onClick={() => handleToggleRotation(r)} className="hover:underline">
                      <StatusLabel status={r.isActive ? 'Aktif' : 'Non-Aktif'} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className={`p-5 space-y-4 ${cardClass}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Penempatan Terintegrasi Peserta &amp; Dosen per Rotasi
              </h3>
              <select
                value={activeManageRotId}
                onChange={(e) => setManageRotId(e.target.value)}
                className={inputClass}
              >
                {rotations.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.semesterName} · {r.code} — {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 space-y-3 border border-slate-200 dark:border-slate-700 rounded-lg p-4 bg-slate-50/50 dark:bg-slate-900/50">
                <input
                  type="text"
                  placeholder="Label Kelompok / Stase"
                  value={bulkGroupLabel}
                  onChange={(e) => setBulkGroupLabel(e.target.value)}
                  className={`${inputClass} w-full`}
                />
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg">
                  {users
                    .filter((u) => u.role === 'mahasiswa' || u.role === 'dosen')
                    .map((u) => {
                      const checked = bulkUserIds.includes(u.id);
                      return (
                        <label
                          key={u.id}
                          className="flex items-center gap-2.5 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setBulkUserIds((prev) =>
                                checked ? prev.filter((x) => x !== u.id) : [...prev, u.id]
                              )
                            }
                            className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {u.fullName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                              {u.role.toUpperCase()} · {u.identifier}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                </div>
                <button
                  type="button"
                  disabled={bulkUserIds.length === 0 || !activeManageRotId}
                  onClick={handleBulkEnroll}
                  className="w-full py-2 px-3 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg disabled:opacity-50"
                >
                  Daftarkan ({bulkUserIds.length}) ke Rotasi
                </button>
              </div>

              <div className="lg:col-span-7 border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Terdaftar pada Rotasi ({rotEnrollments.length})
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                  {rotEnrollments.map((en) => (
                    <div key={en.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {en.fullName}{' '}
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            ({en.identifier})
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {en.role === 'dosen' ? 'Dosen Penguji' : 'Peserta'} · {en.groupLabel || 'Umum'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveEnrollment(en.id)}
                        className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PESERTA MAHASISWA / PPDS */}
      {tab === 'mahasiswa' && (
        <div className="space-y-6 no-print">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <form onSubmit={(e) => handleCreateUser(e, 'mahasiswa')} className={`xl:col-span-7 p-5 space-y-4 ${cardClass}`}>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Tambah Peserta OSCE IKFR-UH (Mahasiswa / Residen PPDS)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Peserta terdaftar hanya untuk dinilai oleh Dosen Penguji (tidak perlu login aplikasi).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    NIM / Nomor Peserta
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="C014251099"
                    value={newIdentifier}
                    onChange={(e) => setNewIdentifier(e.target.value)}
                    className={`${inputClass} w-full font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nama Lengkap Peserta
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Nama lengkap"
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Angkatan / Kelompok
                  </label>
                  <input
                    type="text"
                    placeholder="PPDS IKFR-UH · Kelompok A"
                    value={newDeptCohort}
                    onChange={(e) => setNewDeptCohort(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email (Opsional)
                  </label>
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tempatkan ke Rotasi
                  </label>
                  <select
                    value={newRotId || rotations[0]?.id || ''}
                    onChange={(e) => setNewRotId(e.target.value)}
                    className={`${inputClass} w-full`}
                  >
                    <option value="">Tanpa rotasi dulu</option>
                    {rotations.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Kelompok
                  </label>
                  <input
                    type="text"
                    placeholder="Kelompok A"
                    value={newGroupLabel}
                    onChange={(e) => setNewGroupLabel(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Simpan Peserta OSCE</span>
              </button>
            </form>

            <div className={`xl:col-span-5 p-5 space-y-4 ${cardClass}`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Impor Batch Peserta
                </h3>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 border border-teal-200 dark:border-teal-800 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Unggah Excel/CSV</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => handleImportExcelFile(e, 'mahasiswa')}
                    className="hidden"
                  />
                </label>
              </div>
              <textarea
                rows={4}
                placeholder={`C014251010, dr. Andi Makkasau, PPDS IKFR-UH, andi@ikfr-uh.ac.id\nC014251011, dr. Nurul Hikmah, PPDS IKFR-UH, nurul@ikfr-uh.ac.id`}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                className={`${inputClass} w-full font-mono`}
              />
              <button
                type="button"
                onClick={() => handleImportText('mahasiswa')}
                className="w-full py-2 px-4 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
              >
                Proses Impor Peserta
              </button>
            </div>
          </div>

          <div className={`${cardClass} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4">NIM &amp; Nama Peserta</th>
                    <th className="py-3 px-4">Angkatan / Kelompok</th>
                    <th className="py-3 px-4">Status Peserta</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {students.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{u.fullName}</div>
                        <div className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {u.identifier} {u.email ? `· ${u.email}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {u.departmentOrCohort || '-'}
                      </td>
                      <td className="py-3 px-4">
                        <button type="button" onClick={() => handleToggleUserActive(u)} className="hover:underline">
                          <StatusLabel status={u.isActive ? 'Aktif' : 'Non-Aktif'} />
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(u.id)}
                          className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DOSEN PENGUJI + SELECTABLE QR CARD PRINTING & PDF */}
      {tab === 'dosen' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 no-print">
            <form onSubmit={(e) => handleCreateUser(e, 'dosen')} className={`xl:col-span-7 p-5 space-y-4 ${cardClass}`}>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Tambah Dosen Penguji IKFR-UH &amp; Kredensial QR / Manual
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="NIDN / NIP"
                  value={newIdentifier}
                  onChange={(e) => setNewIdentifier(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
                <input
                  type="text"
                  required
                  placeholder="Nama Lengkap & Gelar (mis: dr. ..., Sp.KFR)"
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className={inputClass}
                />
                <input
                  type="text"
                  placeholder="Divisi IKFR-UH (mis: Neurorehabilitasi)"
                  value={newDeptCohort}
                  onChange={(e) => setNewDeptCohort(e.target.value)}
                  className={inputClass}
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className={inputClass}
                />
                <input
                  type="text"
                  placeholder="Username Login (default NIDN)"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
                <input
                  type="text"
                  placeholder="Kata Sandi / PIN Manual"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newQrEnabled}
                      onChange={(e) => setNewQrEnabled(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                    />
                    <span>Generate QR Otomatis</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newManualEnabled}
                      onChange={(e) => setNewManualEnabled(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                    />
                    <span>Aktifkan Login Manual</span>
                  </label>
                </div>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Simpan Dosen</span>
                </button>
              </div>
            </form>

            <div className={`xl:col-span-5 p-5 space-y-4 ${cardClass}`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Impor Batch &amp; Cetak Kartu QR Terpilih
                </h3>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 border border-teal-200 dark:border-teal-800 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Unggah Excel/CSV</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => handleImportExcelFile(e, 'dosen')}
                    className="hidden"
                  />
                </label>
              </div>

              <textarea
                rows={3}
                placeholder="NIDN, Nama & Gelar Sp.KFR, Divisi IKFR, Email, Sandi"
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                className={`${inputClass} w-full font-mono`}
              />

              <button
                type="button"
                onClick={() => handleImportText('dosen')}
                className="w-full py-2 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
              >
                Impor Batch Penguji
              </button>
            </div>
          </div>

          {/* Selectable QR Printing Bar */}
          <div className={`p-4 flex flex-wrap items-center justify-between gap-3 no-print ${cardClass}`}>
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Pilihan Cetak Kartu QR ({selectedQrUsers.length} dipilih):
              </span>
              <button
                type="button"
                onClick={() =>
                  setSelectedQrIds(
                    qrEligibleCandidates
                      .filter((u) => u.qrEnabled && u.qrToken)
                      .map((u) => u.id)
                  )
                }
                className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors"
              >
                Pilih Semua QR Aktif
              </button>
              <button
                type="button"
                onClick={() => setSelectedQrIds([])}
                className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors"
              >
                Batal Pilih
              </button>
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={includeAdminsInQrPrint}
                  onChange={(e) => setIncludeAdminsInQrPrint(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                />
                <span>Sertakan Akun Admin ({admins.length})</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedQrUsers.length === 0}
                onClick={() => setQrPrintPreviewOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 border border-teal-200 dark:border-teal-800 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Pratinjau &amp; Cetak Terpilih ({selectedQrUsers.length})</span>
              </button>
              <button
                type="button"
                disabled={selectedQrUsers.length === 0}
                onClick={() => exportBatchQrCardsPdf(selectedQrUsers, settings)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Unduh PDF Terpilih ({selectedQrUsers.length})</span>
              </button>
            </div>
          </div>

          <div className={`${cardClass} overflow-hidden no-print`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4 w-10">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua untuk cetak QR"
                        checked={
                          qrEligibleCandidates.filter((u) => u.qrEnabled && u.qrToken).length > 0 &&
                          qrEligibleCandidates
                            .filter((u) => u.qrEnabled && u.qrToken)
                            .every((u) => selectedQrIds.includes(u.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedQrIds(
                              qrEligibleCandidates
                                .filter((u) => u.qrEnabled && u.qrToken)
                                .map((u) => u.id)
                            );
                          } else {
                            setSelectedQrIds([]);
                          }
                        }}
                        className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                      />
                    </th>
                    <th className="py-3 px-4">NIDN &amp; Nama Penguji</th>
                    <th className="py-3 px-4">Divisi / Departemen</th>
                    <th className="py-3 px-4">Login Manual</th>
                    <th className="py-3 px-4">QR Code</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Aksi &amp; QR PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {qrEligibleCandidates.map((u) => {
                    const checked = selectedQrIds.includes(u.id);
                    const hasQr = u.qrEnabled && Boolean(u.qrToken);
                    return (
                      <tr
                        key={u.id}
                        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${
                          checked ? 'bg-teal-50/30 dark:bg-teal-950/20' : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <input
                            type="checkbox"
                            disabled={!hasQr}
                            checked={checked && hasQr}
                            onChange={() => toggleQrSelect(u.id)}
                            className="rounded border-slate-300 dark:border-slate-600 text-teal-700 disabled:opacity-30"
                          />
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {u.fullName}{' '}
                            {u.role === 'admin' && (
                              <span className="text-[11px] font-mono text-teal-700 dark:text-teal-400">
                                [Admin]
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {u.identifier}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          {u.departmentOrCohort || '-'}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono text-slate-900 dark:text-slate-100">{u.username}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {u.hasPassword ? 'Sandi aktif' : 'Sandi belum diatur'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-slate-800 dark:text-slate-200">
                            {hasQr ? 'QR Aktif' : 'Non-Aktif'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <button type="button" onClick={() => handleToggleUserActive(u)} className="hover:underline">
                            <StatusLabel status={u.isActive ? 'Aktif' : 'Non-Aktif'} />
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenQrModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 border border-teal-200 dark:border-teal-800 rounded-md"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>QR / PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openCredentialModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Login</span>
                          </button>
                          {u.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u.id)}
                              className="inline-flex items-center p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Selectable QR Cards Printable Sheet (visible on print when preview open or triggered) */}
          {qrPrintPreviewOpen && (
            <>
              <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 no-print">
                <div className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
                  <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Pratinjau Cetak Kartu QR Terpilih ({selectedQrUsers.length} Kartu)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Hanya penguji / administrator yang Anda centang akan dicetak atau diunduh ke PDF.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQrPrintPreviewOpen(false)}
                      className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-100 dark:bg-slate-900/60">
                    {selectedQrUsers.map((u) => (
                      <div
                        key={u.id}
                        className="bg-white border border-slate-300 rounded-lg overflow-hidden shadow-xs"
                      >
                        <div className="bg-[#0B2D2A] text-white px-4 py-2 flex items-center justify-between">
                          <span className="text-[11px] font-bold tracking-wide">
                            {u.role === 'admin' ? 'ADMINISTRATOR OSCE IKFR-UH' : 'DOSEN PENGUJI OSCE IKFR-UH'}
                          </span>
                          <span className="text-[10px] font-mono text-teal-200">{u.identifier}</span>
                        </div>
                        <div className="p-4 flex items-center gap-4">
                          <div className="w-24 h-24 border border-slate-200 rounded-md p-1 bg-white shrink-0 flex items-center justify-center">
                            {qrPreviewImages[u.id] ? (
                              <img
                                src={qrPreviewImages[u.id]}
                                alt={`QR ${u.fullName}`}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <span className="text-[10px] text-slate-400">Memuat...</span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1 text-slate-900">
                            <div className="text-xs font-bold leading-snug">{u.fullName}</div>
                            <div className="text-[11px] text-slate-600">{u.departmentOrCohort || 'IKFR-UH'}</div>
                            <div className="text-[11px] font-mono text-slate-700">User: {u.username}</div>
                            <div className="text-[10px] font-mono text-teal-700 truncate pt-1">
                              {u.qrToken}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5 bg-white dark:bg-[#111921]">
                    <button
                      type="button"
                      onClick={() => setQrPrintPreviewOpen(false)}
                      className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg"
                    >
                      Tutup
                    </button>
                    <button
                      type="button"
                      onClick={() => exportBatchQrCardsPdf(selectedQrUsers, settings)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-lg"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Unduh PDF ({selectedQrUsers.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Cetak Sekarang</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Clean print-only sheet */}
              <div className="print-only p-4">
                <h2 className="text-sm font-bold text-slate-900 mb-1">
                  Kartu Akses QR Code OSCE IKFR-UH ({selectedQrUsers.length} Terpilih)
                </h2>
                <p className="text-xs text-slate-600 mb-4">{settings.institutionName}</p>
                <div className="grid grid-cols-2 gap-4">
                  {selectedQrUsers.map((u) => (
                    <div key={u.id} className="border border-slate-400 rounded-md overflow-hidden break-inside-avoid">
                      <div className="bg-[#0B2D2A] text-white px-3 py-1.5 text-[11px] font-bold">
                        {u.role === 'admin' ? 'ADMINISTRATOR OSCE IKFR-UH' : 'DOSEN PENGUJI OSCE IKFR-UH'}
                      </div>
                      <div className="p-3 flex items-center gap-3">
                        {qrPreviewImages[u.id] && (
                          <img src={qrPreviewImages[u.id]} alt={u.fullName} className="w-24 h-24" />
                        )}
                        <div className="text-xs text-slate-900 space-y-1">
                          <div className="font-bold">{u.fullName}</div>
                          <div>NIDN: {u.identifier}</div>
                          <div>User: {u.username}</div>
                          <div className="text-[10px] font-mono text-teal-800">{u.qrToken}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 5: PROFIL ADMIN, UBAH PASSWORD & PENGATURAN SISTEM */}
      {tab === 'admin_profile' && (
        <div className="space-y-6 no-print">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={handleSaveSelfProfile} className={`lg:col-span-6 p-6 space-y-4 ${cardClass}`}>
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Profil Administrator Terdaftar
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Kelola identitas akun Anda yang sedang aktif.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenQrModal(currentUser)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-lg"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Kartu QR Saya</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nama Lengkap
                  </label>
                  <input
                    type="text"
                    required
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username Login
                  </label>
                  <input
                    type="text"
                    required
                    value={profUsername}
                    onChange={(e) => setProfUsername(e.target.value)}
                    className={`${inputClass} w-full font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    NIP / Kode Admin
                  </label>
                  <input
                    type="text"
                    required
                    value={profIdentifier}
                    onChange={(e) => setProfIdentifier(e.target.value)}
                    className={`${inputClass} w-full font-mono`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={profEmail}
                    onChange={(e) => setProfEmail(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
              </div>

              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
              >
                Perbarui Profil Admin
              </button>
            </form>

            <form onSubmit={handleChangeSelfPassword} className={`lg:col-span-6 p-6 space-y-4 ${cardClass}`}>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Ubah Kata Sandi Administrator
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Perbarui kata sandi akun Administrator Anda secara aman.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Kata Sandi Lama
                  </label>
                  <input
                    type="password"
                    required={currentUser.hasPassword}
                    placeholder={currentUser.hasPassword ? 'Masukkan kata sandi saat ini' : 'Belum ada sandi lama'}
                    value={oldPass}
                    onChange={(e) => setOldPass(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Kata Sandi Baru (Min 6 karakter)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassSelf}
                    onChange={(e) => setNewPassSelf(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Konfirmasi Kata Sandi Baru
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassSelf}
                    onChange={(e) => setConfirmPassSelf(e.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Simpan Kata Sandi Baru</span>
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={handleSaveSettings} className={`lg:col-span-6 p-6 space-y-4 ${cardClass}`}>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pengaturan Institusi IKFR-UH &amp; Kebijakan Login
              </h3>
              <input
                type="text"
                value={instName}
                onChange={(e) => setInstName(e.target.value)}
                className={`${inputClass} w-full`}
              />
              <input
                type="text"
                value={facName}
                onChange={(e) => setFacName(e.target.value)}
                className={`${inputClass} w-full`}
              />
              <div className="flex items-center gap-3">
                <label className="text-xs text-slate-700 dark:text-slate-300">NBL Default:</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={defaultPass}
                  onChange={(e) => setDefaultPass(Number(e.target.value) || 75)}
                  className={`${inputClass} w-24 font-mono`}
                />
              </div>

              <label className="flex items-center justify-between p-3 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <span>Izinkan Dosen Penguji Login via QR Code</span>
                <input
                  type="checkbox"
                  checked={allowQr}
                  onChange={(e) => setAllowQr(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                />
              </label>
              <label className="flex items-center justify-between p-3 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <span>Izinkan Dosen Penguji Login Manual</span>
                <input
                  type="checkbox"
                  checked={allowManual}
                  onChange={(e) => setAllowManual(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
                >
                  Simpan Pengaturan Sistem
                </button>
                <button
                  type="button"
                  onClick={handleLoadSampleData}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-lg hover:bg-teal-100"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>Reset / Muat Simulasi IKFR-UH</span>
                </button>
              </div>
            </form>

            <div className={`lg:col-span-6 p-6 space-y-4 ${cardClass}`}>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Daftar Admin Terdaftar ({admins.length})
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
                {admins.map((adm) => (
                  <div key={adm.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {adm.fullName} {adm.id === currentUser.id ? '(Anda)' : ''}
                      </div>
                      <div className="font-mono text-slate-500 dark:text-slate-400">
                        {adm.username} · {adm.identifier}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenQrModal(adm)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-md"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>QR PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openCredentialModal(adm)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Sandi</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={(e) => handleCreateUser(e, 'admin')} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Tambah Administrator Baru
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="Nama Lengkap"
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    className={inputClass}
                  />
                  <input
                    type="text"
                    required
                    placeholder="Kode / NIP"
                    value={newIdentifier}
                    onChange={(e) => setNewIdentifier(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                  <input
                    type="text"
                    required
                    placeholder="Username"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                  <input
                    type="password"
                    required
                    placeholder="Kata Sandi"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg"
                >
                  Tambah Administrator
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Credential Edit Modal */}
      {credEditUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSaveCredentials}
            className="bg-white dark:bg-[#111921] border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Atur Login Manual &amp; QR: {credEditUser.fullName}
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Username Login Manual
              </label>
              <input
                type="text"
                required
                value={credUsername}
                onChange={(e) => setCredUsername(e.target.value)}
                className={`${inputClass} w-full font-mono`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Kata Sandi / PIN Baru (Kosongkan jika tidak ingin mengubah)
              </label>
              <input
                type="text"
                placeholder="Masukkan sandi/PIN baru (min 4 karakter)"
                value={credPassword}
                onChange={(e) => setCredPassword(e.target.value)}
                className={`${inputClass} w-full font-mono`}
              />
            </div>
            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={credManualEnabled}
                  onChange={(e) => setCredManualEnabled(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                />
                <span>Izinkan akun ini login manual</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={credQrEnabled}
                  onChange={(e) => setCredQrEnabled(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-teal-700"
                />
                <span>Izinkan akun ini login via QR Code</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCredEditUser(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg"
              >
                Simpan Kredensial
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
