export type UserRole = 'admin' | 'dosen' | 'mahasiswa';

export type GlobalRating = 'Tidak Lulus' | 'Borderline' | 'Lulus' | 'Superior';
export type PassStatus = 'Lulus' | 'Remedial' | 'Tidak Lulus';
export type ExamStatus = 'draft' | 'berlangsung' | 'selesai';
export type TimerStatus = 'idle' | 'running' | 'paused';

export interface UserAccount {
  id: string;
  role: UserRole;
  username: string;
  qrEnabled: boolean;
  manualEnabled: boolean;
  hasPassword: boolean;
  qrToken: string | null;
  fullName: string;
  identifier: string;
  departmentOrCohort: string;
  email: string;
  isActive: boolean;
  createdAt: string;
}

export interface Semester {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: string;
}

export interface Rotation {
  id: string;
  semesterId: string;
  semesterName?: string;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  createdAt: string;
}

export interface RotationEnrollment {
  id: string;
  rotationId: string;
  userId: string;
  role: 'mahasiswa' | 'dosen';
  groupLabel: string;
  fullName?: string;
  identifier?: string;
  departmentOrCohort?: string;
  username?: string;
}

export interface ExamExaminer {
  id: string;
  examId: string;
  examinerId: string;
  stationNumbers: number[];
  fullName?: string;
  identifier?: string;
  departmentOrCohort?: string;
}

export interface ExamStudent {
  id: string;
  examId: string;
  studentId: string;
  queueOrder: number;
  sessionGroup: string;
  fullName?: string;
  identifier?: string;
  departmentOrCohort?: string;
}

export interface ExamTimerState {
  examId: string;
  stationCount: number;
  timerDurationMinutes: number;
  timerStatus: TimerStatus;
  timerStartedAt: string | null;
  timerRemainingSeconds: number;
  timerWarningSeconds: number;
  liveRemainingSeconds: number;
  serverNow: string;
}

export interface OsceExam {
  id: string;
  semesterId: string;
  semesterName?: string;
  rotationId: string;
  rotationName?: string;
  examName: string;
  examDate: string;
  stationCount: number;
  status: ExamStatus;
  notes: string;
  timerDurationMinutes: number;
  timerStatus: TimerStatus;
  timerStartedAt: string | null;
  timerRemainingSeconds: number;
  timerWarningSeconds: number;
  liveRemainingSeconds: number;
  serverNow: string;
  createdBy: string;
  createdAt: string;
  examiners: ExamExaminer[];
  students: ExamStudent[];
}

export interface RubricItem {
  id: string;
  rubricId: string;
  orderIndex: number;
  category: string;
  title: string;
  description: string;
  maxScore: number;
  weight: number;
  isCritical: boolean;
  scaleLabels: string[];
}

export interface Rubric {
  id: string;
  examId: string | null;
  examName?: string;
  rotationId: string;
  rotationName?: string;
  semesterId?: string;
  semesterName?: string;
  stationNumber: number;
  stationName: string;
  clinicalDomain: string;
  scenario: string;
  examinerInstructions: string;
  spInstructions: string;
  equipmentList: string;
  durationMinutes: number;
  passingScore: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  items: RubricItem[];
}

export interface AssessmentItemScore {
  score: number;
  note?: string;
}

export interface Assessment {
  id: string;
  examId: string | null;
  examName?: string;
  semesterId: string;
  semesterName?: string;
  rotationId: string;
  rotationName?: string;
  rubricId: string;
  stationNumber?: number;
  stationName?: string;
  clinicalDomain?: string;
  passingScore?: number;
  studentId: string;
  studentName?: string;
  studentIdentifier?: string;
  studentCohort?: string;
  examinerId: string;
  examinerName?: string;
  examinerIdentifier?: string;
  itemScores: Record<string, AssessmentItemScore>;
  rawScore: number;
  maxRawScore: number;
  finalScore: number;
  globalRating: GlobalRating;
  passStatus: PassStatus;
  feedback: string;
  durationUsedSeconds: number;
  assessedAt: string;
}

export interface StudentRecapStationScore {
  rubricId: string;
  stationNumber: number;
  stationName: string;
  clinicalDomain: string;
  passingScore: number;
  assessmentId: string | null;
  finalScore: number | null;
  globalRating: GlobalRating | null;
  passStatus: PassStatus | null;
  examinerName: string | null;
  assessedAt: string | null;
}

export interface StudentRecap {
  studentId: string;
  fullName: string;
  identifier: string;
  cohort: string;
  examId: string | null;
  examName: string;
  rotationId: string;
  rotationName: string;
  semesterId: string;
  semesterName: string;
  totalStations: number;
  completedStations: number;
  averageScore: number;
  passedStations: number;
  overallStatus: 'Lulus' | 'Remedial' | 'Tidak Lulus' | 'Belum Lengkap';
  stationScores: StudentRecapStationScore[];
}

export interface SystemSettings {
  institutionName: string;
  facultyName: string;
  allowQrLogin: boolean;
  allowManualLogin: boolean;
  defaultPassingScore: number;
  bellVolumePercent?: number;
  customWarningAudioDataUrl?: string | null;
  customWarningAudioName?: string;
  customEndAudioDataUrl?: string | null;
  customEndAudioName?: string;
}

export interface AuthSession {
  token: string;
  user: UserAccount;
}
