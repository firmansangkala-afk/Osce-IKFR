import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import type { Assessment, StudentRecap, SystemSettings, UserAccount } from '../types/osce.ts';

export interface ExportFilterSummary {
  examLabel: string;
  semesterLabel: string;
  rotationLabel: string;
  stationLabel: string;
  examinerLabel: string;
  statusLabel: string;
  dateRangeLabel: string;
  searchLabel: string;
}

export function formatDateId(isoString: string | null | undefined): string {
  if (!isoString) return '-';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeId(isoString: string | null | undefined): string {
  if (!isoString) return '-';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export async function exportSingleQrCardPdf(
  user: UserAccount,
  settings: SystemSettings
): Promise<void> {
  if (!user.qrToken) return;
  const qrDataUrl = await QRCode.toDataURL(user.qrToken, {
    width: 360,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [148, 105] }); // A6 card

  doc.setFillColor(11, 45, 42);
  doc.rect(0, 0, 148, 24, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('KARTU AKSES LOGIN OSCE IKFR-UH', 10, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(204, 251, 241);
  doc.text(settings.institutionName, 10, 17.5, { maxWidth: 128 });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(user.fullName, 10, 38, { maxWidth: 82 });

  const roleText =
    user.role === 'admin' ? 'Administrator Sistem' : 'Dosen Penguji OSCE';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Peran: ${roleText}`, 10, 50);
  doc.text(`NIDN / ID: ${user.identifier}`, 10, 57);
  doc.text(`Username Manual: ${user.username}`, 10, 64);
  if (user.departmentOrCohort) {
    doc.text(user.departmentOrCohort, 10, 71, { maxWidth: 82 });
  }

  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 118, 110);
  doc.text(user.qrToken, 10, 86);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Pindai QR Code ini pada portal masuk OSCE MedScore.', 10, 94);

  doc.setDrawColor(226, 232, 240);
  doc.rect(96, 32, 42, 42);
  doc.addImage(qrDataUrl, 'PNG', 97.5, 33.5, 39, 39);

  doc.save(`Kartu_QR_IKFR_UH_${user.identifier}_${user.username}.pdf`);
}

export async function exportBatchQrCardsPdf(
  users: UserAccount[],
  settings: SystemSettings
): Promise<void> {
  const eligible = users.filter(
    (u) => (u.role === 'dosen' || u.role === 'admin') && u.qrEnabled && u.qrToken
  );
  if (eligible.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cardW = 88;
  const cardH = 54;
  const marginX = 13;
  const marginY = 24;
  const gapX = 8;
  const gapY = 8;

  const drawHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`Kartu Akses QR Code OSCE IKFR-UH (${eligible.length} Terpilih)`, 13, 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`${settings.institutionName} · Dicetak ${formatDateTimeId(new Date().toISOString())}`, 13, 18);
  };

  drawHeader();

  for (let i = 0; i < eligible.length; i++) {
    const slot = i % 8;
    if (i > 0 && slot === 0) {
      doc.addPage();
      drawHeader();
    }
    const col = slot % 2;
    const row = Math.floor(slot / 2);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);

    const u = eligible[i];
    const qrUrl = await QRCode.toDataURL(u.qrToken!, {
      width: 240,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');

    doc.setFillColor(15, 118, 110);
    doc.rect(x, y, cardW, 10, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(
      u.role === 'admin' ? 'ADMINISTRATOR OSCE' : 'DOSEN PENGUJI OSCE',
      x + 4,
      y + 6.5
    );

    doc.addImage(qrUrl, 'PNG', x + cardW - 34, y + 13, 30, 30);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(u.fullName, x + 4, y + 18, { maxWidth: 48 });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`ID: ${u.identifier}`, x + 4, y + 30);
    doc.text(`User: ${u.username}`, x + 4, y + 35);
    if (u.departmentOrCohort) {
      doc.text(u.departmentOrCohort, x + 4, y + 40, { maxWidth: 48 });
    }

    doc.setFont('courier', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(15, 118, 110);
    doc.text(u.qrToken!, x + 4, y + 50);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  doc.save(`Kartu_QR_IKFR_UH_${eligible.length}_Penguji_${stamp}.pdf`);
}

export function exportAssessmentsToExcel(
  assessments: Assessment[],
  recaps: StudentRecap[],
  filters: ExportFilterSummary,
  settings: SystemSettings
): void {
  const wb = XLSX.utils.book_new();

  const detailRows = assessments.map((a, idx) => ({
    No: idx + 1,
    Tanggal: formatDateTimeId(a.assessedAt),
    'Nama Ujian OSCE': a.examName || '-',
    Semester: a.semesterName || '-',
    Rotasi: a.rotationName || '-',
    'Station Ke': a.stationNumber ?? '-',
    'Nama Station': a.stationName || '-',
    'Bidang Klinis': a.clinicalDomain || '-',
    NIM: a.studentIdentifier || '-',
    'Nama Mahasiswa': a.studentName || '-',
    Kelompok: a.studentCohort || '-',
    'Dosen Penguji': a.examinerName || '-',
    'Skor Mentah': `${a.rawScore} / ${a.maxRawScore}`,
    'Nilai Akhir (0-100)': Number(a.finalScore.toFixed(1)),
    'Batas Lulus': a.passingScore ?? 70,
    'Global Rating': a.globalRating,
    Status: a.passStatus,
    'Catatan Penguji': a.feedback || '-',
  }));

  const wsDetail = XLSX.utils.json_to_sheet(
    detailRows.length > 0
      ? detailRows
      : [{ Info: 'Tidak ada data penilaian yang sesuai dengan kriteria filter.' }]
  );
  wsDetail['!cols'] = [
    { wch: 5 },
    { wch: 18 },
    { wch: 32 },
    { wch: 24 },
    { wch: 28 },
    { wch: 10 },
    { wch: 28 },
    { wch: 20 },
    { wch: 15 },
    { wch: 28 },
    { wch: 22 },
    { wch: 28 },
    { wch: 14 },
    { wch: 18 },
    { wch: 12 },
    { wch: 15 },
    { wch: 14 },
    { wch: 38 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetail, 'Daftar Nilai Station');

  const recapRows = recaps.map((r, idx) => {
    const base: Record<string, string | number> = {
      No: idx + 1,
      'Nama Ujian': r.examName,
      Semester: r.semesterName,
      Rotasi: r.rotationName,
      NIM: r.identifier,
      'Nama Mahasiswa': r.fullName,
      'Angkatan / Kelompok': r.cohort,
      'Station Selesai': `${r.completedStations} / ${r.totalStations}`,
      'Station Lulus': r.passedStations,
      'Rata-Rata Nilai OSCE': Number(r.averageScore.toFixed(1)),
      'Status Kelulusan': r.overallStatus,
    };
    r.stationScores.forEach((st) => {
      base[`Station ${st.stationNumber}: ${st.stationName}`] =
        st.finalScore !== null ? Number(st.finalScore.toFixed(1)) : '-';
    });
    return base;
  });

  const wsRecap = XLSX.utils.json_to_sheet(
    recapRows.length > 0
      ? recapRows
      : [{ Info: 'Tidak ada data rekapitulasi yang sesuai.' }]
  );
  XLSX.utils.book_append_sheet(wb, wsRecap, 'Rekapitulasi Mahasiswa');

  const metaRows = [
    { Keterangan: 'Institusi', Nilai: settings.institutionName },
    { Keterangan: 'Unit Pengelola', Nilai: settings.facultyName },
    { Keterangan: 'Waktu Ekspor', Nilai: formatDateTimeId(new Date().toISOString()) },
    { Keterangan: 'Filter Ujian OSCE', Nilai: filters.examLabel },
    { Keterangan: 'Filter Semester', Nilai: filters.semesterLabel },
    { Keterangan: 'Filter Rotasi', Nilai: filters.rotationLabel },
    { Keterangan: 'Filter Station', Nilai: filters.stationLabel },
    { Keterangan: 'Filter Penguji', Nilai: filters.examinerLabel },
    { Keterangan: 'Filter Status', Nilai: filters.statusLabel },
    { Keterangan: 'Rentang Tanggal', Nilai: filters.dateRangeLabel },
    { Keterangan: 'Kata Kunci', Nilai: filters.searchLabel || '-' },
  ];
  const wsMeta = XLSX.utils.json_to_sheet(metaRows);
  wsMeta['!cols'] = [{ wch: 24 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsMeta, 'Kriteria Laporan');

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Laporan_OSCE_IKFR_UH_${stamp}.xlsx`);
}

export function exportAssessmentsToPdf(
  mode: 'detail' | 'recap',
  assessments: Assessment[],
  recaps: StudentRecap[],
  filters: ExportFilterSummary,
  settings: SystemSettings
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(settings.institutionName, 14, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${settings.facultyName} — ${
      mode === 'detail'
        ? 'Berita Acara & Daftar Nilai Ujian OSCE'
        : 'Rekapitulasi Nilai OSCE per Mahasiswa'
    }`,
    14,
    21
  );

  doc.setDrawColor(203, 213, 225);
  doc.line(14, 24, 283, 24);

  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const filterLine1 = `Ujian: ${filters.examLabel}   |   Semester: ${filters.semesterLabel}   |   Rotasi: ${filters.rotationLabel}`;
  const filterLine2 = `Station: ${filters.stationLabel}   |   Penguji: ${filters.examinerLabel}   |   Status: ${filters.statusLabel}   |   Dicetak: ${formatDateTimeId(new Date().toISOString())}`;
  doc.text(filterLine1, 14, 29.5);
  doc.text(filterLine2, 14, 34.5);

  if (mode === 'detail') {
    const passCount = assessments.filter((a) => a.passStatus === 'Lulus').length;
    const avg =
      assessments.length > 0
        ? (assessments.reduce((s, a) => s + a.finalScore, 0) / assessments.length).toFixed(1)
        : '0.0';
    doc.text(
      `Total Penilaian: ${assessments.length}   |   Lulus: ${passCount}   |   Rata-Rata Skor: ${avg}`,
      14,
      39.5
    );

    autoTable(doc, {
      startY: 43,
      head: [
        [
          'No',
          'Tanggal',
          'NIM',
          'Nama Mahasiswa',
          'Station',
          'Penguji',
          'Nilai',
          'Global Rating',
          'Status',
        ],
      ],
      body: assessments.map((a, idx) => [
        String(idx + 1),
        formatDateId(a.assessedAt),
        a.studentIdentifier || '-',
        a.studentName || '-',
        `St. ${a.stationNumber}: ${a.stationName || '-'}`,
        a.examinerName || '-',
        a.finalScore.toFixed(1),
        a.globalRating,
        a.passStatus,
      ]),
      styles: { fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        6: { halign: 'right', cellWidth: 16, fontStyle: 'bold' },
        7: { cellWidth: 26 },
        8: { cellWidth: 24 },
      },
    });
  } else {
    const avgAll =
      recaps.length > 0
        ? (recaps.reduce((s, r) => s + r.averageScore, 0) / recaps.length).toFixed(1)
        : '0.0';
    const lulusAll = recaps.filter((r) => r.overallStatus === 'Lulus').length;
    doc.text(
      `Total Mahasiswa: ${recaps.length}   |   Lulus Penuh: ${lulusAll}   |   Rata-Rata Angkatan: ${avgAll}`,
      14,
      39.5
    );

    autoTable(doc, {
      startY: 43,
      head: [
        [
          'No',
          'NIM',
          'Nama Mahasiswa',
          'Ujian OSCE',
          'Station Selesai',
          'Station Lulus',
          'Rata-Rata',
          'Status Akhir',
        ],
      ],
      body: recaps.map((r, idx) => [
        String(idx + 1),
        r.identifier,
        r.fullName,
        r.examName,
        `${r.completedStations} / ${r.totalStations}`,
        String(r.passedStations),
        r.averageScore.toFixed(1),
        r.overallStatus,
      ]),
      styles: { fontSize: 8.2, cellPadding: 2.4, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        4: { halign: 'center', cellWidth: 24 },
        5: { halign: 'center', cellWidth: 22 },
        6: { halign: 'right', cellWidth: 22, fontStyle: 'bold' },
        7: { cellWidth: 28 },
      },
    });
  }

  const finalY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 150) + 12;
  if (finalY < 185) {
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Disahkan oleh Koordinator OSCE Departemen IKFR-UH,', 195, finalY);
    doc.text('______________________________', 195, finalY + 16);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  doc.save(`Laporan_OSCE_IKFR_UH_${mode === 'detail' ? 'Nilai' : 'Rekapitulasi'}_${stamp}.pdf`);
}
