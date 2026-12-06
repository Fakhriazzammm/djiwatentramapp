-- Jadwal 10-31 Des 2026 dengan SATU SHIFT PENUH (09:30-20:30) untuk barista, chef, dan staff.
-- Shift baru "Shift Penuh" dibuat dan berlaku otomatis 10 Des 2026 00:00 WIB lewat pg_cron,
-- menggantikan konfigurasi plan3 (PAGI/SORE/MIDDLE) untuk rentang tanggal yang sama.
-- Idempotent: bila baris 'planfull_%' sudah ada, seluruh migrasi tidak melakukan apa-apa.
-- Notifikasi jadwal (trg_schedule_notify) dimatikan sementara agar rencana tidak bocor sebelum briefing.
-- Baris coveredBy/coverFor (tukar shift) tidak dihapus.

do $mig$
declare
  v_users text[] := array[
'user_436e7682628c4449bbe640ff', 'jx7egsw30v0bnmzbjapq5419gs84s09n', 'user_09cff706b41e452fb2fbe4be', 'user_b97fe18e60aa400584fe47c6', 'user_16506842a7b84d2db54f1fd6', 'jx77d91jdaf9s1em0wet0qg6qx84scc2', 'user_6f4e90341d384923bc422b31', 'jx7csbf10z2vq961j2hfy4mtt184rx6m', 'user_9f4884d27b5646dba561c9c1', 'jx74m7n5gqzt6cpf6ch40v4gp184sxw3'
  ];
begin
  if exists (select 1 from pos.attendance_schedules where source_id like 'planfull\_%') then
    raise notice 'planfull sudah diterapkan, dilewati';
    return;
  end if;
  if (select count(*) from public.yumi_users where source_id = any(v_users)) < 10 then
    raise notice 'karyawan tidak lengkap (bukan DB produksi), dilewati';
    return;
  end if;

  execute 'create table if not exists pos.attendance_schedules_backup_20261206_full as select * from pos.attendance_schedules where date between ''2026-12-10'' and ''2026-12-31''';
  execute 'create table if not exists pos.site_settings_shift_backup_20261206_full as select source_id, raw->''shiftSettings'' shift_settings, raw->''openingTime'' opening, raw->''closingTime'' closing, now() at time zone ''utc'' saved_at from pos.site_settings';

  alter table pos.attendance_schedules disable trigger trg_schedule_notify;

  delete from pos.attendance_schedules
   where date between '2026-12-10' and '2026-12-31'
     and user_id = any(v_users)
     and not (coalesce(raw, '{}'::jsonb) ? 'coveredBy' or coalesce(raw, '{}'::jsonb) ? 'coverFor');

  insert into pos.attendance_schedules (source_id,user_id,date,shift_name,start_time,end_time,status,note,raw)
  select v.source_id, v.user_id, v.date::date, v.shift_name, v.start_time::time, v.end_time::time, v.status,
         'Jadwal 1 shift penuh 09:30-20:30 (mulai 10 Des 2026)',
         '{"source":"schedule_fullshift","applied":"2026-12-06"}'::jsonb
    from (values
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-10','user_436e7682628c4449bbe640ff','2026-12-10','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-10','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-10','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-10','user_09cff706b41e452fb2fbe4be','2026-12-10','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-10','user_b97fe18e60aa400584fe47c6','2026-12-10','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-10','user_16506842a7b84d2db54f1fd6','2026-12-10','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-10','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-10','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-10','user_6f4e90341d384923bc422b31','2026-12-10','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-10','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-10','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-10','user_9f4884d27b5646dba561c9c1','2026-12-10','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-10','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-10','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-11','user_436e7682628c4449bbe640ff','2026-12-11','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-11','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-11','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-11','user_09cff706b41e452fb2fbe4be','2026-12-11','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-11','user_b97fe18e60aa400584fe47c6','2026-12-11','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-11','user_16506842a7b84d2db54f1fd6','2026-12-11','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-11','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-11','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-11','user_6f4e90341d384923bc422b31','2026-12-11','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-11','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-11','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-11','user_9f4884d27b5646dba561c9c1','2026-12-11','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-11','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-11','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-12','user_436e7682628c4449bbe640ff','2026-12-12','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-12','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-12','user_09cff706b41e452fb2fbe4be','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-12','user_b97fe18e60aa400584fe47c6','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-12','user_16506842a7b84d2db54f1fd6','2026-12-12','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-12','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-12','user_6f4e90341d384923bc422b31','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-12','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-12','user_9f4884d27b5646dba561c9c1','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-12','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-12','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-13','user_436e7682628c4449bbe640ff','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-13','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-13','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-13','user_09cff706b41e452fb2fbe4be','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-13','user_b97fe18e60aa400584fe47c6','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-13','user_16506842a7b84d2db54f1fd6','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-13','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-13','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-13','user_6f4e90341d384923bc422b31','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-13','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-13','user_9f4884d27b5646dba561c9c1','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-13','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-13','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-14','user_436e7682628c4449bbe640ff','2026-12-14','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-14','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-14','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-14','user_09cff706b41e452fb2fbe4be','2026-12-14','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-14','user_b97fe18e60aa400584fe47c6','2026-12-14','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-14','user_16506842a7b84d2db54f1fd6','2026-12-14','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-14','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-14','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-14','user_6f4e90341d384923bc422b31','2026-12-14','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-14','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-14','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-14','user_9f4884d27b5646dba561c9c1','2026-12-14','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-14','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-14','OFF',NULL,NULL,'off'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-15','user_436e7682628c4449bbe640ff','2026-12-15','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-15','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-15','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-15','user_09cff706b41e452fb2fbe4be','2026-12-15','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-15','user_b97fe18e60aa400584fe47c6','2026-12-15','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-15','user_16506842a7b84d2db54f1fd6','2026-12-15','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-15','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-15','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-15','user_6f4e90341d384923bc422b31','2026-12-15','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-15','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-15','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-15','user_9f4884d27b5646dba561c9c1','2026-12-15','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-15','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-15','OFF',NULL,NULL,'off'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-16','user_436e7682628c4449bbe640ff','2026-12-16','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-16','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-16','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-16','user_09cff706b41e452fb2fbe4be','2026-12-16','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-16','user_b97fe18e60aa400584fe47c6','2026-12-16','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-16','user_16506842a7b84d2db54f1fd6','2026-12-16','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-16','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-16','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-16','user_6f4e90341d384923bc422b31','2026-12-16','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-16','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-16','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-16','user_9f4884d27b5646dba561c9c1','2026-12-16','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-16','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-16','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-17','user_436e7682628c4449bbe640ff','2026-12-17','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-17','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-17','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-17','user_09cff706b41e452fb2fbe4be','2026-12-17','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-17','user_b97fe18e60aa400584fe47c6','2026-12-17','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-17','user_16506842a7b84d2db54f1fd6','2026-12-17','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-17','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-17','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-17','user_6f4e90341d384923bc422b31','2026-12-17','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-17','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-17','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-17','user_9f4884d27b5646dba561c9c1','2026-12-17','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-17','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-17','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-18','user_436e7682628c4449bbe640ff','2026-12-18','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-18','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-18','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-18','user_09cff706b41e452fb2fbe4be','2026-12-18','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-18','user_b97fe18e60aa400584fe47c6','2026-12-18','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-18','user_16506842a7b84d2db54f1fd6','2026-12-18','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-18','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-18','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-18','user_6f4e90341d384923bc422b31','2026-12-18','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-18','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-18','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-18','user_9f4884d27b5646dba561c9c1','2026-12-18','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-18','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-18','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-19','user_436e7682628c4449bbe640ff','2026-12-19','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-19','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-19','user_09cff706b41e452fb2fbe4be','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-19','user_b97fe18e60aa400584fe47c6','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-19','user_16506842a7b84d2db54f1fd6','2026-12-19','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-19','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-19','user_6f4e90341d384923bc422b31','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-19','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-19','user_9f4884d27b5646dba561c9c1','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-19','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-19','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-20','user_436e7682628c4449bbe640ff','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-20','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-20','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-20','user_09cff706b41e452fb2fbe4be','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-20','user_b97fe18e60aa400584fe47c6','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-20','user_16506842a7b84d2db54f1fd6','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-20','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-20','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-20','user_6f4e90341d384923bc422b31','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-20','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-20','user_9f4884d27b5646dba561c9c1','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-20','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-20','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-21','user_436e7682628c4449bbe640ff','2026-12-21','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-21','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-21','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-21','user_09cff706b41e452fb2fbe4be','2026-12-21','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-21','user_b97fe18e60aa400584fe47c6','2026-12-21','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-21','user_16506842a7b84d2db54f1fd6','2026-12-21','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-21','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-21','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-21','user_6f4e90341d384923bc422b31','2026-12-21','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-21','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-21','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-21','user_9f4884d27b5646dba561c9c1','2026-12-21','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-21','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-21','OFF',NULL,NULL,'off'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-22','user_436e7682628c4449bbe640ff','2026-12-22','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-22','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-22','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-22','user_09cff706b41e452fb2fbe4be','2026-12-22','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-22','user_b97fe18e60aa400584fe47c6','2026-12-22','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-22','user_16506842a7b84d2db54f1fd6','2026-12-22','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-22','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-22','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-22','user_6f4e90341d384923bc422b31','2026-12-22','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-22','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-22','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-22','user_9f4884d27b5646dba561c9c1','2026-12-22','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-22','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-22','OFF',NULL,NULL,'off'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-23','user_436e7682628c4449bbe640ff','2026-12-23','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-23','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-23','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-23','user_09cff706b41e452fb2fbe4be','2026-12-23','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-23','user_b97fe18e60aa400584fe47c6','2026-12-23','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-23','user_16506842a7b84d2db54f1fd6','2026-12-23','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-23','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-23','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-23','user_6f4e90341d384923bc422b31','2026-12-23','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-23','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-23','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-23','user_9f4884d27b5646dba561c9c1','2026-12-23','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-23','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-23','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-24','user_436e7682628c4449bbe640ff','2026-12-24','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-24','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-24','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-24','user_09cff706b41e452fb2fbe4be','2026-12-24','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-24','user_b97fe18e60aa400584fe47c6','2026-12-24','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-24','user_16506842a7b84d2db54f1fd6','2026-12-24','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-24','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-24','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-24','user_6f4e90341d384923bc422b31','2026-12-24','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-24','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-24','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-24','user_9f4884d27b5646dba561c9c1','2026-12-24','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-24','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-24','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-25','user_436e7682628c4449bbe640ff','2026-12-25','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-25','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-25','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-25','user_09cff706b41e452fb2fbe4be','2026-12-25','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-25','user_b97fe18e60aa400584fe47c6','2026-12-25','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-25','user_16506842a7b84d2db54f1fd6','2026-12-25','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-25','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-25','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-25','user_6f4e90341d384923bc422b31','2026-12-25','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-25','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-25','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-25','user_9f4884d27b5646dba561c9c1','2026-12-25','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-25','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-25','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-26','user_436e7682628c4449bbe640ff','2026-12-26','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-26','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-26','user_09cff706b41e452fb2fbe4be','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-26','user_b97fe18e60aa400584fe47c6','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-26','user_16506842a7b84d2db54f1fd6','2026-12-26','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-26','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-26','user_6f4e90341d384923bc422b31','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-26','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-26','user_9f4884d27b5646dba561c9c1','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-26','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-26','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-27','user_436e7682628c4449bbe640ff','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-27','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-27','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-27','user_09cff706b41e452fb2fbe4be','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-27','user_b97fe18e60aa400584fe47c6','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-27','user_16506842a7b84d2db54f1fd6','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-27','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-27','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-27','user_6f4e90341d384923bc422b31','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-27','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-27','user_9f4884d27b5646dba561c9c1','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-27','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-27','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-28','user_436e7682628c4449bbe640ff','2026-12-28','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-28','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-28','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-28','user_09cff706b41e452fb2fbe4be','2026-12-28','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-28','user_b97fe18e60aa400584fe47c6','2026-12-28','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-28','user_16506842a7b84d2db54f1fd6','2026-12-28','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-28','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-28','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-28','user_6f4e90341d384923bc422b31','2026-12-28','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-28','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-28','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-28','user_9f4884d27b5646dba561c9c1','2026-12-28','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-28','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-28','OFF',NULL,NULL,'off'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-29','user_436e7682628c4449bbe640ff','2026-12-29','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-29','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-29','OFF',NULL,NULL,'off'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-29','user_09cff706b41e452fb2fbe4be','2026-12-29','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-29','user_b97fe18e60aa400584fe47c6','2026-12-29','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-29','user_16506842a7b84d2db54f1fd6','2026-12-29','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-29','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-29','OFF',NULL,NULL,'off'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-29','user_6f4e90341d384923bc422b31','2026-12-29','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-29','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-29','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-29','user_9f4884d27b5646dba561c9c1','2026-12-29','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-29','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-29','OFF',NULL,NULL,'off'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-30','user_436e7682628c4449bbe640ff','2026-12-30','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-30','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-30','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-30','user_09cff706b41e452fb2fbe4be','2026-12-30','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-30','user_b97fe18e60aa400584fe47c6','2026-12-30','OFF',NULL,NULL,'off'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-30','user_16506842a7b84d2db54f1fd6','2026-12-30','PENUH','09:30','20:30','scheduled'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-30','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-30','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-30','user_6f4e90341d384923bc422b31','2026-12-30','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-30','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-30','OFF',NULL,NULL,'off'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-30','user_9f4884d27b5646dba561c9c1','2026-12-30','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-30','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-30','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_436e7682628c4449bbe640ff_2026-12-31','user_436e7682628c4449bbe640ff','2026-12-31','OFF',NULL,NULL,'off'),
    ('planfull_jx7egsw30v0bnmzbjapq5419gs84s09n_2026-12-31','jx7egsw30v0bnmzbjapq5419gs84s09n','2026-12-31','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_09cff706b41e452fb2fbe4be_2026-12-31','user_09cff706b41e452fb2fbe4be','2026-12-31','OFF',NULL,NULL,'off'),
    ('planfull_user_b97fe18e60aa400584fe47c6_2026-12-31','user_b97fe18e60aa400584fe47c6','2026-12-31','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_16506842a7b84d2db54f1fd6_2026-12-31','user_16506842a7b84d2db54f1fd6','2026-12-31','OFF',NULL,NULL,'off'),
    ('planfull_jx77d91jdaf9s1em0wet0qg6qx84scc2_2026-12-31','jx77d91jdaf9s1em0wet0qg6qx84scc2','2026-12-31','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_6f4e90341d384923bc422b31_2026-12-31','user_6f4e90341d384923bc422b31','2026-12-31','OFF',NULL,NULL,'off'),
    ('planfull_jx7csbf10z2vq961j2hfy4mtt184rx6m_2026-12-31','jx7csbf10z2vq961j2hfy4mtt184rx6m','2026-12-31','PENUH','09:30','20:30','scheduled'),
    ('planfull_user_9f4884d27b5646dba561c9c1_2026-12-31','user_9f4884d27b5646dba561c9c1','2026-12-31','OFF',NULL,NULL,'off'),
    ('planfull_jx74m7n5gqzt6cpf6ch40v4gp184sxw3_2026-12-31','jx74m7n5gqzt6cpf6ch40v4gp184sxw3','2026-12-31','PENUH','09:30','20:30','scheduled')
  ) as v(source_id,user_id,date,shift_name,start_time,end_time,status)
   where not exists (
     select 1 from pos.attendance_schedules p
      where p.user_id = v.user_id and p.date = v.date::date
        and (coalesce(p.raw, '{}'::jsonb) ? 'coveredBy' or coalesce(p.raw, '{}'::jsonb) ? 'coverFor')
   );

  alter table pos.attendance_schedules enable trigger trg_schedule_notify;

  -- Buang jadwal ulang plan3 supaya tidak menimpa konfigurasi ini pada 10 Des.
  if exists (select 1 from cron.job where jobname = 'plan3-shift-config-20261210') then
    perform cron.unschedule('plan3-shift-config-20261210');
  end if;

  -- Shift baru "Shift Penuh" + jam toko, berlaku otomatis 10 Des 2026 00:00 WIB (GMT 9 Des 17:00).
  if exists (select 1 from cron.job where jobname = 'fullshift-config-20261210') then
    perform cron.unschedule('fullshift-config-20261210');
  end if;
  perform cron.schedule('fullshift-config-20261210', '0 17 9 12 *', $job$
update pos.site_settings set raw = jsonb_set(jsonb_set(jsonb_set(jsonb_set(raw,
 '{shiftSettings,shiftSchedules}', '[{"name":"Shift Penuh","openTime":"09:30","closeTime":"20:30"}]'::jsonb),
 '{shiftSettings,predefinedShifts}', '["Shift Penuh"]'::jsonb),
 '{openingTime}', '"09:30"'::jsonb), '{closingTime}', '"20:30"'::jsonb);
update pos.attendance_schedules set start_time = '09:30', end_time = '20:30'
 where date >= '2026-12-10' and status <> 'off' and shift_name = 'PENUH';
select cron.unschedule('fullshift-config-20261210');
$job$);
end
$mig$;
