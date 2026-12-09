import crypto from 'node:crypto';
import { db } from './db.ts';
import { generateQrToken } from './auth.ts';
import type { GlobalRating, PassStatus } from '../src/types/osce.ts';

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

export function seedSampleOsceData(
  createdByAdminId: string,
  options?: { forceReplaceDemo?: boolean }
): { seeded: boolean; message: string } {
  const existingSemesters = (
    db.prepare('SELECT COUNT(*) as cnt FROM semesters').get() as { cnt: number }
  ).cnt;

  if (existingSemesters > 0 && !options?.forceReplaceDemo) {
    return { seeded: false, message: 'Data akademik sudah tersedia di sistem.' };
  }

  if (options?.forceReplaceDemo) {
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM assessments').run();
      db.prepare('DELETE FROM rubric_items').run();
      db.prepare('DELETE FROM rubrics').run();
      db.prepare('DELETE FROM exam_examiners').run();
      db.prepare('DELETE FROM exam_students').run();
      db.prepare('DELETE FROM osce_exams').run();
      db.prepare('DELETE FROM rotation_enrollments').run();
      db.prepare('DELETE FROM rotations').run();
      db.prepare('DELETE FROM semesters').run();
      db.prepare("DELETE FROM users WHERE role IN ('dosen', 'mahasiswa')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const sem1Id = uid('sem');
  const sem2Id = uid('sem');

  db.prepare(
    'INSERT INTO semesters (id, code, name, is_active, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(sem1Id, '2026-1', 'Semester Ganjil 2026/2027 (IKFR-UH)', 1, now);

  db.prepare(
    'INSERT INTO semesters (id, code, name, is_active, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(sem2Id, '2025-2', 'Semester Genap 2025/2026 (IKFR-UH)', 0, now);

  const rot1Id = uid('rot');
  const rot2Id = uid('rot');

  db.prepare(
    'INSERT INTO rotations (id, semester_id, code, name, start_date, end_date, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    rot1Id,
    sem1Id,
    'IKFR-01',
    'Rotasi I: Neurorehabilitasi, Muskuloskeletal & Ortotik-Prostetik (IKFR-UH)',
    '2026-09-01',
    '2026-11-15',
    1,
    now
  );

  db.prepare(
    'INSERT INTO rotations (id, semester_id, code, name, start_date, end_date, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    rot2Id,
    sem1Id,
    'IKFR-02',
    'Rotasi II: Rehabilitasi Kardiorespirasi, Pediatri & Modalitas Terapi (IKFR-UH)',
    '2026-11-16',
    '2027-01-30',
    1,
    now
  );

  const exam1Id = uid('exm');
  const exam2Id = uid('exm');

  db.prepare(`
    INSERT INTO osce_exams (
      id, semester_id, rotation_id, exam_name, exam_date, station_count, status, notes,
      timer_duration_minutes, timer_status, timer_started_at, timer_remaining_seconds, timer_warning_seconds, timer_updated_at,
      created_by, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, 'berlangsung', ?, 10, 'idle', NULL, 600, 60, ?, ?, ?)
  `).run(
    exam1Id,
    sem1Id,
    rot1Id,
    'OSCE PPDS & Stase Klinik IKFR-UH Gelombang 1',
    today,
    4,
    'Ujian kompetensi klinis IKFR-UH dengan 4 station terstruktur (10 menit per station).',
    now,
    createdByAdminId,
    now
  );

  db.prepare(`
    INSERT INTO osce_exams (
      id, semester_id, rotation_id, exam_name, exam_date, station_count, status, notes,
      timer_duration_minutes, timer_status, timer_started_at, timer_remaining_seconds, timer_warning_seconds, timer_updated_at,
      created_by, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, 10, 'idle', NULL, 600, 60, ?, ?, ?)
  `).run(
    exam2Id,
    sem1Id,
    rot2Id,
    'OSCE Evaluasi Modul Kardiorespirasi & Pediatri IKFR-UH',
    today,
    2,
    'Menunggu izin Mulai Ujian dari Administrator IKFR-UH.',
    now,
    createdByAdminId,
    now
  );

  const dosenData = [
    {
      id: uid('usr'),
      username: 'dr.andi.mappatunru',
      fullName: 'dr. Andi Mappatunru, Sp.KFR, N.M(K)',
      identifier: '197808142006041002',
      dept: 'Divisi Neurorehabilitasi & Neuromuskular · IKFR-UH',
      email: 'andi.mappatunru@fk.unhas.ac.id',
      group: 'Penguji Station 1 & 2',
      stations: [1, 2],
    },
    {
      id: uid('usr'),
      username: 'dr.rahmawati.halim',
      fullName: 'Dr. dr. Rahmawati Halim, Sp.KFR, M.S(K)',
      identifier: '198003212008122001',
      dept: 'Divisi Muskuloskeletal & Ortotik-Prostetik · IKFR-UH',
      email: 'rahmawati.halim@fk.unhas.ac.id',
      group: 'Penguji Station 3 & 4',
      stations: [3, 4],
    },
    {
      id: uid('usr'),
      username: 'dr.yusuf.taufik',
      fullName: 'dr. Muh. Yusuf Taufik, Sp.KFR, Ped(K)',
      identifier: '198411092010121004',
      dept: 'Divisi Rehabilitasi Pediatri & Kardiorespirasi · IKFR-UH',
      email: 'yusuf.taufik@fk.unhas.ac.id',
      group: 'Penguji Rotasi II & Pengganti',
      stations: [],
    },
  ];

  const insertUserStmt = db.prepare(`
    INSERT INTO users (
      id, role, username, password_hash, qr_token, qr_enabled, manual_enabled,
      full_name, identifier, department_or_cohort, email, is_active, created_at
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  const insertEnrollStmt = db.prepare(`
    INSERT INTO rotation_enrollments (id, rotation_id, user_id, role, group_label, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertExamExaminerStmt = db.prepare(`
    INSERT INTO exam_examiners (id, exam_id, examiner_id, station_numbers_json)
    VALUES (?, ?, ?, ?)
  `);

  for (const d of dosenData) {
    insertUserStmt.run(
      d.id,
      'dosen',
      d.username,
      generateQrToken(),
      1,
      1,
      d.fullName,
      d.identifier,
      d.dept,
      d.email,
      now
    );
    insertEnrollStmt.run(uid('enr'), rot1Id, d.id, 'dosen', d.group, now);
    insertEnrollStmt.run(uid('enr'), rot2Id, d.id, 'dosen', d.group, now);
    insertExamExaminerStmt.run(uid('exx'), exam1Id, d.id, JSON.stringify(d.stations));
    insertExamExaminerStmt.run(uid('exx'), exam2Id, d.id, JSON.stringify([]));
  }

  // Mahasiswa / Residen PPDS IKFR-UH (tidak memiliki akses login)
  const studentData = [
    {
      id: uid('usr'),
      username: 'c014251001',
      fullName: 'dr. Andi Tenri Sumpala',
      identifier: 'C014251001',
      cohort: 'IKFR-UH Angkatan 2025 · Kelompok A',
      email: 'tenri.sumpala@ikfr.unhas.ac.id',
      group: 'Kelompok A',
    },
    {
      id: uid('usr'),
      username: 'c014251002',
      fullName: 'dr. Muhammad Farhan Al-Rasyid',
      identifier: 'C014251002',
      cohort: 'IKFR-UH Angkatan 2025 · Kelompok A',
      email: 'farhan.rasyid@ikfr.unhas.ac.id',
      group: 'Kelompok A',
    },
    {
      id: uid('usr'),
      username: 'c014251003',
      fullName: 'dr. Clara Wijaya Santoso',
      identifier: 'C014251003',
      cohort: 'IKFR-UH Angkatan 2025 · Kelompok A',
      email: 'clara.wijaya@ikfr.unhas.ac.id',
      group: 'Kelompok A',
    },
    {
      id: uid('usr'),
      username: 'c014251004',
      fullName: 'dr. Nurul Hidayah Basri',
      identifier: 'C014251004',
      cohort: 'IKFR-UH Angkatan 2025 · Kelompok B',
      email: 'nurul.basri@ikfr.unhas.ac.id',
      group: 'Kelompok B',
    },
    {
      id: uid('usr'),
      username: 'c014251005',
      fullName: 'dr. Dimas Aditya Nugroho',
      identifier: 'C014251005',
      cohort: 'IKFR-UH Angkatan 2025 · Kelompok B',
      email: 'dimas.nugroho@ikfr.unhas.ac.id',
      group: 'Kelompok B',
    },
    {
      id: uid('usr'),
      username: 'c014251006',
      fullName: 'dr. Rezky Amelia Syahrir',
      identifier: 'C014251006',
      cohort: 'IKFR-UH Angkatan 2025 · Kelompok B',
      email: 'rezky.syahrir@ikfr.unhas.ac.id',
      group: 'Kelompok B',
    },
  ];

  const insertExamStudentStmt = db.prepare(`
    INSERT INTO exam_students (id, exam_id, student_id, queue_order, session_group)
    VALUES (?, ?, ?, ?, ?)
  `);

  studentData.forEach((s, idx) => {
    insertUserStmt.run(
      s.id,
      'mahasiswa',
      s.username,
      null,
      0,
      0,
      s.fullName,
      s.identifier,
      s.cohort,
      s.email,
      now
    );
    insertEnrollStmt.run(uid('enr'), rot1Id, s.id, 'mahasiswa', s.group, now);
    insertExamStudentStmt.run(uid('exs'), exam1Id, s.id, idx + 1, s.group);
    if (idx < 3) {
      insertEnrollStmt.run(uid('enr'), rot2Id, s.id, 'mahasiswa', s.group, now);
      insertExamStudentStmt.run(uid('exs'), exam2Id, s.id, idx + 1, s.group);
    }
  });

  const rubricsSpec = [
    {
      id: uid('rub'),
      examId: exam1Id,
      rotationId: rot1Id,
      stationNumber: 1,
      stationName: 'Pemeriksaan Motorik, Spastisitas (MAS) & Fungsional Pasca-Stroke',
      clinicalDomain: 'Neurorehabilitasi (IKFR)',
      scenario:
        'Seorang laki-laki usia 58 tahun mengalami hemiparesis dekstra pasca-stroke iskemik minggu ke-4. Lakukan pemeriksaan kekuatan otot (MMT), penilaian spastisitas dengan Modified Ashworth Scale (MAS), evaluasi fungsional (Barthel Index / Berg Balance), dan susun program rehabilitasi medik fase subakut dalam 10 menit.',
      examinerInstructions:
        'Amati urutan pemeriksaan MMT ekstremitas atas-bawah, teknik penggerakan pasif cepat-lambat untuk MAS, serta ketepatan penetapan target fungsional ICF.',
      spInstructions:
        'Pasien sadar penuh, mengalami kelemahan lengan dan tungkai kanan dengan tahanan spastik ringan pada fleksor siku saat digerakkan cepat.',
      equipmentList:
        'Bed pemeriksaan, palu refleks, formulir Barthel Index & ICF, handrub, timer station.',
      durationMinutes: 10,
      passingScore: 75,
      items: [
        {
          category: 'Komunikasi & Persiapan',
          title: 'Salam, perkenalan diri, cuci tangan, dan informed consent pemeriksaan',
          description: 'Menjelaskan tujuan pemeriksaan fungsi neurologis & rehabilitatif secara empatik.',
          maxScore: 2,
          weight: 1,
          isCritical: false,
          scaleLabels: ['Tidak dilakukan', 'Dilakukan sebagian', 'Lengkap, ramah & tepat'],
        },
        {
          category: 'Pemeriksaan Neuromuskular',
          title: 'Penilaian Kekuatan Otot (MMT 0–5) & Spastisitas Modified Ashworth Scale (MAS)',
          description: 'Menguji kelompok otot utama ekstremitas kanan dan menginterpretasikan derajat MAS (0, 1, 1+, 2, 3, 4).',
          maxScore: 3,
          weight: 2,
          isCritical: true,
          scaleLabels: ['Tidak dilakukan', 'Teknik MMT/MAS keliru', 'Cukup tepat tanpa gradasi jelas', 'Sistematis, teknik & gradasi akurat'],
        },
        {
          category: 'Evaluasi Fungsional & ICF',
          title: 'Skrining disfagia, keseimbangan duduk/berdiri & aktivitas harian (Barthel Index)',
          description: 'Menilai transfer, ambulasi, dan menentukan domain Impairment, Activity Limitation, serta Participation Restriction.',
          maxScore: 2,
          weight: 1.5,
          isCritical: true,
          scaleLabels: ['Tidak dilakukan', 'Penilaian parsial', 'Komprehensif berbasis ICF'],
        },
        {
          category: 'Peresepan Program IKFR',
          title: 'Menetapkan program positioning, latihan ROM, & mobilisasi bertahap',
          description: 'Menyusun frekuensi, intensitas, tipe latihan, serta pencegahan kontraktur bahu/pergelangan kaki.',
          maxScore: 2,
          weight: 1.5,
          isCritical: false,
          scaleLabels: ['Tidak dilakukan', 'Program kurang spesifik', 'Tepat dosis FITT & pencegahan komplikasi'],
        },
        {
          category: 'Edukasi Keluarga',
          title: 'Edukasi keluarga tentang latihan di rumah dan pencegahan jatuh',
          description: 'Memberikan instruksi pendampingan transfer aman dengan bahasa mudah dipahami.',
          maxScore: 2,
          weight: 1,
          isCritical: false,
          scaleLabels: ['Tidak dilakukan', 'Kurang jelas', 'Jelas, empatik & aplikatif'],
        },
      ],
    },
    {
      id: uid('rub'),
      examId: exam1Id,
      rotationId: rot1Id,
      stationNumber: 2,
      stationName: 'Pemeriksaan Lutut & Program Rehabilitasi Osteoartritis Genu',
      clinicalDomain: 'Rehabilitasi Muskuloskeletal',
      scenario:
        'Pasien perempuan usia 62 tahun datang ke Poliklinik IKFR dengan keluhan nyeri kedua lutut terutama kanan saat naik tangga sejak 6 bulan. Lakukan pemeriksaan fisik muskuloskeletal lutut menggunakan goniometer dan rancang program latihan serta modalitas fisik.',
      examinerInstructions:
        'Pastikan kandidat menerapkan prinsip Look-Feel-Move, kalibrasi nol goniometer pada aksis kondilus lateral femur, dan menyingkirkan kontraindikasi modalitas panas.',
      spInstructions:
        'Pasien mengeluh nyeri lutut skala VAS 6, kaku pagi hari sekitar 15 menit, tampak krepitasi saat fleksi-ekstensi.',
      equipmentList:
        'Goniometer universal 360°, bed pemeriksaan, handrub, lembar edukasi latihan quadriceps set.',
      durationMinutes: 10,
      passingScore: 75,
      items: [
        {
          category: 'Inspeksi & Palpasi',
          title: 'Look & Feel: kesegarisan genu varus/valgus, efusi (bulge/ballottement), nyeri tekan',
          description: 'Memeriksa kedua lutut secara komparatif untuk tanda inflamasi dan deformitas.',
          maxScore: 2,
          weight: 1,
          isCritical: false,
          scaleLabels: ['Tidak dilakukan', 'Tidak komparatif', 'Sistematis & akurat'],
        },
        {
          category: 'Pengukuran Goniometri',
          title: 'Pengukuran Lingkup Gerak Sendi (LGS / ROM) Fleksi-Ekstensi Lutut dengan Goniometer',
          description: 'Penempatan fulkrum pada epikondilus lateral femur, lengan stasioner ke trokanter mayor, lengan gerak ke maleolus lateralis.',
          maxScore: 3,
          weight: 2,
          isCritical: true,
          scaleLabels: ['Tidak dilakukan', 'Posisi goniometer salah', 'Teknik cukup baik', 'Landmark & pembacaan ROM presisi'],
        },
        {
          category: 'Uji Khusus & Fungsional',
          title: 'Uji stabilitas ligamen/meniskus serta evaluasi nyeri & pola jalan (gait)',
          description: 'Melakukan McMurray atau Lachman/Varus-Valgus stress sesuai indikasi dengan memperhatikan kenyamanan pasien.',
          maxScore: 2,
          weight: 1.5,
          isCritical: false,
          scaleLabels: ['Tidak dilakukan', 'Hanya 1 uji kurang tepat', 'Tepat & aman'],
        },
        {
          category: 'Terapi Latihan & Modalitas',
          title: 'Peresepan quadriceps strengthening (isometrik/SLR), modalitas TENS/SWD & proteksi sendi',
          description: 'Memilih modalitas fisik sesuai kontraindikasi serta edukasi penurunan berat badan & alas kaki.',
          maxScore: 3,
          weight: 2,
          isCritical: true,
          scaleLabels: ['Tidak dilakukan', 'Salah indikasi modalitas', 'Resep cukup baik', 'Presisi FITT, modalitas & proteksi sendi'],
        },
      ],
    },
    {
      id: uid('rub'),
      examId: exam1Id,
      rotationId: rot1Id,
      stationNumber: 3,
      stationName: 'Peresepan Ortotik AFO & Pelatihan Alat Bantu Jalan (Kruk/Walker)',
      clinicalDomain: 'Ortotik-Prostetik & Alat Bantu',
      scenario:
        'Pasien laki-laki 42 tahun pasca cedera nervus peroneus komunis dekstra mengalami foot drop saat fase swing berjalan. Evaluasi kebutuhan Ankle-Foot Orthosis (AFO), ukur tinggi alat bantu jalan, dan latih pola berjalan yang aman.',
      examinerInstructions:
        'Nilai ketepatan penentuan tinggi pegangan kruk/walker (posisi fleksi siku 20–30°) serta instruksi keamanan agar tidak menekan aksila.',
      spInstructions:
        'Pasien kesulitan mengangkat ujung kaki kanan saat melangkah (steppage gait) dan sering tersandung.',
      equipmentList:
        'Contoh Solid AFO & Articulated AFO, sepasang kruk aksila, walker standar, pita ukur (meteran).',
      durationMinutes: 10,
      passingScore: 75,
      items: [
        {
          category: 'Evaluasi Biomekanik & Ortotik',
          title: 'Identifikasi foot drop / steppage gait & pemilihan jenis AFO yang sesuai',
          description: 'Menjelaskan indikasi Solid vs Posterior Leaf Spring / Articulated AFO serta pemeriksaan kulit sebelum pemasangan.',
          maxScore: 2,
          weight: 1.5,
          isCritical: true,
          scaleLabels: ['Tidak dilakukan', 'Pemilihan AFO kurang tepat', 'Tepat indikasi & pemeriksaan kulit'],
        },
        {
          category: 'Pengukuran Alat Bantu Jalan',
          title: 'Pengukuran tinggi kruk/walker (fleksi siku 20–30°, jarak 2–3 jari bawah lipat aksila)',
          description: 'Melakukan penyesuaian pin alat bantu agar tumpuan berada pada tangan, bukan aksila.',
          maxScore: 3,
          weight: 2,
          isCritical: true,
          scaleLabels: ['Tidak diukur / berisiko cedera pleksus', 'Pengukuran kurang presisi', 'Cukup tepat', 'Pengukuran presisi & aman'],
        },
        {
          category: 'Pelatihan Pola Jalan & Keselamatan',
          title: 'Demonstrasi & supervisi pola jalan aman (3-point / 2-point gait) dan inspeksi tanda tekan kulit',
          description: 'Berdiri di sisi lemah/belakang pasien saat melatih berjalan dan mengecek tanda kemerahan pasca penggunaan AFO.',
          maxScore: 2,
          weight: 1.5,
          isCritical: false,
          scaleLabels: ['Tidak memperhatikan keselamatan', 'Kurang supervisi', 'Aman, jelas & terstruktur'],
        },
      ],
    },
    {
      id: uid('rub'),
      examId: exam1Id,
      rotationId: rot1Id,
      stationNumber: 4,
      stationName: 'Konseling & Program Rehabilitasi Nyeri Punggung Bawah (Low Back Pain)',
      clinicalDomain: 'Rehabilitasi Spine & Manajemen Nyeri',
      scenario:
        'Pasien pegawai administrasi usia 45 tahun mengeluh nyeri pinggang menjalar hingga betis kanan sejak 3 minggu lalu. Lakukan skrining tanda bahaya (red flags), uji provokasi radikular (SLR/Lasegue), dan berikan edukasi ergonomi serta latihan core stability.',
      examinerInstructions:
        'Pastikan kandidat menanyakan red flags sindrom kauda ekuina (retensi/inkontinensia urin, saddle anesthesia) dan mengajarkan proper body mechanics.',
      spInstructions:
        'Pasien sering duduk membungkuk 8 jam sehari, menanyakan apakah harus bed rest total dan tidak boleh bergerak.',
      equipmentList:
        'Bed pemeriksaan, poster anatomi tulang belakang & ergonomi duduk/mengangkat beban.',
      durationMinutes: 10,
      passingScore: 75,
      items: [
        {
          category: 'Skrining Red Flags & Pemeriksaan',
          title: 'Menggali red flags kauda ekuina & melakukan tes Straight Leg Raise (SLR/Lasegue)',
          description: 'Menanyakan gangguan BAK/BAB, kelemahan progresif, demam, dan melakukan elevasi tungkai lurus perlahan.',
          maxScore: 2,
          weight: 2,
          isCritical: true,
          scaleLabels: ['Red flags terlewat', 'Sebagian tanpa SLR akurat', 'Lengkap mencakup red flags & SLR'],
        },
        {
          category: 'Edukasi Ergonomi',
          title: 'Edukasi postur duduk ergonomis & teknik mengangkat beban (proper body mechanics)',
          description: 'Menekankan mempertahankan aktivitas ringan dibanding tirah baring lama.',
          maxScore: 2,
          weight: 1.5,
          isCritical: false,
          scaleLabels: ['Tidak dijelaskan', 'Kurang aplikatif', 'Jelas, praktis & ergonomis'],
        },
        {
          category: 'Program Latihan & Evaluasi',
          title: 'Instruksi latihan stabilisasi lumbal (McKenzie / William Flexion) & teknik teach-back',
          description: 'Menjelaskan batas nyeri aman saat latihan serta meminta pasien mengulang poin kunci.',
          maxScore: 2,
          weight: 1.5,
          isCritical: false,
          scaleLabels: ['Tidak dilakukan', 'Tanpa batas aman latihan', 'Lengkap dengan teach-back'],
        },
      ],
    },
  ];

  const rot2Rubrics = [
    {
      id: uid('rub'),
      examId: exam2Id,
      rotationId: rot2Id,
      stationNumber: 1,
      stationName: 'Uji Jalan 6 Menit (6MWT) & Rehabilitasi Paru PPOK',
      clinicalDomain: 'Rehabilitasi Kardiorespirasi (IKFR)',
      scenario:
        'Pasien laki-laki 64 tahun dengan PPOK stabil dirujuk untuk program rehabilitasi paru. Lakukan skrining kesiapan dan kontraindikasi Uji Jalan 6 Menit (6MWT), pencatatan tanda vital + Skala Borg, dan jelaskan kriteria penghentian uji.',
      examinerInstructions:
        'Periksa kepatuhan skrining tanda vital pre-uji (TD, nadi, SpO2, Borg dyspnea) serta kalimat instruksi standar ATS.',
      spInstructions:
        'Pasien tampak agak lelah namun kooperatif, SpO2 awal 95%, menanyakan apakah boleh berlari agar jaraknya jauh.',
      equipmentList:
        'Pulse oximeter, tensimeter, stopwatch, lembar pencatatan 6MWT & Modified Borg Scale, tabung O2 siaga.',
      durationMinutes: 10,
      passingScore: 75,
      items: [
        {
          category: 'Skrining Pre-Uji & Keselamatan',
          title: 'Pemeriksaan TD, nadi, SpO2, Borg baseline & skrining kontraindikasi absolut 6MWT',
          description: 'Memastikan tidak ada angina tidak stabil, aritmia akut, atau desaturasi berat sebelum uji dimulai.',
          maxScore: 2,
          weight: 2,
          isCritical: true,
          scaleLabels: ['Tidak diskrining', 'Tanda vital tidak lengkap', 'Lengkap & aman sesuai pedoman ATS'],
        },
        {
          category: 'Pelaksanaan & Program Latihan',
          title: 'Instruksi standar 6MWT, kriteria penghentian, & latihan pernapasan pursed-lip breathing',
          description: 'Melarang berlari, memantau desaturasi/nyeri dada, dan mengajarkan pursed-lip + diaphragmatic breathing.',
          maxScore: 3,
          weight: 2,
          isCritical: true,
          scaleLabels: ['Instruksi salah', 'Kriteria stop terlewat', 'Cukup baik', 'Lengkap + edukasi latihan paru'],
        },
      ],
    },
    {
      id: uid('rub'),
      examId: exam2Id,
      rotationId: rot2Id,
      stationNumber: 2,
      stationName: 'Evaluasi Motorik & Klasifikasi GMFCS Cerebral Palsy Anak',
      clinicalDomain: 'Rehabilitasi Pediatri (IKFR)',
      scenario:
        'Seorang anak laki-laki usia 4 tahun datang bersama ibunya dengan riwayat kelahiran prematur dan keterlambatan berjalan. Lakukan evaluasi tonus, refleks primitif menetap, tentukan level GMFCS, dan berikan konseling program stimulasi terpadu.',
      examinerInstructions:
        'Amati pendekatan ramah anak, ketepatan klasifikasi GMFCS (Level I–V), dan penyusunan target jangka pendek bersama orang tua.',
      spInstructions:
        'Ibu pasien cemas apakah anaknya bisa bersekolah seperti anak sebaya.',
      equipmentList:
        'Matras terapi pediatri, mainan stimulasi, bagan ilustrasi GMFCS usia 4–6 tahun.',
      durationMinutes: 10,
      passingScore: 75,
      items: [
        {
          category: 'Pemeriksaan Tumbuh Kembang',
          title: 'Evaluasi milestone motorik kasar, tonus otot & refleks primitif (ATNR/STNR/Moro)',
          description: 'Melakukan observasi bermain di matras dengan pendekatan nyaman bagi anak.',
          maxScore: 2,
          weight: 1.5,
          isCritical: true,
          scaleLabels: ['Tidak dilakukan', 'Kurang terarah', 'Sistematis & ramah anak'],
        },
        {
          category: 'Klasifikasi & Edukasi Orang Tua',
          title: 'Penentuan level GMFCS, perencanaan NDT/ortosis & komunikasi empatik ke ibu',
          description: 'Memberikan harapan realistis berbasis fungsi kemandirian dan dukungan multidisiplin.',
          maxScore: 3,
          weight: 2,
          isCritical: false,
          scaleLabels: ['Tidak tepat', 'Penjelasan kaku', 'Cukup baik', 'GMFCS tepat & konseling sangat empatik'],
        },
      ],
    },
  ];

  const allRubrics = [...rubricsSpec, ...rot2Rubrics];
  const insertRubricStmt = db.prepare(`
    INSERT INTO rubrics (
      id, exam_id, rotation_id, station_number, station_name, clinical_domain,
      scenario, examiner_instructions, sp_instructions, equipment_list,
      duration_minutes, passing_score, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertItemStmt = db.prepare(`
    INSERT INTO rubric_items (
      id, rubric_id, order_index, category, title, description, max_score, weight, is_critical, scale_labels_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const createdRubricItemsMap: Record<
    string,
    Array<{ id: string; maxScore: number; weight: number; isCritical: boolean }>
  > = {};

  for (const rb of allRubrics) {
    insertRubricStmt.run(
      rb.id,
      rb.examId,
      rb.rotationId,
      rb.stationNumber,
      rb.stationName,
      rb.clinicalDomain,
      rb.scenario,
      rb.examinerInstructions,
      rb.spInstructions,
      rb.equipmentList,
      rb.durationMinutes,
      rb.passingScore,
      createdByAdminId,
      now,
      now
    );
    createdRubricItemsMap[rb.id] = [];
    rb.items.forEach((it, idx) => {
      const itemId = uid('itm');
      insertItemStmt.run(
        itemId,
        rb.id,
        idx + 1,
        it.category,
        it.title,
        it.description,
        it.maxScore,
        it.weight,
        it.isCritical ? 1 : 0,
        JSON.stringify(it.scaleLabels)
      );
      createdRubricItemsMap[rb.id].push({
        id: itemId,
        maxScore: it.maxScore,
        weight: it.weight,
        isCritical: it.isCritical,
      });
    });
  }

  const insertAssessmentStmt = db.prepare(`
    INSERT INTO assessments (
      id, exam_id, semester_id, rotation_id, rubric_id, student_id, examiner_id,
      item_scores_json, raw_score, max_raw_score, final_score,
      global_rating, pass_status, feedback, duration_used_seconds, assessed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const recordSampleAssessment = (
    studentIdx: number,
    rubricIdx: number,
    examinerIdx: number,
    ratio: number,
    globalRating: GlobalRating,
    feedback: string,
    hoursAgo: number
  ) => {
    const rb = rubricsSpec[rubricIdx];
    const items = createdRubricItemsMap[rb.id];
    const itemScores: Record<string, { score: number }> = {};
    let raw = 0;
    let maxRaw = 0;
    let criticalFailed = false;
    for (const it of items) {
      const target = Math.max(0, Math.min(it.maxScore, Math.round(it.maxScore * ratio)));
      itemScores[it.id] = { score: target };
      raw += target * it.weight;
      maxRaw += it.maxScore * it.weight;
      if (it.isCritical && target === 0) {
        criticalFailed = true;
      }
    }
    const finalScore = maxRaw > 0 ? Math.round((raw / maxRaw) * 1000) / 10 : 0;
    const passStatus: PassStatus =
      criticalFailed || globalRating === 'Tidak Lulus'
        ? 'Tidak Lulus'
        : finalScore >= rb.passingScore && (globalRating === 'Lulus' || globalRating === 'Superior')
        ? 'Lulus'
        : finalScore >= Math.max(0, rb.passingScore - 10)
        ? 'Remedial'
        : 'Tidak Lulus';
    const assessedAt = new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString();

    insertAssessmentStmt.run(
      uid('asm'),
      rb.examId,
      sem1Id,
      rot1Id,
      rb.id,
      studentData[studentIdx].id,
      dosenData[examinerIdx].id,
      JSON.stringify(itemScores),
      raw,
      maxRaw,
      finalScore,
      globalRating,
      passStatus,
      feedback,
      Math.round(420 + ((rubricIdx * 45) % 160)),
      assessedAt
    );
  };

  recordSampleAssessment(
    0,
    0,
    0,
    0.95,
    'Superior',
    'Pemeriksaan MMT dan gradasi spastisitas MAS sangat sistematis serta penetapan target ICF tepat.',
    48
  );
  recordSampleAssessment(
    0,
    1,
    0,
    0.88,
    'Lulus',
    'Penempatan landmark goniometer akurat dan peresepan latihan quadriceps set jelas.',
    46
  );
  recordSampleAssessment(
    0,
    2,
    1,
    0.92,
    'Superior',
    'Pemilihan Solid AFO dan pengukuran tinggi kruk sangat aman.',
    44
  );
  recordSampleAssessment(
    0,
    3,
    1,
    0.86,
    'Lulus',
    'Skrining red flags kauda ekuina lengkap dan edukasi ergonomi sangat komunikatif.',
    42
  );

  recordSampleAssessment(
    1,
    0,
    0,
    0.82,
    'Lulus',
    'Pemeriksaan Barthel Index runtut, perlu memperlambat kecepatan saat uji fleksi pasif MAS.',
    40
  );
  recordSampleAssessment(
    1,
    1,
    0,
    0.8,
    'Lulus',
    'Look-Feel-Move baik dan edukasi proteksi sendi lutut terstruktur.',
    38
  );
  recordSampleAssessment(
    1,
    2,
    1,
    0.84,
    'Lulus',
    'Supervisi pola berjalan 3-point gait dari sisi lemah sudah sesuai SOP keselamatan.',
    36
  );
  recordSampleAssessment(
    1,
    3,
    1,
    0.78,
    'Lulus',
    'Uji Lasegue dilakukan dengan baik, lanjutkan teknik teach-back pada sesi akhir.',
    34
  );

  recordSampleAssessment(
    2,
    0,
    0,
    0.86,
    'Lulus',
    'Komunikasi empatik terhadap pasien stroke dan keluarga.',
    30
  );
  recordSampleAssessment(
    2,
    1,
    0,
    0.66,
    'Borderline',
    'Perlu melatih ketepatan landmark epikondilus lateral saat mengukur ROM fleksi lutut.',
    28
  );
  recordSampleAssessment(
    2,
    2,
    1,
    0.82,
    'Lulus',
    'Edukasi inspeksi kulit pasca pemasangan AFO baik.',
    26
  );

  recordSampleAssessment(
    3,
    0,
    0,
    0.58,
    'Tidak Lulus',
    'Terlewat membedakan derajat MAS dan belum menyingkirkan risiko disfagia.',
    20
  );
  recordSampleAssessment(
    3,
    1,
    0,
    0.68,
    'Borderline',
    'Perlu melengkapi skrining kontraindikasi modalitas diatermi.',
    18
  );

  recordSampleAssessment(
    4,
    0,
    0,
    0.9,
    'Superior',
    'Penguasaan pemeriksaan neurologis fungsional & ICF sangat baik.',
    12
  );

  return {
    seeded: true,
    message:
      'Data simulasi OSCE IKFR-UH (Semester, Rotasi IKFR, 2 Sesi Ujian, 6 Station IKFR-UH, 3 Dosen Sp.KFR, 6 Residen/Mahasiswa & 14 Nilai) berhasil dimuat.',
  };
}

/**
 * Automatically replaces the previous untouched generic Cardio sample dataset
 * with authentic IKFR-UH sample data if detected in SQLite on startup.
 */
export function upgradeLegacyCardioSeedIfNeeded(): void {
  const legacyExam = db
    .prepare(
      "SELECT id FROM osce_exams WHERE exam_name = 'OSCE Blok Kardiovaskular & Keterampilan Klinik Gelombang 1' LIMIT 1"
    )
    .get() as { id: string } | undefined;

  if (!legacyExam) return;

  const admin = db
    .prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
    .get() as { id: string } | undefined;

  const creatorId = admin?.id || 'system';
  seedSampleOsceData(creatorId, { forceReplaceDemo: true });
}
