import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Assessment,
  AssessmentItemScore,
  ExamExaminer,
  ExamStatus,
  ExamStudent,
  ExamTimerState,
  GlobalRating,
  OsceExam,
  PassStatus,
  Rotation,
  RotationEnrollment,
  Rubric,
  RubricItem,
  Semester,
  SystemSettings,
  TimerStatus,
  UserAccount,
  UserRole,
} from '../src/types/osce.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'osce.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS semesters (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rotations (
    id TEXT PRIMARY KEY,
    semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS osce_exams (
    id TEXT PRIMARY KEY,
    semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    rotation_id TEXT NOT NULL REFERENCES rotations(id) ON DELETE CASCADE,
    exam_name TEXT NOT NULL,
    exam_date TEXT NOT NULL,
    station_count INTEGER NOT NULL DEFAULT 4,
    status TEXT NOT NULL CHECK(status IN ('draft', 'berlangsung', 'selesai')) DEFAULT 'draft',
    notes TEXT NOT NULL DEFAULT '',
    timer_duration_minutes INTEGER NOT NULL DEFAULT 10,
    timer_status TEXT NOT NULL CHECK(timer_status IN ('idle', 'running', 'paused')) DEFAULT 'idle',
    timer_started_at TEXT,
    timer_remaining_seconds INTEGER NOT NULL DEFAULT 600,
    timer_warning_seconds INTEGER NOT NULL DEFAULT 60,
    timer_updated_at TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK(role IN ('admin', 'dosen', 'mahasiswa')),
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT,
    qr_token TEXT UNIQUE,
    qr_enabled INTEGER NOT NULL DEFAULT 1,
    manual_enabled INTEGER NOT NULL DEFAULT 1,
    full_name TEXT NOT NULL,
    identifier TEXT NOT NULL,
    department_or_cohort TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rotation_enrollments (
    id TEXT PRIMARY KEY,
    rotation_id TEXT NOT NULL REFERENCES rotations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('mahasiswa', 'dosen')),
    group_label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(rotation_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS exam_examiners (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL REFERENCES osce_exams(id) ON DELETE CASCADE,
    examiner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    station_numbers_json TEXT NOT NULL DEFAULT '[]',
    UNIQUE(exam_id, examiner_id)
  );

  CREATE TABLE IF NOT EXISTS exam_students (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL REFERENCES osce_exams(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    queue_order INTEGER NOT NULL,
    session_group TEXT NOT NULL DEFAULT '',
    UNIQUE(exam_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS rubrics (
    id TEXT PRIMARY KEY,
    exam_id TEXT REFERENCES osce_exams(id) ON DELETE CASCADE,
    rotation_id TEXT NOT NULL REFERENCES rotations(id) ON DELETE CASCADE,
    station_number INTEGER NOT NULL,
    station_name TEXT NOT NULL,
    clinical_domain TEXT NOT NULL,
    scenario TEXT NOT NULL DEFAULT '',
    examiner_instructions TEXT NOT NULL DEFAULT '',
    sp_instructions TEXT NOT NULL DEFAULT '',
    equipment_list TEXT NOT NULL DEFAULT '',
    duration_minutes INTEGER NOT NULL DEFAULT 15,
    passing_score REAL NOT NULL DEFAULT 70,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rubric_items (
    id TEXT PRIMARY KEY,
    rubric_id TEXT NOT NULL REFERENCES rubrics(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    max_score INTEGER NOT NULL DEFAULT 2,
    weight REAL NOT NULL DEFAULT 1,
    is_critical INTEGER NOT NULL DEFAULT 0,
    scale_labels_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assessments (
    id TEXT PRIMARY KEY,
    exam_id TEXT REFERENCES osce_exams(id) ON DELETE SET NULL,
    semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    rotation_id TEXT NOT NULL REFERENCES rotations(id) ON DELETE CASCADE,
    rubric_id TEXT NOT NULL REFERENCES rubrics(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    examiner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_scores_json TEXT NOT NULL,
    raw_score REAL NOT NULL,
    max_raw_score REAL NOT NULL,
    final_score REAL NOT NULL,
    global_rating TEXT NOT NULL CHECK(global_rating IN ('Tidak Lulus', 'Borderline', 'Lulus', 'Superior')),
    pass_status TEXT NOT NULL CHECK(pass_status IN ('Lulus', 'Remedial', 'Tidak Lulus')),
    feedback TEXT NOT NULL DEFAULT '',
    duration_used_seconds INTEGER NOT NULL DEFAULT 0,
    assessed_at TEXT NOT NULL
  );
`);

function ensureColumn(table: string, col: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
  }
}

ensureColumn('rubrics', 'exam_id', 'TEXT REFERENCES osce_exams(id) ON DELETE CASCADE');
ensureColumn('rubrics', 'examiner_instructions', "TEXT NOT NULL DEFAULT ''");
ensureColumn('rubrics', 'sp_instructions', "TEXT NOT NULL DEFAULT ''");
ensureColumn('rubrics', 'equipment_list', "TEXT NOT NULL DEFAULT ''");
ensureColumn('rubric_items', 'is_critical', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('assessments', 'exam_id', 'TEXT REFERENCES osce_exams(id) ON DELETE SET NULL');
ensureColumn('osce_exams', 'timer_duration_minutes', 'INTEGER NOT NULL DEFAULT 10');
ensureColumn('osce_exams', 'timer_status', "TEXT NOT NULL DEFAULT 'idle'");
ensureColumn('osce_exams', 'timer_started_at', 'TEXT');
ensureColumn('osce_exams', 'timer_remaining_seconds', 'INTEGER NOT NULL DEFAULT 600');
ensureColumn('osce_exams', 'timer_warning_seconds', 'INTEGER NOT NULL DEFAULT 60');
ensureColumn('osce_exams', 'timer_updated_at', "TEXT NOT NULL DEFAULT ''");

// Migrate legacy rubrics/assessments without exam_id into default exam per rotation if needed
function migrateLegacyExams(): void {
  const orphanRubrics = db
    .prepare('SELECT DISTINCT rotation_id FROM rubrics WHERE exam_id IS NULL')
    .all() as Array<{ rotation_id: string }>;
  for (const row of orphanRubrics) {
    const rot = db.prepare('SELECT * FROM rotations WHERE id = ?').get(row.rotation_id) as
      | { id: string; semester_id: string; name: string; start_date: string }
      | undefined;
    if (!rot) continue;
    let exam = db
      .prepare('SELECT id FROM osce_exams WHERE rotation_id = ? LIMIT 1')
      .get(rot.id) as { id: string } | undefined;
    if (!exam) {
      const examId = `exm_${crypto.randomUUID().slice(0, 8)}`;
      const stationCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM rubrics WHERE rotation_id = ?').get(rot.id) as {
          cnt: number;
        }
      ).cnt;
      db.prepare(`
        INSERT INTO osce_exams (id, semester_id, rotation_id, exam_name, exam_date, station_count, status, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'berlangsung', '', 'system', ?)
      `).run(
        examId,
        rot.semester_id,
        rot.id,
        `Ujian OSCE — ${rot.name}`,
        rot.start_date || new Date().toISOString().slice(0, 10),
        Math.max(1, stationCount),
        new Date().toISOString()
      );
      exam = { id: examId };
    }
    db.prepare('UPDATE rubrics SET exam_id = ? WHERE rotation_id = ? AND exam_id IS NULL').run(
      exam.id,
      rot.id
    );
    db.prepare('UPDATE assessments SET exam_id = ? WHERE rotation_id = ? AND exam_id IS NULL').run(
      exam.id,
      rot.id
    );
  }
}

migrateLegacyExams();

const defaultSettings: SystemSettings = {
  institutionName: 'Departemen IKFR — Fakultas Kedokteran Universitas Hasanuddin (IKFR-UH)',
  facultyName: 'PPDS & Kepaniteraan Klinik IKFR-UH',
  allowQrLogin: true,
  allowManualLogin: true,
  defaultPassingScore: 75,
  bellVolumePercent: 135,
  customWarningAudioDataUrl: null,
  customWarningAudioName: '',
  customEndAudioDataUrl: null,
  customEndAudioName: '',
};

const existingSettings = db.prepare('SELECT value FROM settings WHERE key = ?').get('system') as
  | { value: string }
  | undefined;
if (!existingSettings) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
    'system',
    JSON.stringify(defaultSettings)
  );
} else {
  try {
    const parsed = JSON.parse(existingSettings.value) as Partial<SystemSettings>;
    if (
      parsed.institutionName === 'Fakultas Kedokteran Universitas Medika Nusantara' ||
      parsed.facultyName === 'Unit Skills Lab & OSCE Terpadu'
    ) {
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'system',
        JSON.stringify({
          ...defaultSettings,
          allowQrLogin: parsed.allowQrLogin ?? true,
          allowManualLogin: parsed.allowManualLogin ?? true,
        })
      );
    }
  } catch {
    // Ignore parse error
  }
}

export function getSettings(): SystemSettings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('system') as
    | { value: string }
    | undefined;
  if (!row) return defaultSettings;
  try {
    return { ...defaultSettings, ...JSON.parse(row.value) };
  } catch {
    return defaultSettings;
  }
}

function sanitizeAudioDataUrl(input: unknown, fallback: string | null | undefined): string | null {
  if (input === null || input === '') return null;
  if (typeof input !== 'string') return fallback ?? null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Strictly permit safe audio base64 data URLs under ~4.5MB encoded
  const audioPattern = /^data:audio\/(mpeg|mp3|wav|x-wav|wave|ogg|webm|mp4|x-m4a|aac|flac)(;codecs=[a-zA-Z0-9.,_-]+)?;base64,[A-Za-z0-9+/=]+$/;
  if (!audioPattern.test(trimmed)) {
    throw new Error('Format audio tidak didukung. Gunakan file MP3, WAV, OGG, M4A, atau rekaman mikrofon WebM.');
  }
  if (trimmed.length > 4_600_000) {
    throw new Error('Ukuran file audio terlalu besar (maksimal ~3 MB).');
  }
  return trimmed;
}

export function updateSettings(partial: Partial<SystemSettings>): SystemSettings {
  const current = getSettings();
  const nextWarningUrl =
    partial.customWarningAudioDataUrl !== undefined
      ? sanitizeAudioDataUrl(partial.customWarningAudioDataUrl, current.customWarningAudioDataUrl)
      : (current.customWarningAudioDataUrl ?? null);
  const nextEndUrl =
    partial.customEndAudioDataUrl !== undefined
      ? sanitizeAudioDataUrl(partial.customEndAudioDataUrl, current.customEndAudioDataUrl)
      : (current.customEndAudioDataUrl ?? null);

  const next: SystemSettings = {
    institutionName:
      typeof partial.institutionName === 'string' && partial.institutionName.trim()
        ? partial.institutionName.trim()
        : current.institutionName,
    facultyName:
      typeof partial.facultyName === 'string' && partial.facultyName.trim()
        ? partial.facultyName.trim()
        : current.facultyName,
    allowQrLogin: typeof partial.allowQrLogin === 'boolean' ? partial.allowQrLogin : current.allowQrLogin,
    allowManualLogin:
      typeof partial.allowManualLogin === 'boolean' ? partial.allowManualLogin : current.allowManualLogin,
    defaultPassingScore:
      typeof partial.defaultPassingScore === 'number' &&
      partial.defaultPassingScore >= 0 &&
      partial.defaultPassingScore <= 100
        ? partial.defaultPassingScore
        : current.defaultPassingScore,
    bellVolumePercent:
      typeof partial.bellVolumePercent === 'number' && !Number.isNaN(partial.bellVolumePercent)
        ? Math.max(50, Math.min(200, Math.round(partial.bellVolumePercent)))
        : (current.bellVolumePercent ?? 135),
    customWarningAudioDataUrl: nextWarningUrl,
    customWarningAudioName:
      nextWarningUrl === null
        ? ''
        : typeof partial.customWarningAudioName === 'string'
        ? partial.customWarningAudioName.trim().slice(0, 120)
        : (current.customWarningAudioName ?? ''),
    customEndAudioDataUrl: nextEndUrl,
    customEndAudioName:
      nextEndUrl === null
        ? ''
        : typeof partial.customEndAudioName === 'string'
        ? partial.customEndAudioName.trim().slice(0, 120)
        : (current.customEndAudioName ?? ''),
  };
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    'system',
    JSON.stringify(next)
  );
  return next;
}

export interface DbUserRow {
  id: string;
  role: UserRole;
  username: string;
  password_hash: string | null;
  qr_token: string | null;
  qr_enabled: number;
  manual_enabled: number;
  full_name: string;
  identifier: string;
  department_or_cohort: string;
  email: string;
  is_active: number;
  created_at: string;
}

export function mapUserRow(row: DbUserRow, includeQrToken = false): UserAccount {
  return {
    id: row.id,
    role: row.role,
    username: row.username,
    qrEnabled: Boolean(row.qr_enabled),
    manualEnabled: Boolean(row.manual_enabled),
    hasPassword: Boolean(row.password_hash),
    qrToken: includeQrToken ? row.qr_token : null,
    fullName: row.full_name,
    identifier: row.identifier,
    departmentOrCohort: row.department_or_cohort,
    email: row.email,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
  };
}

export function countAdmins(): number {
  const row = db.prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`).get() as {
    cnt: number;
  };
  return row.cnt;
}

export function listSemesters(): Semester[] {
  const rows = db.prepare('SELECT * FROM semesters ORDER BY is_active DESC, code DESC').all() as Array<{
    id: string;
    code: string;
    name: string;
    is_active: number;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    isActive: Boolean(r.is_active),
    createdAt: r.created_at,
  }));
}

export function listRotations(semesterId?: string): Rotation[] {
  const query = semesterId
    ? `SELECT r.*, s.name as semester_name FROM rotations r
       JOIN semesters s ON s.id = r.semester_id
       WHERE r.semester_id = ?
       ORDER BY r.is_active DESC, r.code ASC`
    : `SELECT r.*, s.name as semester_name FROM rotations r
       JOIN semesters s ON s.id = r.semester_id
       ORDER BY r.is_active DESC, s.code DESC, r.code ASC`;
  const rows = (semesterId ? db.prepare(query).all(semesterId) : db.prepare(query).all()) as Array<{
    id: string;
    semester_id: string;
    semester_name: string;
    code: string;
    name: string;
    start_date: string;
    end_date: string;
    is_active: number;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    semesterId: r.semester_id,
    semesterName: r.semester_name,
    code: r.code,
    name: r.name,
    startDate: r.start_date,
    endDate: r.end_date,
    isActive: Boolean(r.is_active),
    createdAt: r.created_at,
  }));
}

export function computeLiveRemainingSeconds(row: {
  timer_status: string;
  timer_started_at: string | null;
  timer_remaining_seconds: number;
  timer_duration_minutes: number;
}): number {
  const baseRemaining =
    typeof row.timer_remaining_seconds === 'number' && !Number.isNaN(row.timer_remaining_seconds)
      ? row.timer_remaining_seconds
      : (row.timer_duration_minutes || 10) * 60;
  if (row.timer_status === 'running' && row.timer_started_at) {
    const startedMs = Date.parse(row.timer_started_at);
    if (!Number.isNaN(startedMs)) {
      const elapsedSec = Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
      return Math.max(0, baseRemaining - elapsedSec);
    }
  }
  return Math.max(0, baseRemaining);
}

export function getExamTimerState(examId: string): ExamTimerState | null {
  const row = db
    .prepare(
      'SELECT id, station_count, timer_duration_minutes, timer_status, timer_started_at, timer_remaining_seconds, timer_warning_seconds FROM osce_exams WHERE id = ?'
    )
    .get(examId) as
    | {
        id: string;
        station_count: number;
        timer_duration_minutes: number;
        timer_status: TimerStatus;
        timer_started_at: string | null;
        timer_remaining_seconds: number;
        timer_warning_seconds: number;
      }
    | undefined;
  if (!row) return null;
  return {
    examId: row.id,
    stationCount: Math.max(1, Math.min(30, row.station_count || 4)),
    timerDurationMinutes: row.timer_duration_minutes || 10,
    timerStatus: (row.timer_status || 'idle') as TimerStatus,
    timerStartedAt: row.timer_started_at || null,
    timerRemainingSeconds: row.timer_remaining_seconds ?? (row.timer_duration_minutes || 10) * 60,
    timerWarningSeconds: row.timer_warning_seconds ?? 60,
    liveRemainingSeconds: computeLiveRemainingSeconds(row),
    serverNow: new Date().toISOString(),
  };
}

export function listExams(rotationId?: string): OsceExam[] {
  const sql = rotationId
    ? `SELECT e.*, s.name as semester_name, rot.name as rotation_name
       FROM osce_exams e
       JOIN semesters s ON s.id = e.semester_id
       JOIN rotations rot ON rot.id = e.rotation_id
       WHERE e.rotation_id = ?
       ORDER BY e.exam_date DESC, e.created_at DESC`
    : `SELECT e.*, s.name as semester_name, rot.name as rotation_name
       FROM osce_exams e
       JOIN semesters s ON s.id = e.semester_id
       JOIN rotations rot ON rot.id = e.rotation_id
       ORDER BY CASE e.status WHEN 'berlangsung' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, e.exam_date DESC`;

  const rows = (rotationId ? db.prepare(sql).all(rotationId) : db.prepare(sql).all()) as Array<{
    id: string;
    semester_id: string;
    semester_name: string;
    rotation_id: string;
    rotation_name: string;
    exam_name: string;
    exam_date: string;
    station_count: number;
    status: ExamStatus;
    notes: string;
    timer_duration_minutes: number;
    timer_status: TimerStatus;
    timer_started_at: string | null;
    timer_remaining_seconds: number;
    timer_warning_seconds: number;
    created_by: string;
    created_at: string;
  }>;

  const exStmt = db.prepare(`
    SELECT ee.*, u.full_name, u.identifier, u.department_or_cohort
    FROM exam_examiners ee
    JOIN users u ON u.id = ee.examiner_id
    WHERE ee.exam_id = ?
    ORDER BY u.full_name ASC
  `);

  const stStmt = db.prepare(`
    SELECT es.*, u.full_name, u.identifier, u.department_or_cohort
    FROM exam_students es
    JOIN users u ON u.id = es.student_id
    WHERE es.exam_id = ?
    ORDER BY es.queue_order ASC, u.full_name ASC
  `);

  const serverNow = new Date().toISOString();

  return rows.map((r) => {
    const exRows = exStmt.all(r.id) as Array<{
      id: string;
      exam_id: string;
      examiner_id: string;
      station_numbers_json: string;
      full_name: string;
      identifier: string;
      department_or_cohort: string;
    }>;
    const examiners: ExamExaminer[] = exRows.map((x) => ({
      id: x.id,
      examId: x.exam_id,
      examinerId: x.examiner_id,
      stationNumbers: JSON.parse(x.station_numbers_json) as number[],
      fullName: x.full_name,
      identifier: x.identifier,
      departmentOrCohort: x.department_or_cohort,
    }));

    const stRows = stStmt.all(r.id) as Array<{
      id: string;
      exam_id: string;
      student_id: string;
      queue_order: number;
      session_group: string;
      full_name: string;
      identifier: string;
      department_or_cohort: string;
    }>;
    const students: ExamStudent[] = stRows.map((s) => ({
      id: s.id,
      examId: s.exam_id,
      studentId: s.student_id,
      queueOrder: s.queue_order,
      sessionGroup: s.session_group,
      fullName: s.full_name,
      identifier: s.identifier,
      departmentOrCohort: s.department_or_cohort,
    }));

    return {
      id: r.id,
      semesterId: r.semester_id,
      semesterName: r.semester_name,
      rotationId: r.rotation_id,
      rotationName: r.rotation_name,
      examName: r.exam_name,
      examDate: r.exam_date,
      stationCount: r.station_count,
      status: r.status,
      notes: r.notes,
      timerDurationMinutes: r.timer_duration_minutes || 10,
      timerStatus: (r.timer_status || 'idle') as TimerStatus,
      timerStartedAt: r.timer_started_at || null,
      timerRemainingSeconds: r.timer_remaining_seconds ?? (r.timer_duration_minutes || 10) * 60,
      timerWarningSeconds: r.timer_warning_seconds ?? 60,
      liveRemainingSeconds: computeLiveRemainingSeconds(r),
      serverNow,
      createdBy: r.created_by,
      createdAt: r.created_at,
      examiners,
      students,
    };
  });
}

export function listEnrollments(rotationId?: string): RotationEnrollment[] {
  const sql = rotationId
    ? `SELECT e.*, u.full_name, u.identifier, u.department_or_cohort, u.username
       FROM rotation_enrollments e
       JOIN users u ON u.id = e.user_id
       WHERE e.rotation_id = ?
       ORDER BY e.role ASC, u.full_name ASC`
    : `SELECT e.*, u.full_name, u.identifier, u.department_or_cohort, u.username
       FROM rotation_enrollments e
       JOIN users u ON u.id = e.user_id
       ORDER BY e.role ASC, u.full_name ASC`;
  const rows = (rotationId ? db.prepare(sql).all(rotationId) : db.prepare(sql).all()) as Array<{
    id: string;
    rotation_id: string;
    user_id: string;
    role: 'mahasiswa' | 'dosen';
    group_label: string;
    full_name: string;
    identifier: string;
    department_or_cohort: string;
    username: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    rotationId: r.rotation_id,
    userId: r.user_id,
    role: r.role,
    groupLabel: r.group_label,
    fullName: r.full_name,
    identifier: r.identifier,
    departmentOrCohort: r.department_or_cohort,
    username: r.username,
  }));
}

export function listRubrics(filter?: { rotationId?: string; examId?: string }): Rubric[] {
  const conds: string[] = [];
  const params: string[] = [];
  if (filter?.examId) {
    conds.push('rb.exam_id = ?');
    params.push(filter.examId);
  }
  if (filter?.rotationId) {
    conds.push('rb.rotation_id = ?');
    params.push(filter.rotationId);
  }
  const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const sql = `
    SELECT rb.*, rot.name as rotation_name, rot.semester_id, s.name as semester_name, ex.exam_name
    FROM rubrics rb
    JOIN rotations rot ON rot.id = rb.rotation_id
    JOIN semesters s ON s.id = rot.semester_id
    LEFT JOIN osce_exams ex ON ex.id = rb.exam_id
    ${whereSql}
    ORDER BY rot.is_active DESC, rb.station_number ASC
  `;

  const rubricRows = db.prepare(sql).all(...params) as Array<{
    id: string;
    exam_id: string | null;
    exam_name: string | null;
    rotation_id: string;
    rotation_name: string;
    semester_id: string;
    semester_name: string;
    station_number: number;
    station_name: string;
    clinical_domain: string;
    scenario: string;
    examiner_instructions: string;
    sp_instructions: string;
    equipment_list: string;
    duration_minutes: number;
    passing_score: number;
    created_by: string;
    created_at: string;
    updated_at: string;
  }>;

  const itemStmt = db.prepare(
    'SELECT * FROM rubric_items WHERE rubric_id = ? ORDER BY order_index ASC'
  );

  return rubricRows.map((rb) => {
    const itemRows = itemStmt.all(rb.id) as Array<{
      id: string;
      rubric_id: string;
      order_index: number;
      category: string;
      title: string;
      description: string;
      max_score: number;
      weight: number;
      is_critical: number;
      scale_labels_json: string;
    }>;
    const items: RubricItem[] = itemRows.map((it) => ({
      id: it.id,
      rubricId: it.rubric_id,
      orderIndex: it.order_index,
      category: it.category,
      title: it.title,
      description: it.description,
      maxScore: it.max_score,
      weight: it.weight,
      isCritical: Boolean(it.is_critical),
      scaleLabels: JSON.parse(it.scale_labels_json) as string[],
    }));
    return {
      id: rb.id,
      examId: rb.exam_id,
      examName: rb.exam_name || undefined,
      rotationId: rb.rotation_id,
      rotationName: rb.rotation_name,
      semesterId: rb.semester_id,
      semesterName: rb.semester_name,
      stationNumber: rb.station_number,
      stationName: rb.station_name,
      clinicalDomain: rb.clinical_domain,
      scenario: rb.scenario,
      examinerInstructions: rb.examiner_instructions || '',
      spInstructions: rb.sp_instructions || '',
      equipmentList: rb.equipment_list || '',
      durationMinutes: rb.duration_minutes,
      passingScore: rb.passing_score,
      createdBy: rb.created_by,
      createdAt: rb.created_at,
      updatedAt: rb.updated_at,
      items,
    };
  });
}

export interface AssessmentFilters {
  examId?: string;
  semesterId?: string;
  rotationId?: string;
  rubricId?: string;
  studentId?: string;
  examinerId?: string;
  passStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

export function listAssessments(filters: AssessmentFilters = {}): Assessment[] {
  const conditions: string[] = [];
  const params: Array<string> = [];

  if (filters.examId) {
    conditions.push('a.exam_id = ?');
    params.push(filters.examId);
  }
  if (filters.semesterId) {
    conditions.push('a.semester_id = ?');
    params.push(filters.semesterId);
  }
  if (filters.rotationId) {
    conditions.push('a.rotation_id = ?');
    params.push(filters.rotationId);
  }
  if (filters.rubricId) {
    conditions.push('a.rubric_id = ?');
    params.push(filters.rubricId);
  }
  if (filters.studentId) {
    conditions.push('a.student_id = ?');
    params.push(filters.studentId);
  }
  if (filters.examinerId) {
    conditions.push('a.examiner_id = ?');
    params.push(filters.examinerId);
  }
  if (filters.passStatus && filters.passStatus !== 'Semua') {
    conditions.push('a.pass_status = ?');
    params.push(filters.passStatus);
  }
  if (filters.dateFrom) {
    conditions.push('substr(a.assessed_at, 1, 10) >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    conditions.push('substr(a.assessed_at, 1, 10) <= ?');
    params.push(filters.dateTo);
  }
  if (filters.search) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      '(LOWER(st.full_name) LIKE ? OR LOWER(st.identifier) LIKE ? OR LOWER(rb.station_name) LIKE ? OR LOWER(ex.full_name) LIKE ? OR LOWER(COALESCE(oe.exam_name, \'\')) LIKE ?)'
    );
    params.push(q, q, q, q, q);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sql = `
    SELECT
      a.*,
      oe.exam_name,
      sem.name as semester_name,
      rot.name as rotation_name,
      rb.station_number,
      rb.station_name,
      rb.clinical_domain,
      rb.passing_score,
      st.full_name as student_name,
      st.identifier as student_identifier,
      st.department_or_cohort as student_cohort,
      ex.full_name as examiner_name,
      ex.identifier as examiner_identifier
    FROM assessments a
    LEFT JOIN osce_exams oe ON oe.id = a.exam_id
    JOIN semesters sem ON sem.id = a.semester_id
    JOIN rotations rot ON rot.id = a.rotation_id
    JOIN rubrics rb ON rb.id = a.rubric_id
    JOIN users st ON st.id = a.student_id
    JOIN users ex ON ex.id = a.examiner_id
    ${whereSql}
    ORDER BY a.assessed_at DESC
  `;

  const rows = db.prepare(sql).all(...params) as Array<{
    id: string;
    exam_id: string | null;
    exam_name: string | null;
    semester_id: string;
    semester_name: string;
    rotation_id: string;
    rotation_name: string;
    rubric_id: string;
    station_number: number;
    station_name: string;
    clinical_domain: string;
    passing_score: number;
    student_id: string;
    student_name: string;
    student_identifier: string;
    student_cohort: string;
    examiner_id: string;
    examiner_name: string;
    examiner_identifier: string;
    item_scores_json: string;
    raw_score: number;
    max_raw_score: number;
    final_score: number;
    global_rating: GlobalRating;
    pass_status: PassStatus;
    feedback: string;
    duration_used_seconds: number;
    assessed_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    examId: r.exam_id,
    examName: r.exam_name || undefined,
    semesterId: r.semester_id,
    semesterName: r.semester_name,
    rotationId: r.rotation_id,
    rotationName: r.rotation_name,
    rubricId: r.rubric_id,
    stationNumber: r.station_number,
    stationName: r.station_name,
    clinicalDomain: r.clinical_domain,
    passingScore: r.passing_score,
    studentId: r.student_id,
    studentName: r.student_name,
    studentIdentifier: r.student_identifier,
    studentCohort: r.student_cohort,
    examinerId: r.examiner_id,
    examinerName: r.examiner_name,
    examinerIdentifier: r.examiner_identifier,
    itemScores: JSON.parse(r.item_scores_json) as Record<string, AssessmentItemScore>,
    rawScore: r.raw_score,
    maxRawScore: r.max_raw_score,
    finalScore: r.final_score,
    globalRating: r.global_rating,
    passStatus: r.pass_status,
    feedback: r.feedback,
    durationUsedSeconds: r.duration_used_seconds,
    assessedAt: r.assessed_at,
  }));
}
