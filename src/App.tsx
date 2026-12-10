import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  History,
  Lock,
  LogOut,
  Menu,
  Moon,
  Shield,
  Stethoscope,
  Sun,
  TableProperties,
  Unlock,
  X,
} from 'lucide-react';
import { apiRequest } from './lib/api.ts';
import {
  exportAssessmentsToExcel,
  exportAssessmentsToPdf,
  type ExportFilterSummary,
} from './lib/exportUtils.ts';
import { LoginPortal } from './components/LoginPortal.tsx';
import { AssessmentFormView, type AssessmentEditTarget } from './components/AssessmentFormView.tsx';
import { GradesAndHistoryView } from './components/GradesAndHistoryView.tsx';
import { StudentRecapView } from './components/StudentRecapView.tsx';
import { RubricBuilderView } from './components/RubricBuilderView.tsx';
import { AdminPanelView } from './components/AdminPanelView.tsx';
import { QrCodeModal } from './components/QrCodeModal.tsx';
import type { FilterCriteria } from './components/FilterBar.tsx';
import type {
  Assessment,
  AuthSession,
  OsceExam,
  Rotation,
  RotationEnrollment,
  Rubric,
  Semester,
  StudentRecap,
  SystemSettings,
  UserAccount,
} from './types/osce.ts';

type ActiveTab = 'assess' | 'grades' | 'history' | 'recap' | 'rubrics' | 'admin';

const defaultSettings: SystemSettings = {
  institutionName: 'Departemen IKFR — Fakultas Kedokteran Universitas Hasanuddin (IKFR-UH)',
  facultyName: 'PPDS & Kepaniteraan Klinik IKFR-UH',
  allowQrLogin: true,
  allowManualLogin: true,
  defaultPassingScore: 75,
};

const emptyFilters: FilterCriteria = {
  examId: '',
  semesterId: '',
  rotationId: '',
  rubricId: '',
  examinerId: '',
  passStatus: 'Semua',
  dateFrom: '',
  dateTo: '',
  search: '',
};

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('osce_ikfr_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch {
      // Ignore storage access errors
    }
    return 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('osce_ikfr_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const [booting, setBooting] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [settings, setSettings] = useState<SystemSettings>(defaultSettings);
  const [session, setSession] = useState<AuthSession | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('assess');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [exams, setExams] = useState<OsceExam[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [rotations, setRotations] = useState<Rotation[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [enrollments, setEnrollments] = useState<RotationEnrollment[]>([]);
  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [recaps, setRecaps] = useState<StudentRecap[]>([]);

  const [filters, setFilters] = useState<FilterCriteria>(emptyFilters);
  const [qrModalUser, setQrModalUser] = useState<UserAccount | null>(null);
  const [editTarget, setEditTarget] = useState<AssessmentEditTarget | null>(null);

  useEffect(() => {
    apiRequest<{ needsAdminSetup: boolean; settings: SystemSettings }>('/api/auth/status')
      .then((res) => {
        setNeedsAdminSetup(res.needsAdminSetup);
        setSettings(res.settings);
      })
      .catch(() => {})
      .finally(() => setBooting(false));
  }, []);

  const loadWorkspaceData = useCallback(
    async (tok: string, currentFilters: FilterCriteria, roleHint?: string) => {
      const qs = new URLSearchParams();
      if (currentFilters.examId) qs.set('examId', currentFilters.examId);
      if (currentFilters.semesterId) qs.set('semesterId', currentFilters.semesterId);
      if (currentFilters.rotationId) qs.set('rotationId', currentFilters.rotationId);
      if (currentFilters.rubricId) qs.set('rubricId', currentFilters.rubricId);
      if (roleHint === 'admin' && currentFilters.examinerId) {
        qs.set('examinerId', currentFilters.examinerId);
      }
      if (currentFilters.passStatus && currentFilters.passStatus !== 'Semua') {
        qs.set('passStatus', currentFilters.passStatus);
      }
      if (currentFilters.dateFrom) qs.set('dateFrom', currentFilters.dateFrom);
      if (currentFilters.dateTo) qs.set('dateTo', currentFilters.dateTo);
      if (currentFilters.search) qs.set('search', currentFilters.search);

      const recapQs = new URLSearchParams();
      if (currentFilters.examId) recapQs.set('examId', currentFilters.examId);
      if (currentFilters.semesterId) recapQs.set('semesterId', currentFilters.semesterId);
      if (currentFilters.rotationId) recapQs.set('rotationId', currentFilters.rotationId);
      if (currentFilters.passStatus && currentFilters.passStatus !== 'Semua') {
        recapQs.set('passStatus', currentFilters.passStatus);
      }
      if (currentFilters.search) recapQs.set('search', currentFilters.search);

      const mePromise = apiRequest<{ user: UserAccount; settings: SystemSettings }>('/api/auth/me', {
        token: tok,
      });

      const [meRes, examRes, semRes, rotRes, usrRes, enrRes, rubRes, asmRes] = await Promise.all([
        mePromise,
        apiRequest<{ exams: OsceExam[] }>('/api/exams', { token: tok }),
        apiRequest<{ semesters: Semester[] }>('/api/semesters', { token: tok }),
        apiRequest<{ rotations: Rotation[] }>('/api/rotations', { token: tok }),
        apiRequest<{ users: UserAccount[] }>('/api/users', { token: tok }),
        apiRequest<{ enrollments: RotationEnrollment[] }>('/api/enrollments', { token: tok }),
        apiRequest<{ rubrics: Rubric[] }>('/api/rubrics', { token: tok }),
        apiRequest<{ assessments: Assessment[] }>(`/api/assessments?${qs.toString()}`, {
          token: tok,
        }),
      ]);

      let nextRecaps: StudentRecap[] = [];
      if (meRes.user.role === 'admin') {
        const recRes = await apiRequest<{ recaps: StudentRecap[] }>(`/api/recap?${recapQs.toString()}`, {
          token: tok,
        });
        nextRecaps = recRes.recaps;
      }

      setSettings(meRes.settings);
      setExams(examRes.exams);
      setSemesters(semRes.semesters);
      setRotations(rotRes.rotations);
      setUsers(usrRes.users);
      setEnrollments(enrRes.enrollments);
      setRubrics(rubRes.rubrics);
      setAssessments(asmRes.assessments);
      setRecaps(nextRecaps);
    },
    []
  );

  useEffect(() => {
    if (!session) return;
    loadWorkspaceData(session.token, filters, session.user.role).catch(() => {});
  }, [session, filters, loadWorkspaceData]);

  const handleLoginSuccess = (newSession: AuthSession, newSettings: SystemSettings) => {
    setNeedsAdminSetup(false);
    setSettings(newSettings);
    setSession(newSession);
    if (newSession.user.role === 'admin') {
      setActiveTab('admin');
    } else {
      setActiveTab('assess');
    }
  };

  const handleLogout = () => {
    setSession(null);
    setFilters(emptyFilters);
    apiRequest<{ needsAdminSetup: boolean; settings: SystemSettings }>('/api/auth/status')
      .then((res) => {
        setNeedsAdminSetup(res.needsAdminSetup);
        setSettings(res.settings);
      })
      .catch(() => {});
  };

  const handleRefresh = async () => {
    if (!session) return;
    await loadWorkspaceData(session.token, filters, session.user.role);
  };

  const handleRegenerateQr = async (userId: string) => {
    if (!session) return;
    const res = await apiRequest<{ user: UserAccount }>(`/api/users/${userId}/regenerate-qr`, {
      method: 'POST',
      token: session.token,
      body: {},
    });
    setQrModalUser(res.user);
    if (session.user.id === res.user.id) {
      setSession((prev) => (prev ? { ...prev, user: res.user } : prev));
    }
    await handleRefresh();
  };

  const filterSummary: ExportFilterSummary = useMemo(() => {
    const exObj = exams.find((ex) => ex.id === filters.examId);
    const sem = semesters.find((s) => s.id === filters.semesterId);
    const rot = rotations.find((r) => r.id === filters.rotationId);
    const rub = rubrics.find((rb) => rb.id === filters.rubricId);
    const ex = users.find((u) => u.id === filters.examinerId);
    return {
      examLabel: exObj ? exObj.examName : 'Semua Nama Ujian OSCE IKFR-UH',
      semesterLabel: sem ? sem.name : 'Semua Semester',
      rotationLabel: rot ? `${rot.code} — ${rot.name}` : 'Semua Rotasi',
      stationLabel: rub ? `Station ${rub.stationNumber}: ${rub.stationName}` : 'Semua Station',
      examinerLabel: ex ? ex.fullName : 'Semua Dosen Penguji',
      statusLabel: filters.passStatus || 'Semua',
      dateRangeLabel:
        filters.dateFrom || filters.dateTo
          ? `${filters.dateFrom || 'Awal'} s/d ${filters.dateTo || 'Sekarang'}`
          : 'Semua Tanggal',
      searchLabel: filters.search,
    };
  }, [exams, filters, rotations, rubrics, semesters, users]);

  const handleExportExcel = () => {
    exportAssessmentsToExcel(assessments, recaps, filterSummary, settings);
  };

  const handleExportPdf = (mode: 'detail' | 'recap') => {
    exportAssessmentsToPdf(mode, assessments, recaps, filterSummary, settings);
  };

  const liveExamCount = useMemo(
    () => exams.filter((e) => e.status === 'berlangsung').length,
    [exams]
  );

  const navItems = useMemo(() => {
    if (!session) return [];
    if (session.user.role !== 'admin') {
      return [
        { id: 'assess' as ActiveTab, label: 'Isi Nilai Station', icon: ClipboardCheck },
        { id: 'grades' as ActiveTab, label: 'Nilai Peserta Saya', icon: TableProperties },
        { id: 'history' as ActiveTab, label: 'Riwayat Penilaian Saya', icon: History },
      ];
    }
    return [
      { id: 'assess' as ActiveTab, label: 'Isi Rubrik Ujian', icon: ClipboardCheck },
      { id: 'grades' as ActiveTab, label: 'Daftar Nilai', icon: TableProperties },
      { id: 'history' as ActiveTab, label: 'Riwayat Penilaian', icon: History },
      { id: 'recap' as ActiveTab, label: 'Rekap Peserta', icon: Award },
      { id: 'rubrics' as ActiveTab, label: 'Kelola Station & Rubrik', icon: ClipboardList },
      { id: 'admin' as ActiveTab, label: 'Admin, Timer & QR', icon: Shield },
    ];
  }, [session]);

  const activeTitle = useMemo(() => {
    const found = navItems.find((n) => n.id === activeTab);
    return found?.label || 'OSCE IKFR-UH';
  }, [activeTab, navItems]);

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#090F14] flex items-center justify-center text-sm text-slate-600 dark:text-slate-300">
        Memuat sistem OSCE IKFR-UH...
      </div>
    );
  }

  if (!session) {
    return (
      <LoginPortal
        needsAdminSetup={needsAdminSetup}
        settings={settings}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  const roleLabel = session.user.role === 'admin' ? 'Administrator' : 'Dosen Penguji';

  const SidebarContent = () => (
    <div className="flex flex-col h-full bg-[#0B2220] text-[#F8FAFC]">
      <div className="px-5 py-5 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-teal-500/20 border border-teal-400/30 flex items-center justify-center shrink-0">
            <Stethoscope className="w-5 h-5 text-teal-300" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-white whitespace-nowrap">
              OSCE IKFR-UH
            </div>
            <div className="text-[11px] text-teal-200/80 truncate">{settings.facultyName}</div>
          </div>
        </div>
        <div className="text-[11px] text-slate-300/80 mt-3 line-clamp-2 leading-relaxed">
          {settings.institutionName}
        </div>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-medium tracking-[0.01em] rounded-lg transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-slate-200/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-3">
        <div className="bg-white/5 border border-white/10 rounded-lg px-3 py-2.5 text-xs space-y-0.5">
          <div className="font-semibold text-white truncate">{session.user.fullName}</div>
          <div className="text-teal-200/85 font-mono text-[11px] truncate tabular-nums">
            {roleLabel} · {session.user.identifier}
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-100 bg-white/10 hover:bg-white/15 border border-white/10 rounded-lg transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Keluar Sesi</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#090F14] flex text-slate-900 dark:text-slate-100 transition-colors">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 no-print">
        <SidebarContent />
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-full h-full z-10 shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-4 p-1.5 text-slate-300 hover:text-white rounded-md"
              aria-label="Tutup menu navigasi"
            >
              <X className="w-4 h-4" />
            </button>
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#111921]/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-4 sm:px-8 h-14 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">OSCE IKFR-UH</span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">{activeTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap tabular-nums ${
                liveExamCount > 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
              }`}
            >
              {liveExamCount > 0 ? (
                <Unlock className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
              )}
              <span>
                {liveExamCount > 0 ? `${liveExamCount} Ujian Dibuka` : 'Ujian Belum Dimulai'}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
              title="Ubah Mode Terang / Gelap"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Terang</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-600" />
                  <span className="hidden sm:inline">Gelap</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>Ekspor Excel</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('assess')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Nilai Station</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'assess' && (
            <AssessmentFormView
              token={session.token}
              currentUser={session.user}
              settings={settings}
              exams={exams}
              rubrics={rubrics}
              users={users}
              existingAssessments={assessments}
              editTarget={editTarget}
              onClearEditTarget={() => setEditTarget(null)}
              onSubmitted={handleRefresh}
              onNavigateToRubrics={() => setActiveTab('rubrics')}
            />
          )}

          {(activeTab === 'grades' || activeTab === 'history') && (
            <GradesAndHistoryView
              mode={activeTab}
              token={session.token}
              currentUser={session.user}
              assessments={assessments}
              exams={exams}
              semesters={semesters}
              rotations={rotations}
              rubrics={rubrics}
              users={users}
              filters={filters}
              onFiltersChange={setFilters}
              onRefresh={handleRefresh}
              onEditAssessment={(a) => {
                setEditTarget({
                  examId: a.examId,
                  rubricId: a.rubricId,
                  studentId: a.studentId,
                });
                setActiveTab('assess');
              }}
              onExportExcel={handleExportExcel}
              onExportPdf={() => handleExportPdf('detail')}
            />
          )}

          {activeTab === 'recap' && session.user.role === 'admin' && (
            <StudentRecapView
              recaps={recaps}
              exams={exams}
              semesters={semesters}
              rotations={rotations}
              rubrics={rubrics}
              filters={filters}
              onFiltersChange={setFilters}
              onExportExcel={handleExportExcel}
              onExportPdf={() => handleExportPdf('recap')}
            />
          )}

          {activeTab === 'rubrics' && session.user.role === 'admin' && (
            <RubricBuilderView
              token={session.token}
              currentUser={session.user}
              exams={exams}
              rotations={rotations}
              rubrics={rubrics}
              onRefresh={handleRefresh}
            />
          )}

          {activeTab === 'admin' && session.user.role === 'admin' && (
            <AdminPanelView
              token={session.token}
              currentUser={session.user}
              exams={exams}
              semesters={semesters}
              rotations={rotations}
              users={users}
              enrollments={enrollments}
              settings={settings}
              onRefresh={handleRefresh}
              onOpenQrModal={(u) => setQrModalUser(u)}
              onSessionUserUpdated={(updatedUser) =>
                setSession((prev) => (prev ? { ...prev, user: updatedUser } : prev))
              }
            />
          )}
        </main>
      </div>

      {qrModalUser && (
        <QrCodeModal
          user={qrModalUser}
          settings={settings}
          onClose={() => setQrModalUser(null)}
          onRegenerate={handleRegenerateQr}
        />
      )}
    </div>
  );
}
