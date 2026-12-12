-- Fitur "digantikan rekan" (shift_cover) menyimpan permintaan dengan leave_type = 'pengganti_shift',
-- tetapi CHECK lama tidak mengizinkannya sehingga insert gagal (500) saat izin/sakit/cuti memilih pengganti.
ALTER TABLE public.attendance_leave_requests DROP CONSTRAINT IF EXISTS attendance_leave_requests_leave_type_check;
ALTER TABLE public.attendance_leave_requests ADD CONSTRAINT attendance_leave_requests_leave_type_check
  CHECK (leave_type = ANY (ARRAY['izin','cuti','sakit','other','koreksi_absen','tukar_shift','pengganti_shift']));
