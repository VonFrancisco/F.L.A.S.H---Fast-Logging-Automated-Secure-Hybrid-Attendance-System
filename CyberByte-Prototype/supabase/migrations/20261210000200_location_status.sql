alter table public.attendance_logs
  add column if not exists location_status text;

alter table public.attendance_logs
  add constraint attendance_logs_location_status_check
  check (location_status is null or location_status in ('Onsite', 'Near the campus = Online', 'Online', 'Location unavailable'));
