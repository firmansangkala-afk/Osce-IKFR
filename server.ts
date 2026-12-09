import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  computeLiveRemainingSeconds,
  countAdmins,
  db,
  getExamTimerState,
  getSettings,
  listAssessments,
  listEnrollments,
  listExams,
  listRotations,
  listRubrics,
  listSemesters,
  mapUserRow,
  updateSettings,
  type DbUserRow,
} from './server/db.ts';
import {
  generateQrToken,
  hashPassword,
  signSessionToken,
  verifyAdminEnvPasscode,
  verifyPassword,
  verifySessionToken,
} from './server/auth.ts';
import { seedSampleOsceData, upgradeLegacyCardioSeedIfNeeded } from './server/seed.ts';
import type {
  ExamStatus,
  GlobalRating,
  PassStatus,
  StudentRecap,
  StudentRecapStationScore,
  TimerStatus,
  UserRole,
} from './src/types/osce.ts';

dotenv.config();
upgradeLegacyCardioSeedIfNeeded();

interface AuthedRequest extends Request {
  authUser?: DbUserRow;
}

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesi login diperlukan.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi login tidak valid atau telah kedaluwarsa.' });
    return;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.uid) as unknown as
    | DbUserRow
    | undefined;
  if (!user || user.is_active !== 1 || user.role === 'mahasiswa') {
    res.status(401).json({ error: 'Akun tidak memiliki akses masuk ke sistem.' });
    return;
  }
  req.authUser = user;
  next();
}

function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser || !roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin untuk aksi ini.' });
      return;
    }
    next();
  };
}

function normalizeText(val: unknown, maxLen = 300): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

const app = express();
app.use(express.json({ limit: '6mb' }));

// --- AUTH & SETUP ROUTES ---

app.get('/api/auth/status', (_req: Request, res: Response) => {
  const adminCount = countAdmins();
  const hasEnvAdminPass = Boolean(
    process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0
  );
  const fullSettings = getSettings();
  res.json({
    needsAdminSetup: adminCount === 0 && !hasEnvAdminPass,
    settings: {
      institutionName: fullSettings.institutionName,
      facultyName: fullSettings.facultyName,
      allowQrLogin: fullSettings.allowQrLogin,
      allowManualLogin: fullSettings.allowManualLogin,
      defaultPassingScore: fullSettings.defaultPassingScore,
      bellVolumePercent: fullSettings.bellVolumePercent ?? 135,
    },
  });
});

app.post('/api/auth/bootstrap-admin', (req: Request, res: Response) => {
  const adminCount = countAdmins();
  const hasEnvAdminPass = Boolean(
    process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0
  );
  if (adminCount > 0 || hasEnvAdminPass) {
    res.status(403).json({ error: 'Administrator sistem sudah dikonfigurasi.' });
    return;
  }

  const username = normalizeText(req.body?.username, 64).toLowerCase() || 'admin';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const fullName = normalizeText(req.body?.fullName, 120) || 'Administrator IKFR-UH';
  const identifier = normalizeText(req.body?.identifier, 64) || 'ADM-001';
  const includeSampleData = Boolean(req.body?.includeSampleData);

  if (password.length < 6) {
    res.status(400).json({ error: 'Kata sandi administrator minimal 6 karakter.' });
    return;
  }

  const id = uid('adm');
  const now = new Date().toISOString();
  const qrToken = generateQrToken();
  const passwordHash = hashPassword(password);

  db.prepare(`
    INSERT INTO users (
      id, role, username, password_hash, qr_token, qr_enabled, manual_enabled,
      full_name, identifier, department_or_cohort, email, is_active, created_at
    ) VALUES (?, 'admin', ?, ?, ?, 1, 1, ?, ?, 'Koordinator OSCE IKFR-UH', '', 1, ?)
  `).run(id, username, passwordHash, qrToken, fullName, identifier, now);

  if (includeSampleData) {
    seedSampleOsceData(id);
  }

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow;
  const token = signSessionToken(created.id, created.role);
  res.json({
    token,
    user: mapUserRow(created, true),
    settings: getSettings(),
  });
});

app.post('/api/auth/login-manual', (req: Request, res: Response) => {
  const username = normalizeText(req.body?.username, 80).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!username || !password) {
    res.status(400).json({ error: 'Username/NIDN dan kata sandi wajib diisi.' });
    return;
  }

  const settings = getSettings();
  let user = db
    .prepare('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(identifier) = ?')
    .get(username, username) as unknown as DbUserRow | undefined;

  if (verifyAdminEnvPasscode(password)) {
    if (!user && (username === 'admin' || countAdmins() === 0)) {
      const id = uid('adm');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO users (
          id, role, username, password_hash, qr_token, qr_enabled, manual_enabled,
          full_name, identifier, department_or_cohort, email, is_active, created_at
        ) VALUES (?, 'admin', 'admin', NULL, ?, 1, 1, 'Administrator OSCE', 'ADM-001', 'Koordinator OSCE', '', 1, ?)
      `).run(id, generateQrToken(), now);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow;
    }
    if (user && user.role === 'admin' && user.is_active === 1) {
      const token = signSessionToken(user.id, user.role);
      res.json({ token, user: mapUserRow(user, true), settings });
      return;
    }
  }

  if (!user) {
    res.status(401).json({ error: 'Kredensial login tidak ditemukan.' });
    return;
  }
  if (user.role === 'mahasiswa') {
    res.status(403).json({
      error: 'Akses masuk aplikasi hanya diperuntukkan bagi Administrator dan Dosen Penguji.',
    });
    return;
  }
  if (user.is_active !== 1) {
    res.status(403).json({ error: 'Akun Anda berstatus non-aktif. Hubungi Administrator.' });
    return;
  }
  if (user.role !== 'admin' && (!settings.allowManualLogin || user.manual_enabled !== 1)) {
    res.status(403).json({ error: 'Login manual untuk akun ini sedang dinonaktifkan oleh Admin.' });
    return;
  }
  if (!verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Kata sandi salah atau belum diatur oleh Administrator.' });
    return;
  }

  const token = signSessionToken(user.id, user.role);
  res.json({ token, user: mapUserRow(user, user.role === 'admin'), settings });
});

app.post('/api/auth/login-qr', (req: Request, res: Response) => {
  const rawToken = normalizeText(req.body?.qrToken, 160);
  if (!rawToken) {
    res.status(400).json({ error: 'Kode QR tidak terbaca atau kosong.' });
    return;
  }

  let candidateToken = rawToken;
  if (rawToken.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawToken) as { qrToken?: string; token?: string };
      candidateToken = parsed.qrToken || parsed.token || rawToken;
    } catch {
      candidateToken = rawToken;
    }
  }

  const settings = getSettings();
  const user = db
    .prepare('SELECT * FROM users WHERE qr_token = ?')
    .get(candidateToken) as unknown as DbUserRow | undefined;

  if (!user) {
    res.status(401).json({ error: 'QR Code akses tidak valid atau sudah dicabut.' });
    return;
  }
  if (user.role === 'mahasiswa') {
    res.status(403).json({
      error: 'Login QR Code hanya tersedia untuk Administrator dan Dosen Penguji.',
    });
    return;
  }
  if (user.is_active !== 1) {
    res.status(403).json({ error: 'Akun pengguna berstatus non-aktif.' });
    return;
  }
  if (user.role !== 'admin' && (!settings.allowQrLogin || user.qr_enabled !== 1)) {
    res.status(403).json({ error: 'Akses login via QR Code dinonaktifkan untuk akun ini.' });
    return;
  }

  const token = signSessionToken(user.id, user.role);
  res.json({ token, user: mapUserRow(user, user.role === 'admin'), settings });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.authUser!;
  res.json({
    user: mapUserRow(user, user.role === 'admin'),
    settings: getSettings(),
  });
});

// Self-service password change & profile update for registered Admin (and Dosen)
app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.authUser!;
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

  if (newPassword.length < 6) {
    res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
    return;
  }

  if (user.password_hash) {
    const validOld =
      verifyPassword(currentPassword, user.password_hash) ||
      (user.role === 'admin' && verifyAdminEnvPasscode(currentPassword));
    if (!validOld) {
      res.status(401).json({ error: 'Kata sandi lama tidak sesuai.' });
      return;
    }
  }

  const nextHash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ?, manual_enabled = 1 WHERE id = ?').run(
    nextHash,
    user.id
  );
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as DbUserRow;
  res.json({ user: mapUserRow(updated, updated.role === 'admin') });
});

app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.authUser!;
  const fullName = normalizeText(req.body?.fullName, 140) || user.full_name;
  const identifier = normalizeText(req.body?.identifier, 64) || user.identifier;
  const departmentOrCohort =
    req.body?.departmentOrCohort !== undefined
      ? normalizeText(req.body.departmentOrCohort, 140)
      : user.department_or_cohort;
  const email = req.body?.email !== undefined ? normalizeText(req.body.email, 120) : user.email;
  const username =
    (normalizeText(req.body?.username, 80) || user.username).toLowerCase();

  const dup = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?')
    .get(username, user.id);
  if (dup) {
    res.status(409).json({ error: 'Username sudah dipakai oleh akun lain.' });
    return;
  }

  db.prepare(
    'UPDATE users SET full_name = ?, identifier = ?, department_or_cohort = ?, email = ?, username = ? WHERE id = ?'
  ).run(fullName, identifier, departmentOrCohort, email, username, user.id);

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as DbUserRow;
  res.json({ user: mapUserRow(updated, updated.role === 'admin') });
});

// --- SETTINGS & SEED ROUTES ---

app.get('/api/settings', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ settings: getSettings() });
});

app.put('/api/settings', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  try {
    const updated = updateSettings(req.body || {});
    res.json({ settings: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Gagal menyimpan pengaturan sistem.' });
  }
});

app.post('/api/admin/seed-sample', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const forceReplaceDemo = Boolean(req.body?.forceReplaceDemo);
  const result = seedSampleOsceData(req.authUser!.id, { forceReplaceDemo });
  res.json(result);
});

// --- SEMESTERS & ROTATIONS ---

app.get('/api/semesters', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ semesters: listSemesters() });
});

app.post('/api/semesters', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const code = normalizeText(req.body?.code, 32);
  const name = normalizeText(req.body?.name, 120);
  const isActive = req.body?.isActive !== false ? 1 : 0;
  if (!code || !name) {
    res.status(400).json({ error: 'Kode dan nama semester wajib diisi.' });
    return;
  }
  const existing = db.prepare('SELECT id FROM semesters WHERE code = ?').get(code);
  if (existing) {
    res.status(409).json({ error: 'Kode semester sudah terdaftar.' });
    return;
  }
  const id = uid('sem');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO semesters (id, code, name, is_active, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    code,
    name,
    isActive,
    now
  );
  res.status(201).json({ semester: { id, code, name, isActive: Boolean(isActive), createdAt: now } });
});

app.patch('/api/semesters/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM semesters WHERE id = ?').get(id) as
    | { id: string; code: string; name: string; is_active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Semester tidak ditemukan.' });
    return;
  }
  const name = normalizeText(req.body?.name, 120) || existing.name;
  const code = normalizeText(req.body?.code, 32) || existing.code;
  const isActive =
    typeof req.body?.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.is_active;
  db.prepare('UPDATE semesters SET code = ?, name = ?, is_active = ? WHERE id = ?').run(
    code,
    name,
    isActive,
    id
  );
  res.json({ semesters: listSemesters() });
});

app.delete('/api/semesters/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  db.prepare('DELETE FROM semesters WHERE id = ?').run(req.params.id);
  res.json({ semesters: listSemesters() });
});

app.get('/api/rotations', requireAuth, (req: AuthedRequest, res: Response) => {
  const semesterId = typeof req.query.semesterId === 'string' ? req.query.semesterId : undefined;
  res.json({ rotations: listRotations(semesterId) });
});

app.post('/api/rotations', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const semesterId = normalizeText(req.body?.semesterId, 64);
  const code = normalizeText(req.body?.code, 32);
  const name = normalizeText(req.body?.name, 160);
  const startDate = normalizeText(req.body?.startDate, 20) || new Date().toISOString().slice(0, 10);
  const endDate = normalizeText(req.body?.endDate, 20) || startDate;
  const isActive = req.body?.isActive !== false ? 1 : 0;

  if (!semesterId || !code || !name) {
    res.status(400).json({ error: 'Semester, kode rotasi, dan nama rotasi wajib diisi.' });
    return;
  }
  const sem = db.prepare('SELECT id FROM semesters WHERE id = ?').get(semesterId);
  if (!sem) {
    res.status(404).json({ error: 'Semester tidak ditemukan.' });
    return;
  }

  const id = uid('rot');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO rotations (id, semester_id, code, name, start_date, end_date, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, semesterId, code, name, startDate, endDate, isActive, now);

  res.status(201).json({ rotations: listRotations() });
});

app.patch('/api/rotations/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM rotations WHERE id = ?').get(id) as
    | {
        id: string;
        semester_id: string;
        code: string;
        name: string;
        start_date: string;
        end_date: string;
        is_active: number;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Rotasi akademik tidak ditemukan.' });
    return;
  }
  const code = normalizeText(req.body?.code, 32) || existing.code;
  const name = normalizeText(req.body?.name, 160) || existing.name;
  const startDate = normalizeText(req.body?.startDate, 20) || existing.start_date;
  const endDate = normalizeText(req.body?.endDate, 20) || existing.end_date;
  const isActive =
    typeof req.body?.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.is_active;
  db.prepare(
    'UPDATE rotations SET code = ?, name = ?, start_date = ?, end_date = ?, is_active = ? WHERE id = ?'
  ).run(code, name, startDate, endDate, isActive, id);
  res.json({ rotations: listRotations() });
});

app.delete('/api/rotations/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  db.prepare('DELETE FROM rotations WHERE id = ?').run(req.params.id);
  res.json({ rotations: listRotations() });
});

// --- OSCE EXAMS (NAMA UJIAN, JUMLAH STATION, KONTROL MULAI UJIAN, PENGUJI & ANTREAN MAHASISWA) ---

function scaffoldStationsForExam(
  examId: string,
  rotationId: string,
  stationCount: number,
  createdBy: string,
  durationMinutes = 10
) {
  const now = new Date().toISOString();
  const existingNums = new Set(
    (
      db.prepare('SELECT station_number FROM rubrics WHERE exam_id = ?').all(examId) as Array<{
        station_number: number;
      }>
    ).map((r) => r.station_number)
  );

  const insertRubric = db.prepare(`
    INSERT INTO rubrics (
      id, exam_id, rotation_id, station_number, station_name, clinical_domain,
      scenario, examiner_instructions, sp_instructions, equipment_list,
      duration_minutes, passing_score, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'Keterampilan Klinik IKFR', '', '', '', '', ?, ?, ?, ?, ?)
  `);
  const insertItem = db.prepare(`
    INSERT INTO rubric_items (
      id, rubric_id, order_index, category, title, description, max_score, weight, is_critical, scale_labels_json
    ) VALUES (?, ?, 1, 'Komunikasi & Profesionalisme', 'Salam, perkenalan diri, dan informed consent', '', 2, 1, 0, ?)
  `);
  const defaultLabels = JSON.stringify([
    'Tidak dilakukan',
    'Dilakukan kurang lengkap',
    'Dilakukan lengkap & tepat',
  ]);
  const defaultPass = getSettings().defaultPassingScore;

  for (let num = 1; num <= stationCount; num++) {
    if (!existingNums.has(num)) {
      const rubId = uid('rub');
      insertRubric.run(
        rubId,
        examId,
        rotationId,
        num,
        `Station ${num} — Kompetensi IKFR-UH`,
        durationMinutes,
        defaultPass,
        createdBy,
        now,
        now
      );
      insertItem.run(uid('itm'), rubId, defaultLabels);
    }
  }
}

app.get('/api/exams', requireAuth, (req: AuthedRequest, res: Response) => {
  const rotationId = typeof req.query.rotationId === 'string' ? req.query.rotationId : undefined;
  res.json({ exams: listExams(rotationId) });
});

app.get('/api/exams/:id/timer', requireAuth, (req: AuthedRequest, res: Response) => {
  const timer = getExamTimerState(req.params.id);
  if (!timer) {
    res.status(404).json({ error: 'Ujian OSCE tidak ditemukan.' });
    return;
  }
  const examRow = db
    .prepare('SELECT status FROM osce_exams WHERE id = ?')
    .get(req.params.id) as { status: ExamStatus } | undefined;
  res.json({ timer, examStatus: examRow?.status || 'draft' });
});

app.post('/api/exams/:id/timer', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const row = db
    .prepare(
      'SELECT id, rotation_id, station_count, timer_duration_minutes, timer_status, timer_started_at, timer_remaining_seconds, timer_warning_seconds FROM osce_exams WHERE id = ?'
    )
    .get(id) as
    | {
        id: string;
        rotation_id: string;
        station_count: number;
        timer_duration_minutes: number;
        timer_status: TimerStatus;
        timer_started_at: string | null;
        timer_remaining_seconds: number;
        timer_warning_seconds: number;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Ujian OSCE tidak ditemukan.' });
    return;
  }

  const action = String(req.body?.action || '').trim();
  const nowIso = new Date().toISOString();

  let nextStationCount = Math.max(1, Math.min(30, row.station_count || 4));
  const stationCountProvided = req.body?.stationCount !== undefined && req.body?.stationCount !== null;
  if (stationCountProvided) {
    nextStationCount = Math.max(1, Math.min(30, Math.round(Number(req.body.stationCount) || nextStationCount)));
  }

  let nextDurationMin = row.timer_duration_minutes || 10;
  if (req.body?.durationMinutes !== undefined) {
    nextDurationMin = Math.max(1, Math.min(120, Math.round(Number(req.body.durationMinutes) || 10)));
  }

  let nextWarningSec = row.timer_warning_seconds ?? 60;
  if (req.body?.warningSeconds !== undefined) {
    nextWarningSec = Math.max(0, Math.min(600, Math.round(Number(req.body.warningSeconds) || 0)));
  }

  let nextStatus: TimerStatus = (row.timer_status || 'idle') as TimerStatus;
  let nextStartedAt: string | null = row.timer_started_at || null;
  let nextRemainingSec = computeLiveRemainingSeconds(row);

  if (action === 'configure') {
    nextStatus = 'idle';
    nextStartedAt = null;
    nextRemainingSec = nextDurationMin * 60;
  } else if (action === 'start') {
    if (nextRemainingSec <= 0) {
      nextRemainingSec = nextDurationMin * 60;
    }
    nextStatus = 'running';
    nextStartedAt = nowIso;
  } else if (action === 'pause') {
    nextRemainingSec = computeLiveRemainingSeconds(row);
    nextStatus = 'paused';
    nextStartedAt = null;
  } else if (action === 'reset') {
    nextStatus = 'idle';
    nextStartedAt = null;
    nextRemainingSec = nextDurationMin * 60;
  } else {
    res.status(400).json({ error: 'Aksi timer tidak dikenali.' });
    return;
  }

  db.prepare(`
    UPDATE osce_exams
    SET station_count = ?,
        timer_duration_minutes = ?,
        timer_status = ?,
        timer_started_at = ?,
        timer_remaining_seconds = ?,
        timer_warning_seconds = ?,
        timer_updated_at = ?
    WHERE id = ?
  `).run(
    nextStationCount,
    nextDurationMin,
    nextStatus,
    nextStartedAt,
    nextRemainingSec,
    nextWarningSec,
    nowIso,
    id
  );

  // Sync rubric station display duration & ensure active stations exist if admin configures them
  if (action === 'configure') {
    db.prepare('UPDATE rubrics SET duration_minutes = ? WHERE exam_id = ?').run(nextDurationMin, id);
    if (stationCountProvided) {
      scaffoldStationsForExam(id, row.rotation_id, nextStationCount, req.authUser!.id, nextDurationMin);
    }
  }

  res.json({ timer: getExamTimerState(id), exams: listExams(), rubrics: listRubrics() });
});

app.post('/api/exams', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const rotationId = normalizeText(req.body?.rotationId, 64);
  const examName = normalizeText(req.body?.examName, 180);
  const examDate = normalizeText(req.body?.examDate, 20) || new Date().toISOString().slice(0, 10);
  const stationCount = Math.max(1, Math.min(30, Math.round(Number(req.body?.stationCount) || 4)));
  const timerDurationMinutes = Math.max(
    1,
    Math.min(120, Math.round(Number(req.body?.timerDurationMinutes) || 10))
  );
  const timerWarningSeconds = Math.max(
    0,
    Math.min(600, Math.round(Number(req.body?.timerWarningSeconds ?? 60)))
  );
  const notes = normalizeText(req.body?.notes, 500);
  const autoCreateStations = req.body?.autoCreateStations !== false;
  const status: ExamStatus = ['draft', 'berlangsung', 'selesai'].includes(req.body?.status)
    ? req.body.status
    : 'draft';

  if (!rotationId || !examName) {
    res.status(400).json({ error: 'Rotasi akademik dan nama ujian wajib diisi.' });
    return;
  }

  const rot = db.prepare('SELECT semester_id FROM rotations WHERE id = ?').get(rotationId) as
    | { semester_id: string }
    | undefined;
  if (!rot) {
    res.status(404).json({ error: 'Rotasi akademik tidak ditemukan.' });
    return;
  }

  const examId = uid('exm');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO osce_exams (
      id, semester_id, rotation_id, exam_name, exam_date, station_count, status, notes,
      timer_duration_minutes, timer_status, timer_started_at, timer_remaining_seconds, timer_warning_seconds, timer_updated_at,
      created_by, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', NULL, ?, ?, ?, ?, ?)
  `).run(
    examId,
    rot.semester_id,
    rotationId,
    examName,
    examDate,
    stationCount,
    status,
    notes,
    timerDurationMinutes,
    timerDurationMinutes * 60,
    timerWarningSeconds,
    now,
    req.authUser!.id,
    now
  );

  if (autoCreateStations) {
    scaffoldStationsForExam(
      examId,
      rotationId,
      stationCount,
      req.authUser!.id,
      timerDurationMinutes
    );
  }

  res.status(201).json({ exams: listExams(), createdExamId: examId });
});

app.patch('/api/exams/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM osce_exams WHERE id = ?').get(id) as
    | {
        id: string;
        semester_id: string;
        rotation_id: string;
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
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Data ujian OSCE tidak ditemukan.' });
    return;
  }

  const examName = normalizeText(req.body?.examName, 180) || existing.exam_name;
  const examDate = normalizeText(req.body?.examDate, 20) || existing.exam_date;
  const stationCount =
    req.body?.stationCount !== undefined
      ? Math.max(1, Math.min(30, Math.round(Number(req.body.stationCount) || existing.station_count)))
      : existing.station_count;
  const status: ExamStatus = ['draft', 'berlangsung', 'selesai'].includes(req.body?.status)
    ? req.body.status
    : existing.status;
  const notes = req.body?.notes !== undefined ? normalizeText(req.body.notes, 500) : existing.notes;
  const timerDurationMinutes =
    req.body?.timerDurationMinutes !== undefined
      ? Math.max(1, Math.min(120, Math.round(Number(req.body.timerDurationMinutes) || 10)))
      : existing.timer_duration_minutes || 10;

  let nextTimerStatus = existing.timer_status || 'idle';
  let nextTimerStartedAt = existing.timer_started_at || null;
  let nextTimerRemaining = existing.timer_remaining_seconds ?? timerDurationMinutes * 60;

  // Pause timer automatically when locking/ending exam
  if ((status === 'draft' || status === 'selesai') && nextTimerStatus === 'running') {
    nextTimerRemaining = computeLiveRemainingSeconds(existing);
    nextTimerStatus = 'paused';
    nextTimerStartedAt = null;
  }

  db.prepare(`
    UPDATE osce_exams
    SET exam_name = ?, exam_date = ?, station_count = ?, status = ?, notes = ?,
        timer_duration_minutes = ?, timer_status = ?, timer_started_at = ?, timer_remaining_seconds = ?
    WHERE id = ?
  `).run(
    examName,
    examDate,
    stationCount,
    status,
    notes,
    timerDurationMinutes,
    nextTimerStatus,
    nextTimerStartedAt,
    nextTimerRemaining,
    id
  );

  if (req.body?.autoCreateStations) {
    scaffoldStationsForExam(
      id,
      existing.rotation_id,
      stationCount,
      req.authUser!.id,
      timerDurationMinutes
    );
  }

  res.json({ exams: listExams() });
});

app.post('/api/exams/:id/scaffold-stations', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const exam = db.prepare('SELECT id, rotation_id, station_count FROM osce_exams WHERE id = ?').get(id) as
    | { id: string; rotation_id: string; station_count: number }
    | undefined;
  if (!exam) {
    res.status(404).json({ error: 'Ujian OSCE tidak ditemukan.' });
    return;
  }
  const count = Math.max(
    1,
    Math.min(30, Math.round(Number(req.body?.stationCount) || exam.station_count))
  );
  if (count !== exam.station_count) {
    db.prepare('UPDATE osce_exams SET station_count = ? WHERE id = ?').run(count, id);
  }
  scaffoldStationsForExam(exam.id, exam.rotation_id, count, req.authUser!.id);
  res.json({ exams: listExams(), rubrics: listRubrics() });
});

app.put('/api/exams/:id/examiners', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const exam = db.prepare('SELECT id FROM osce_exams WHERE id = ?').get(id);
  if (!exam) {
    res.status(404).json({ error: 'Ujian OSCE tidak ditemukan.' });
    return;
  }
  const assignments = Array.isArray(req.body?.examiners)
    ? (req.body.examiners as Array<{ examinerId: string; stationNumbers?: number[] }>)
    : [];

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM exam_examiners WHERE exam_id = ?').run(id);
    const stmt = db.prepare(
      'INSERT INTO exam_examiners (id, exam_id, examiner_id, station_numbers_json) VALUES (?, ?, ?, ?)'
    );
    for (const item of assignments) {
      const u = db
        .prepare("SELECT id FROM users WHERE id = ? AND role IN ('dosen', 'admin') AND is_active = 1")
        .get(item.examinerId);
      if (!u) continue;
      const stations = Array.isArray(item.stationNumbers)
        ? item.stationNumbers.filter((n) => Number.isInteger(n) && n >= 1 && n <= 30)
        : [];
      stmt.run(uid('exx'), id, item.examinerId, JSON.stringify(stations));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  res.json({ exams: listExams() });
});

app.put('/api/exams/:id/students', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const exam = db.prepare('SELECT id FROM osce_exams WHERE id = ?').get(id);
  if (!exam) {
    res.status(404).json({ error: 'Ujian OSCE tidak ditemukan.' });
    return;
  }
  const queue = Array.isArray(req.body?.students)
    ? (req.body.students as Array<{ studentId: string; queueOrder?: number; sessionGroup?: string }>)
    : [];

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM exam_students WHERE exam_id = ?').run(id);
    const stmt = db.prepare(
      'INSERT INTO exam_students (id, exam_id, student_id, queue_order, session_group) VALUES (?, ?, ?, ?, ?)'
    );
    queue.forEach((item, idx) => {
      const st = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'mahasiswa'").get(item.studentId);
      if (!st) return;
      const order = Number(item.queueOrder) > 0 ? Math.round(Number(item.queueOrder)) : idx + 1;
      const grp = normalizeText(item.sessionGroup, 60);
      stmt.run(uid('exs'), id, item.studentId, order, grp);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  res.json({ exams: listExams() });
});

app.delete('/api/exams/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  db.prepare('DELETE FROM osce_exams WHERE id = ?').run(req.params.id);
  res.json({ exams: listExams() });
});

// --- ENROLLMENTS ---

app.get('/api/enrollments', requireAuth, (req: AuthedRequest, res: Response) => {
  const rotationId = typeof req.query.rotationId === 'string' ? req.query.rotationId : undefined;
  res.json({ enrollments: listEnrollments(rotationId) });
});

app.post('/api/enrollments', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const rotationId = normalizeText(req.body?.rotationId, 64);
  const userId = normalizeText(req.body?.userId, 64);
  const groupLabel = normalizeText(req.body?.groupLabel, 80);

  const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId) as
    | { id: string; role: UserRole }
    | undefined;
  if (!user || (user.role !== 'mahasiswa' && user.role !== 'dosen')) {
    res.status(400).json({ error: 'Hanya Mahasiswa atau Dosen yang dapat didaftarkan pada rotasi.' });
    return;
  }
  const rot = db.prepare('SELECT id FROM rotations WHERE id = ?').get(rotationId);
  if (!rot) {
    res.status(404).json({ error: 'Rotasi akademik tidak ditemukan.' });
    return;
  }

  db.prepare(`
    INSERT INTO rotation_enrollments (id, rotation_id, user_id, role, group_label, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(rotation_id, user_id) DO UPDATE SET group_label = excluded.group_label
  `).run(uid('enr'), rotationId, userId, user.role, groupLabel, new Date().toISOString());

  res.status(201).json({ enrollments: listEnrollments(rotationId) });
});

app.post('/api/enrollments/bulk', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const rotationId = normalizeText(req.body?.rotationId, 64);
  const userIds = Array.isArray(req.body?.userIds) ? (req.body.userIds as string[]) : [];
  const groupLabel = normalizeText(req.body?.groupLabel, 80);

  const rot = db.prepare('SELECT id FROM rotations WHERE id = ?').get(rotationId);
  if (!rot) {
    res.status(404).json({ error: 'Rotasi akademik tidak ditemukan.' });
    return;
  }

  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO rotation_enrollments (id, rotation_id, user_id, role, group_label, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(rotation_id, user_id) DO UPDATE SET group_label = excluded.group_label
  `);

  for (const userId of userIds) {
    const u = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId) as
      | { id: string; role: UserRole }
      | undefined;
    if (u && (u.role === 'mahasiswa' || u.role === 'dosen')) {
      stmt.run(uid('enr'), rotationId, u.id, u.role, groupLabel, now);
    }
  }

  res.json({ enrollments: listEnrollments(rotationId) });
});

app.delete('/api/enrollments/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  db.prepare('DELETE FROM rotation_enrollments WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// --- USERS, CREDENTIALS & QR CODE MANAGEMENT ---

app.get('/api/users', requireAuth, (req: AuthedRequest, res: Response) => {
  const current = req.authUser!;
  if (current.role === 'admin') {
    const rows = db
      .prepare('SELECT * FROM users ORDER BY role ASC, full_name ASC')
      .all() as unknown as DbUserRow[];
    res.json({ users: rows.map((r) => mapUserRow(r, true)) });
    return;
  }
  const rows = db
    .prepare(
      "SELECT * FROM users WHERE role IN ('mahasiswa', 'dosen') AND is_active = 1 ORDER BY role ASC, full_name ASC"
    )
    .all() as unknown as DbUserRow[];
  res.json({ users: rows.map((r) => mapUserRow(r, false)) });
});

app.post('/api/users', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const role = req.body?.role as UserRole;
  if (!['admin', 'dosen', 'mahasiswa'].includes(role)) {
    res.status(400).json({ error: 'Peran pengguna tidak valid.' });
    return;
  }
  const fullName = normalizeText(req.body?.fullName, 140);
  const identifier = normalizeText(req.body?.identifier, 64);
  const username = (normalizeText(req.body?.username, 80) || identifier).toLowerCase();
  const departmentOrCohort = normalizeText(req.body?.departmentOrCohort, 140);
  const email = normalizeText(req.body?.email, 120);
  const manualPassword = typeof req.body?.password === 'string' ? req.body.password : '';
  const isStaff = role === 'admin' || role === 'dosen';
  const qrEnabled = isStaff && req.body?.qrEnabled !== false ? 1 : 0;
  const manualEnabled = isStaff && req.body?.manualEnabled !== false ? 1 : 0;
  const rotationId = normalizeText(req.body?.rotationId, 64);
  const groupLabel = normalizeText(req.body?.groupLabel, 80);

  if (!fullName || !identifier || !username) {
    res.status(400).json({ error: 'Nama lengkap, NIM/NIDN, dan username wajib diisi.' });
    return;
  }
  if (isStaff && manualPassword && manualPassword.length < 4) {
    res.status(400).json({ error: 'Kata sandi/PIN manual minimal 4 karakter.' });
    return;
  }

  const dup = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(username);
  if (dup) {
    res.status(409).json({ error: `Username "${username}" sudah digunakan.` });
    return;
  }

  const id = uid('usr');
  const now = new Date().toISOString();
  const passwordHash = isStaff && manualPassword ? hashPassword(manualPassword) : null;
  const qrToken = isStaff && qrEnabled ? generateQrToken() : null;

  db.prepare(`
    INSERT INTO users (
      id, role, username, password_hash, qr_token, qr_enabled, manual_enabled,
      full_name, identifier, department_or_cohort, email, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    role,
    username,
    passwordHash,
    qrToken,
    qrEnabled,
    manualEnabled,
    fullName,
    identifier,
    departmentOrCohort,
    email,
    now
  );

  if (rotationId && (role === 'mahasiswa' || role === 'dosen')) {
    const rot = db.prepare('SELECT id FROM rotations WHERE id = ?').get(rotationId);
    if (rot) {
      db.prepare(`
        INSERT OR IGNORE INTO rotation_enrollments (id, rotation_id, user_id, role, group_label, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(uid('enr'), rotationId, id, role, groupLabel, now);
    }
  }

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow;
  res.status(201).json({ user: mapUserRow(created, true) });
});

app.post('/api/users/import', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const role = req.body?.role as 'mahasiswa' | 'dosen';
  if (role !== 'mahasiswa' && role !== 'dosen') {
    res.status(400).json({ error: 'Role import harus mahasiswa atau dosen.' });
    return;
  }
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const rotationId = normalizeText(req.body?.rotationId, 64);
  const now = new Date().toISOString();
  const isStaff = role === 'dosen';

  let createdCount = 0;
  let skippedCount = 0;

  const insertStmt = db.prepare(`
    INSERT INTO users (
      id, role, username, password_hash, qr_token, qr_enabled, manual_enabled,
      full_name, identifier, department_or_cohort, email, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  const enrollStmt = db.prepare(`
    INSERT OR IGNORE INTO rotation_enrollments (id, rotation_id, user_id, role, group_label, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  for (const row of rows) {
    const fullName = normalizeText(row?.fullName, 140);
    const identifier = normalizeText(row?.identifier, 64);
    const username = (normalizeText(row?.username, 80) || identifier).toLowerCase();
    const departmentOrCohort = normalizeText(row?.departmentOrCohort, 140);
    const email = normalizeText(row?.email, 120);
    const password =
      isStaff && typeof row?.password === 'string' && row.password.length >= 4 ? row.password : '';
    const groupLabel = normalizeText(row?.groupLabel, 80);

    if (!fullName || !identifier || !username) {
      skippedCount++;
      continue;
    }
    const existing = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(username) as
      | { id: string }
      | undefined;
    if (existing) {
      if (rotationId) {
        enrollStmt.run(uid('enr'), rotationId, existing.id, role, groupLabel, now);
      }
      skippedCount++;
      continue;
    }

    const id = uid('usr');
    insertStmt.run(
      id,
      role,
      username,
      password ? hashPassword(password) : null,
      isStaff ? generateQrToken() : null,
      isStaff ? 1 : 0,
      isStaff ? 1 : 0,
      fullName,
      identifier,
      departmentOrCohort,
      email,
      now
    );
    if (rotationId) {
      enrollStmt.run(uid('enr'), rotationId, id, role, groupLabel, now);
    }
    createdCount++;
  }

  res.json({ createdCount, skippedCount });
});

app.patch('/api/users/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }

  const isStaff = existing.role === 'admin' || existing.role === 'dosen';
  const fullName = normalizeText(req.body?.fullName, 140) || existing.full_name;
  const identifier = normalizeText(req.body?.identifier, 64) || existing.identifier;
  const username = (normalizeText(req.body?.username, 80) || existing.username).toLowerCase();
  const departmentOrCohort =
    req.body?.departmentOrCohort !== undefined
      ? normalizeText(req.body.departmentOrCohort, 140)
      : existing.department_or_cohort;
  const email = req.body?.email !== undefined ? normalizeText(req.body.email, 120) : existing.email;
  const qrEnabled =
    isStaff && typeof req.body?.qrEnabled === 'boolean'
      ? req.body.qrEnabled
        ? 1
        : 0
      : isStaff
      ? existing.qr_enabled
      : 0;
  const manualEnabled =
    isStaff && typeof req.body?.manualEnabled === 'boolean'
      ? req.body.manualEnabled
        ? 1
        : 0
      : isStaff
      ? existing.manual_enabled
      : 0;
  const isActive =
    typeof req.body?.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.is_active;

  let passwordHash = existing.password_hash;
  if (isStaff && typeof req.body?.password === 'string' && req.body.password.trim().length > 0) {
    if (req.body.password.trim().length < 4) {
      res.status(400).json({ error: 'Kata sandi/PIN minimal 4 karakter.' });
      return;
    }
    passwordHash = hashPassword(req.body.password.trim());
  }

  let qrToken = existing.qr_token;
  if (isStaff && qrEnabled === 1 && !qrToken) {
    qrToken = generateQrToken();
  }

  const dup = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?')
    .get(username, id);
  if (dup) {
    res.status(409).json({ error: 'Username sudah dipakai pengguna lain.' });
    return;
  }

  db.prepare(`
    UPDATE users
    SET username = ?, password_hash = ?, qr_token = ?, qr_enabled = ?, manual_enabled = ?,
        full_name = ?, identifier = ?, department_or_cohort = ?, email = ?, is_active = ?
    WHERE id = ?
  `).run(
    username,
    passwordHash,
    qrToken,
    qrEnabled,
    manualEnabled,
    fullName,
    identifier,
    departmentOrCohort,
    email,
    isActive,
    id
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow;
  res.json({ user: mapUserRow(updated, true) });
});

app.post('/api/users/:id/regenerate-qr', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }
  if (existing.role === 'mahasiswa') {
    res.status(400).json({ error: 'Mahasiswa tidak menggunakan QR Code login.' });
    return;
  }
  const revoke = Boolean(req.body?.revoke);
  const newQr = revoke ? null : generateQrToken();
  db.prepare('UPDATE users SET qr_token = ?, qr_enabled = ? WHERE id = ?').run(
    newQr,
    revoke ? 0 : 1,
    id
  );
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow;
  res.json({ user: mapUserRow(updated, true) });
});

app.delete('/api/users/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  if (req.params.id === req.authUser!.id) {
    res.status(400).json({ error: 'Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif.' });
    return;
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// --- RUBRICS (MANUAL RUBRIC BUILDER PER STATION & EXAM) ---

app.get('/api/rubrics', requireAuth, (req: AuthedRequest, res: Response) => {
  const rotationId = typeof req.query.rotationId === 'string' ? req.query.rotationId : undefined;
  const examId = typeof req.query.examId === 'string' ? req.query.examId : undefined;
  const allRubrics = listRubrics({ rotationId, examId });

  if (req.authUser!.role === 'admin') {
    res.json({ rubrics: allRubrics });
    return;
  }

  // Examiners ('dosen') only receive rubrics for stations within active station_count that they are assigned to
  const allExams = listExams();
  const examMap = new Map(allExams.map((ex) => [ex.id, ex]));
  const filtered = allRubrics.filter((rb) => {
    const exam = rb.examId ? examMap.get(rb.examId) : allExams.find((e) => e.rotationId === rb.rotationId);
    if (!exam) return true;
    if (rb.stationNumber > exam.stationCount) return false;
    if (exam.examiners.length === 0) return true;
    const assigned = exam.examiners.find((ex) => ex.examinerId === req.authUser!.id);
    if (!assigned) return false;
    if (assigned.stationNumbers.length > 0 && !assigned.stationNumbers.includes(rb.stationNumber)) {
      return false;
    }
    return true;
  });

  res.json({ rubrics: filtered });
});

app.post('/api/rubrics', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const examId = normalizeText(req.body?.examId, 64) || null;
  let rotationId = normalizeText(req.body?.rotationId, 64);

  if (examId) {
    const exam = db.prepare('SELECT rotation_id FROM osce_exams WHERE id = ?').get(examId) as
      | { rotation_id: string }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Ujian OSCE tidak ditemukan.' });
      return;
    }
    rotationId = exam.rotation_id;
  }

  const stationNumber = Number(req.body?.stationNumber) || 1;
  const stationName = normalizeText(req.body?.stationName, 160);
  const clinicalDomain = normalizeText(req.body?.clinicalDomain, 100) || 'Keterampilan Klinik';
  const scenario = normalizeText(req.body?.scenario, 3000);
  const examinerInstructions = normalizeText(req.body?.examinerInstructions, 2000);
  const spInstructions = normalizeText(req.body?.spInstructions, 2000);
  const equipmentList = normalizeText(req.body?.equipmentList, 1500);
  const durationMinutes = Math.max(3, Math.min(60, Number(req.body?.durationMinutes) || 15));
  const passingScore = Math.max(0, Math.min(100, Number(req.body?.passingScore) || 70));
  const items = Array.isArray(req.body?.items) ? req.body.items : [];

  if (!rotationId || !stationName || items.length === 0) {
    res.status(400).json({ error: 'Rotasi/Ujian, nama station, dan minimal 1 item rubrik wajib diisi.' });
    return;
  }

  const rubricId = uid('rub');
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO rubrics (
        id, exam_id, rotation_id, station_number, station_name, clinical_domain,
        scenario, examiner_instructions, sp_instructions, equipment_list,
        duration_minutes, passing_score, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      rubricId,
      examId,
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
      req.authUser!.id,
      now,
      now
    );

    const itemStmt = db.prepare(`
      INSERT INTO rubric_items (
        id, rubric_id, order_index, category, title, description, max_score, weight, is_critical, scale_labels_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    items.forEach((rawItem: Record<string, unknown>, idx: number) => {
      const title = normalizeText(rawItem?.title, 240);
      if (!title) return;
      const category = normalizeText(rawItem?.category, 80) || 'Kompetensi Klinik';
      const description = normalizeText(rawItem?.description, 1000);
      const maxScore = Math.max(1, Math.min(5, Math.round(Number(rawItem?.maxScore) || 2)));
      const weight = Math.max(0.5, Math.min(100, Number(rawItem?.weight) || 1));
      const isCritical = rawItem?.isCritical ? 1 : 0;
      const rawLabels = Array.isArray(rawItem?.scaleLabels) ? rawItem.scaleLabels : [];
      const scaleLabels: string[] = [];
      for (let s = 0; s <= maxScore; s++) {
        const lbl =
          typeof rawLabels[s] === 'string' && rawLabels[s].trim()
            ? rawLabels[s].trim()
            : `Skor ${s}`;
        scaleLabels.push(lbl.slice(0, 120));
      }
      itemStmt.run(
        uid('itm'),
        rubricId,
        idx + 1,
        category,
        title,
        description,
        maxScore,
        weight,
        isCritical,
        JSON.stringify(scaleLabels)
      );
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  res.status(201).json({ rubrics: listRubrics() });
});

app.put('/api/rubrics/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM rubrics WHERE id = ?').get(id) as
    | { id: string; exam_id: string | null; rotation_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Rubrik tidak ditemukan.' });
    return;
  }

  const examId =
    req.body?.examId !== undefined
      ? normalizeText(req.body.examId, 64) || null
      : existing.exam_id;
  let rotationId = normalizeText(req.body?.rotationId, 64) || existing.rotation_id;
  if (examId) {
    const ex = db.prepare('SELECT rotation_id FROM osce_exams WHERE id = ?').get(examId) as
      | { rotation_id: string }
      | undefined;
    if (ex) rotationId = ex.rotation_id;
  }

  const stationNumber = Number(req.body?.stationNumber) || 1;
  const stationName = normalizeText(req.body?.stationName, 160);
  const clinicalDomain = normalizeText(req.body?.clinicalDomain, 100) || 'Keterampilan Klinik';
  const scenario = normalizeText(req.body?.scenario, 3000);
  const examinerInstructions = normalizeText(req.body?.examinerInstructions, 2000);
  const spInstructions = normalizeText(req.body?.spInstructions, 2000);
  const equipmentList = normalizeText(req.body?.equipmentList, 1500);
  const durationMinutes = Math.max(3, Math.min(60, Number(req.body?.durationMinutes) || 15));
  const passingScore = Math.max(0, Math.min(100, Number(req.body?.passingScore) || 70));
  const items = Array.isArray(req.body?.items) ? req.body.items : [];

  if (!rotationId || !stationName || items.length === 0) {
    res.status(400).json({ error: 'Rotasi/Ujian, nama station, dan minimal 1 item rubrik wajib diisi.' });
    return;
  }

  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE rubrics
      SET exam_id = ?, rotation_id = ?, station_number = ?, station_name = ?, clinical_domain = ?,
          scenario = ?, examiner_instructions = ?, sp_instructions = ?, equipment_list = ?,
          duration_minutes = ?, passing_score = ?, updated_at = ?
      WHERE id = ?
    `).run(
      examId,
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
      now,
      id
    );

    db.prepare('DELETE FROM rubric_items WHERE rubric_id = ?').run(id);
    const itemStmt = db.prepare(`
      INSERT INTO rubric_items (
        id, rubric_id, order_index, category, title, description, max_score, weight, is_critical, scale_labels_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    items.forEach((rawItem: Record<string, unknown>, idx: number) => {
      const title = normalizeText(rawItem?.title, 240);
      if (!title) return;
      const category = normalizeText(rawItem?.category, 80) || 'Kompetensi Klinik';
      const description = normalizeText(rawItem?.description, 1000);
      const maxScore = Math.max(1, Math.min(5, Math.round(Number(rawItem?.maxScore) || 2)));
      const weight = Math.max(0.5, Math.min(100, Number(rawItem?.weight) || 1));
      const isCritical = rawItem?.isCritical ? 1 : 0;
      const rawLabels = Array.isArray(rawItem?.scaleLabels) ? rawItem.scaleLabels : [];
      const scaleLabels: string[] = [];
      for (let s = 0; s <= maxScore; s++) {
        const lbl =
          typeof rawLabels[s] === 'string' && rawLabels[s].trim()
            ? rawLabels[s].trim()
            : `Skor ${s}`;
        scaleLabels.push(lbl.slice(0, 120));
      }
      itemStmt.run(
        typeof rawItem?.id === 'string' && rawItem.id.startsWith('itm_') ? rawItem.id : uid('itm'),
        id,
        idx + 1,
        category,
        title,
        description,
        maxScore,
        weight,
        isCritical,
        JSON.stringify(scaleLabels)
      );
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  res.json({ rubrics: listRubrics() });
});

app.post('/api/rubrics/:id/clone', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const targetExamId = normalizeText(req.body?.targetExamId, 64) || null;
  let targetRotationId = normalizeText(req.body?.targetRotationId, 64);

  if (targetExamId) {
    const ex = db.prepare('SELECT rotation_id FROM osce_exams WHERE id = ?').get(targetExamId) as
      | { rotation_id: string }
      | undefined;
    if (ex) targetRotationId = ex.rotation_id;
  }

  const src = listRubrics().find((r) => r.id === req.params.id);
  if (!src) {
    res.status(404).json({ error: 'Rubrik sumber tidak ditemukan.' });
    return;
  }
  const rot = db.prepare('SELECT id FROM rotations WHERE id = ?').get(targetRotationId);
  if (!rot) {
    res.status(404).json({ error: 'Rotasi tujuan tidak ditemukan.' });
    return;
  }

  const newId = uid('rub');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO rubrics (
      id, exam_id, rotation_id, station_number, station_name, clinical_domain,
      scenario, examiner_instructions, sp_instructions, equipment_list,
      duration_minutes, passing_score, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId,
    targetExamId,
    targetRotationId,
    src.stationNumber,
    src.stationName,
    src.clinicalDomain,
    src.scenario,
    src.examinerInstructions,
    src.spInstructions,
    src.equipmentList,
    src.durationMinutes,
    src.passingScore,
    req.authUser!.id,
    now,
    now
  );

  const itemStmt = db.prepare(`
    INSERT INTO rubric_items (
      id, rubric_id, order_index, category, title, description, max_score, weight, is_critical, scale_labels_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const it of src.items) {
    itemStmt.run(
      uid('itm'),
      newId,
      it.orderIndex,
      it.category,
      it.title,
      it.description,
      it.maxScore,
      it.weight,
      it.isCritical ? 1 : 0,
      JSON.stringify(it.scaleLabels)
    );
  }

  res.status(201).json({ rubrics: listRubrics() });
});

app.delete('/api/rubrics/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  db.prepare('DELETE FROM rubrics WHERE id = ?').run(req.params.id);
  res.json({ rubrics: listRubrics() });
});

// --- ASSESSMENTS (WITH SERVER-ENFORCED EXAM GATE) & RECAPITULATION ---

app.get('/api/assessments', requireAuth, (req: AuthedRequest, res: Response) => {
  const isDosen = req.authUser!.role === 'dosen';
  const assessments = listAssessments({
    examId: typeof req.query.examId === 'string' ? req.query.examId : undefined,
    semesterId: typeof req.query.semesterId === 'string' ? req.query.semesterId : undefined,
    rotationId: typeof req.query.rotationId === 'string' ? req.query.rotationId : undefined,
    rubricId: typeof req.query.rubricId === 'string' ? req.query.rubricId : undefined,
    studentId: typeof req.query.studentId === 'string' ? req.query.studentId : undefined,
    examinerId: isDosen
      ? req.authUser!.id
      : typeof req.query.examinerId === 'string'
      ? req.query.examinerId
      : undefined,
    passStatus: typeof req.query.passStatus === 'string' ? req.query.passStatus : undefined,
    dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
    dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
  });
  res.json({ assessments });
});

function evaluateAssessmentPayload(
  req: AuthedRequest,
  res: Response,
  mode: 'create' | 'update',
  assessmentId?: string
): void {
  let existingRow: { id: string; rubric_id: string; student_id: string; examiner_id: string } | undefined;
  if (mode === 'update' && assessmentId) {
    existingRow = db
      .prepare('SELECT id, rubric_id, student_id, examiner_id FROM assessments WHERE id = ?')
      .get(assessmentId) as
      | { id: string; rubric_id: string; student_id: string; examiner_id: string }
      | undefined;
    if (!existingRow) {
      res.status(404).json({ error: 'Data penilaian tidak ditemukan.' });
      return;
    }
    if (req.authUser!.role === 'dosen' && existingRow.examiner_id !== req.authUser!.id) {
      res.status(403).json({
        error: 'Anda hanya dapat mengubah riwayat penilaian milik akun Anda sendiri.',
      });
      return;
    }
  }

  const rubricId = normalizeText(req.body?.rubricId, 64) || existingRow?.rubric_id || '';
  const studentId = normalizeText(req.body?.studentId, 64) || existingRow?.student_id || '';
  const examinerId =
    req.authUser!.role === 'admin' && typeof req.body?.examinerId === 'string' && req.body.examinerId.trim()
      ? req.body.examinerId.trim()
      : req.authUser!.id;
  const globalRating = req.body?.globalRating as GlobalRating;
  const feedback = normalizeText(req.body?.feedback, 2000);
  const durationUsedSeconds = Math.max(0, Math.round(Number(req.body?.durationUsedSeconds) || 0));
  const rawItemScores =
    req.body?.itemScores && typeof req.body.itemScores === 'object'
      ? (req.body.itemScores as Record<string, { score: number; note?: string }>)
      : {};

  if (!['Tidak Lulus', 'Borderline', 'Lulus', 'Superior'].includes(globalRating)) {
    res.status(400).json({ error: 'Global rating tidak valid.' });
    return;
  }

  const rubric = listRubrics().find((r) => r.id === rubricId);
  if (!rubric) {
    res.status(404).json({ error: 'Rubrik station tidak ditemukan.' });
    return;
  }

  // Server-side Exam Gate check: ujian harus berstatus 'berlangsung'
  const exam = rubric.examId ? listExams().find((e) => e.id === rubric.examId) : undefined;
  if (exam) {
    if (exam.status !== 'berlangsung') {
      res.status(403).json({
        error:
          exam.status === 'draft'
            ? 'Ujian OSCE belum dimulai oleh Administrator. Pengisian nilai dikunci sementara.'
            : 'Ujian OSCE telah berakhir dan ditutup oleh Administrator.',
      });
      return;
    }

    if (rubric.stationNumber > exam.stationCount) {
      res.status(403).json({
        error: `Station ${rubric.stationNumber} tidak termasuk dalam ${exam.stationCount} station aktif pada ujian ini.`,
      });
      return;
    }

    if (req.authUser!.role === 'dosen' && exam.examiners.length > 0) {
      const assigned = exam.examiners.find((ex) => ex.examinerId === req.authUser!.id);
      if (!assigned) {
        res.status(403).json({
          error: 'Anda tidak terdaftar sebagai Dosen Penguji pada ujian OSCE ini.',
        });
        return;
      }
      if (
        assigned.stationNumbers.length > 0 &&
        !assigned.stationNumbers.includes(rubric.stationNumber)
      ) {
        res.status(403).json({
          error: `Anda ditugaskan untuk Station ${assigned.stationNumbers.join(', ')}, bukan Station ${rubric.stationNumber}.`,
        });
        return;
      }
    }
  }

  const student = db
    .prepare("SELECT * FROM users WHERE id = ? AND role = 'mahasiswa'")
    .get(studentId) as unknown as DbUserRow | undefined;
  if (!student) {
    res.status(404).json({ error: 'Data mahasiswa tidak ditemukan.' });
    return;
  }

  const rotation = db.prepare('SELECT semester_id FROM rotations WHERE id = ?').get(rubric.rotationId) as
    | { semester_id: string }
    | undefined;
  if (!rotation) {
    res.status(404).json({ error: 'Rotasi akademik tidak ditemukan.' });
    return;
  }

  let rawScore = 0;
  let maxRawScore = 0;
  let criticalFailed = false;
  const sanitizedScores: Record<string, { score: number; note?: string }> = {};

  for (const item of rubric.items) {
    const submitted = rawItemScores[item.id];
    if (
      !submitted ||
      submitted.score === undefined ||
      submitted.score === null ||
      Number.isNaN(Number(submitted.score))
    ) {
      res.status(400).json({
        error: `Skor pada aspek "${item.title}" belum dipilih. Harap lengkapi seluruh item rubrik.`,
      });
      return;
    }
    const score = Math.max(0, Math.min(item.maxScore, Math.round(Number(submitted.score))));
    const note = typeof submitted.note === 'string' ? submitted.note.trim().slice(0, 300) : undefined;
    sanitizedScores[item.id] = note ? { score, note } : { score };
    rawScore += score * item.weight;
    maxRawScore += item.maxScore * item.weight;
    if (item.isCritical && score === 0) {
      criticalFailed = true;
    }
  }

  const finalScore = maxRawScore > 0 ? Math.round((rawScore / maxRawScore) * 1000) / 10 : 0;
  const passStatus: PassStatus =
    criticalFailed || globalRating === 'Tidak Lulus'
      ? 'Tidak Lulus'
      : finalScore >= rubric.passingScore && (globalRating === 'Lulus' || globalRating === 'Superior')
      ? 'Lulus'
      : finalScore >= Math.max(0, rubric.passingScore - 10)
      ? 'Remedial'
      : 'Tidak Lulus';

  const now = new Date().toISOString();

  // Check if an assessment already exists for this (rubric_id, student_id) so corrections never create duplicates
  const existingByPair = existingRow
    ? existingRow
    : (db
        .prepare('SELECT id, examiner_id FROM assessments WHERE rubric_id = ? AND student_id = ? LIMIT 1')
        .get(rubric.id, student.id) as { id: string; examiner_id: string } | undefined);

  if (existingByPair && req.authUser!.role === 'dosen' && existingByPair.examiner_id !== req.authUser!.id) {
    res.status(403).json({
      error: 'Penilaian peserta pada station ini telah dicatat oleh penguji lain.',
    });
    return;
  }

  const matchedId = existingByPair?.id;

  if (matchedId) {
    db.prepare(`
      UPDATE assessments
      SET exam_id = ?, semester_id = ?, rotation_id = ?, rubric_id = ?, student_id = ?, examiner_id = ?,
          item_scores_json = ?, raw_score = ?, max_raw_score = ?, final_score = ?,
          global_rating = ?, pass_status = ?, feedback = ?, duration_used_seconds = ?, assessed_at = ?
      WHERE id = ?
    `).run(
      rubric.examId,
      rotation.semester_id,
      rubric.rotationId,
      rubric.id,
      student.id,
      examinerId,
      JSON.stringify(sanitizedScores),
      rawScore,
      maxRawScore,
      finalScore,
      globalRating,
      passStatus,
      feedback,
      durationUsedSeconds,
      now,
      matchedId
    );

    const updated = listAssessments({ studentId: student.id, rubricId: rubric.id }).find(
      (a) => a.id === matchedId
    );
    res.json({ assessment: updated, updated: true });
    return;
  }

  const id = uid('asm');
  db.prepare(`
    INSERT INTO assessments (
      id, exam_id, semester_id, rotation_id, rubric_id, student_id, examiner_id,
      item_scores_json, raw_score, max_raw_score, final_score,
      global_rating, pass_status, feedback, duration_used_seconds, assessed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    rubric.examId,
    rotation.semester_id,
    rubric.rotationId,
    rubric.id,
    student.id,
    examinerId,
    JSON.stringify(sanitizedScores),
    rawScore,
    maxRawScore,
    finalScore,
    globalRating,
    passStatus,
    feedback,
    durationUsedSeconds,
    now
  );

  const created = listAssessments({ studentId: student.id, rubricId: rubric.id }).find(
    (a) => a.id === id
  );
  res.status(201).json({ assessment: created, updated: false });
}

app.post('/api/assessments', requireAuth, requireRole('admin', 'dosen'), (req: AuthedRequest, res: Response) => {
  evaluateAssessmentPayload(req, res, 'create');
});

app.put('/api/assessments/:id', requireAuth, requireRole('admin', 'dosen'), (req: AuthedRequest, res: Response) => {
  evaluateAssessmentPayload(req, res, 'update', req.params.id);
});

app.delete('/api/assessments/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  db.prepare('DELETE FROM assessments WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Automatic Per-Student OSCE Recapitulation (Admin / Koordinator OSCE Only)
app.get('/api/recap', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
  const examId = typeof req.query.examId === 'string' ? req.query.examId : undefined;
  const semesterId = typeof req.query.semesterId === 'string' ? req.query.semesterId : undefined;
  const rotationId = typeof req.query.rotationId === 'string' ? req.query.rotationId : undefined;
  const passFilter = typeof req.query.passStatus === 'string' ? req.query.passStatus : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  const targetExams = listExams(rotationId).filter((ex) => {
    if (examId && ex.id !== examId) return false;
    if (semesterId && ex.semesterId !== semesterId) return false;
    return true;
  });

  const allRubrics = listRubrics();
  const allEnrollments = listEnrollments();
  const allAssessments = listAssessments({ examId, semesterId, rotationId });
  const allStudents = db
    .prepare("SELECT * FROM users WHERE role = 'mahasiswa' ORDER BY full_name ASC")
    .all() as unknown as DbUserRow[];

  const recaps: StudentRecap[] = [];

  for (const ex of targetExams) {
    const examRubrics = allRubrics
      .filter((rb) => rb.examId === ex.id || (!rb.examId && rb.rotationId === ex.rotationId))
      .sort((a, b) => a.stationNumber - b.stationNumber);

    const queueOrderMap = new Map(ex.students.map((s) => [s.studentId, s.queueOrder]));
    const enrolledIds = new Set(
      allEnrollments
        .filter((e) => e.rotationId === ex.rotationId && e.role === 'mahasiswa')
        .map((e) => e.userId)
    );
    const assessedIds = new Set(
      allAssessments.filter((a) => a.examId === ex.id || a.rotationId === ex.rotationId).map((a) => a.studentId)
    );

    const relevantStudents = allStudents
      .filter((st) => queueOrderMap.has(st.id) || enrolledIds.has(st.id) || assessedIds.has(st.id))
      .sort((a, b) => {
        const qa = queueOrderMap.get(a.id) ?? 9999;
        const qb = queueOrderMap.get(b.id) ?? 9999;
        if (qa !== qb) return qa - qb;
        return a.full_name.localeCompare(b.full_name);
      });

    for (const st of relevantStudents) {
      if (
        search &&
        !st.full_name.toLowerCase().includes(search) &&
        !st.identifier.toLowerCase().includes(search)
      ) {
        continue;
      }

      const stAssessments = allAssessments.filter(
        (a) => (a.examId === ex.id || (!a.examId && a.rotationId === ex.rotationId)) && a.studentId === st.id
      );

      const stationScores: StudentRecapStationScore[] = examRubrics.map((rb) => {
        const latest = stAssessments.find((a) => a.rubricId === rb.id);
        return {
          rubricId: rb.id,
          stationNumber: rb.stationNumber,
          stationName: rb.stationName,
          clinicalDomain: rb.clinicalDomain,
          passingScore: rb.passingScore,
          assessmentId: latest ? latest.id : null,
          finalScore: latest ? latest.finalScore : null,
          globalRating: latest ? latest.globalRating : null,
          passStatus: latest ? latest.passStatus : null,
          examinerName: latest ? latest.examinerName || null : null,
          assessedAt: latest ? latest.assessedAt : null,
        };
      });

      const completed = stationScores.filter((s) => s.finalScore !== null);
      const completedStations = completed.length;
      const totalStations = examRubrics.length;
      const averageScore =
        completedStations > 0
          ? Math.round(
              (completed.reduce((sum, s) => sum + (s.finalScore ?? 0), 0) / completedStations) * 10
            ) / 10
          : 0;
      const passedStations = completed.filter((s) => s.passStatus === 'Lulus').length;
      const hasFail = completed.some((s) => s.passStatus === 'Tidak Lulus');
      const hasRemedial = completed.some((s) => s.passStatus === 'Remedial');

      let overallStatus: StudentRecap['overallStatus'] = 'Belum Lengkap';
      if (totalStations > 0 && completedStations === totalStations) {
        if (!hasFail && !hasRemedial && passedStations === totalStations) {
          overallStatus = 'Lulus';
        } else if (hasFail) {
          overallStatus = 'Tidak Lulus';
        } else {
          overallStatus = 'Remedial';
        }
      } else if (completedStations > 0) {
        overallStatus = hasFail ? 'Tidak Lulus' : 'Belum Lengkap';
      }

      if (passFilter && passFilter !== 'Semua' && overallStatus !== passFilter) {
        continue;
      }

      recaps.push({
        studentId: st.id,
        fullName: st.full_name,
        identifier: st.identifier,
        cohort: st.department_or_cohort,
        examId: ex.id,
        examName: ex.examName,
        rotationId: ex.rotationId,
        rotationName: ex.rotationName || '',
        semesterId: ex.semesterId,
        semesterName: ex.semesterName || '',
        totalStations,
        completedStations,
        averageScore,
        passedStations,
        overallStatus,
        stationScores,
      });
    }
  }

  res.json({ recaps });
});

async function startServer() {
  const PORT = 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OSCE MedScore server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
