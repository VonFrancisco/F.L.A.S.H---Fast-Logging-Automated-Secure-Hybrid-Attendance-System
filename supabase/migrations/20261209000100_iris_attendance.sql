create schema if not exists iris_private;
revoke all on schema iris_private from public, anon, authenticated;

create table iris_private.request_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_start timestamptz not null,
  last_request timestamptz not null,
  request_count integer not null
);

create function public.iris_attendance_context(p_as_of date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  caller_email text := lower(auth.jwt()->>'email');
  today date := (now() at time zone 'Asia/Manila')::date;
  end_date date := coalesce(p_as_of, today);
  start_date date := (date_trunc('month', end_date::timestamp) - interval '5 months')::date;
  requested_at timestamptz := clock_timestamp();
  minimum_group integer := 10;
  absence_threshold numeric := 10;
  tardiness_threshold numeric := 10;
  result jsonb;
begin
  if caller is null or caller_email is null or caller_email not like '%@apc.edu.ph'
    or not exists (
      select 1 from public.users u
      where u.email = caller_email and lower(btrim(u.role::text)) = 'director'
    )
  then
    raise sqlstate 'PT403' using message = 'Director access is required.';
  end if;

  if end_date > today or end_date < today - 365 then
    raise sqlstate 'PT400' using message = 'Choose a date within the past year.';
  end if;

  insert into iris_private.request_limits as limits (user_id, window_start, last_request, request_count)
  values (caller, requested_at, requested_at, 1)
  on conflict (user_id) do update
  set window_start = case when limits.window_start <= requested_at - interval '1 hour'
        then requested_at else limits.window_start end,
      last_request = requested_at,
      request_count = case when limits.window_start <= requested_at - interval '1 hour'
        then 1 else limits.request_count + 1 end
  where limits.last_request <= requested_at - interval '5 seconds'
    and (limits.request_count < 20 or limits.window_start <= requested_at - interval '1 hour');

  if not found then
    raise sqlstate 'PT429' using message = 'I.R.I.S. request limit reached. Wait before trying again.';
  end if;

  with completed as (
    select s.session_id, s.course_id, (s.started_at at time zone 'Asia/Manila')::date as day
    from public.class_sessions s
    where s.is_active is false
      and s.started_at >= (start_date::timestamp at time zone 'Asia/Manila')
      and s.started_at < ((end_date + 1)::timestamp at time zone 'Asia/Manila')
  ),
  latest as (
    select distinct on (s.session_id, l.student_id)
      s.session_id, s.course_id, s.day, l.student_id, lower(btrim(l.status::text)) as status
    from completed s
    join public.attendance_logs l on l.session_id = s.session_id
    where l.student_id is not null
    order by s.session_id, l.student_id, l.scanned_at desc nulls last, l.attendance_id desc
  ),
  recorded as (
    select * from latest where status in ('present', 'late', 'absent')
  ),
  series as (
    select bucket.grain, bucket.period,
      count(*) as marks, count(distinct session_id) as sessions,
      round(100.0 * count(*) filter (where status in ('present', 'late')) / count(*), 1) as attendance,
      round(100.0 * count(*) filter (where status = 'absent') / count(*), 1) as absence,
      round(100.0 * count(*) filter (where status = 'late') / count(*), 1) as tardiness
    from recorded
    cross join lateral (values
      ('day', day),
      ('week', date_trunc('week', day::timestamp)::date),
      ('month', date_trunc('month', day::timestamp)::date),
      ('overall', start_date)
    ) as bucket(grain, period)
    where (bucket.grain <> 'day' or day >= end_date - 13)
      and (bucket.grain <> 'week' or bucket.period >= date_trunc('week', end_date::timestamp)::date - 77)
    group by bucket.grain, bucket.period
    having count(distinct student_id) >= minimum_group
  ),
  grouped as (
    select r.*, coalesce(section.label, c.course_id::text) as group_key,
      case when section.label is null then 'course' else 'section' end as group_type,
      coalesce(section.label, nullif(concat_ws(' · ', nullif(c.course_code::text, ''), nullif(c.course_name::text, '')), ''),
        'Unnamed course') as label
    from recorded r
    join public.courses c on c.course_id = r.course_id
    left join public.shs_students student on student.student_id = r.student_id
    cross join lateral (
      select coalesce(
        nullif(btrim(to_jsonb(student)->>'section_name'), ''),
        nullif(btrim(to_jsonb(student)->>'section'), ''),
        nullif(btrim(to_jsonb(student)->>'section_code'), ''),
        nullif(btrim(to_jsonb(student)->>'section_id'), ''),
        nullif(btrim(to_jsonb(c)->>'section_name'), ''),
        nullif(btrim(to_jsonb(c)->>'section'), ''),
        nullif(btrim(to_jsonb(c)->>'section_code'), ''),
        nullif(btrim(to_jsonb(c)->>'section_id'), '')
      ) as label
    ) section
  ),
  group_series as (
    select group_type, group_key, min(label) as label,
      grouping(date_trunc('week', day::timestamp)) = 1 as is_total,
      count(*) as marks, count(distinct session_id) as sessions,
      100.0 * count(*) filter (where status = 'absent') / count(*) as absence,
      100.0 * count(*) filter (where status = 'late') / count(*) as tardiness
    from grouped
    group by grouping sets (
      (group_type, group_key),
      (group_type, group_key, date_trunc('week', day::timestamp))
    )
    having count(distinct student_id) >= minimum_group
  ),
  outcomes as (
    select group_type, group_key,
      count(*) filter (where absence >= absence_threshold) as high_absence_weeks,
      count(*) filter (where tardiness >= tardiness_threshold) as high_tardiness_weeks
    from group_series
    where not is_total
    group by group_type, group_key
  ),
  priority_groups as (
    select g.group_type, g.label, g.marks, g.sessions,
      round(g.absence, 1) as absence, round(g.tardiness, 1) as tardiness,
      g.absence >= absence_threshold as high_absence,
      g.tardiness >= tardiness_threshold as high_tardiness,
      coalesce(o.high_absence_weeks, 0) as high_absence_weeks,
      coalesce(o.high_tardiness_weeks, 0) as high_tardiness_weeks
    from group_series g
    left join outcomes o using (group_type, group_key)
    where g.is_total and (
      g.absence >= absence_threshold or g.tardiness >= tardiness_threshold
      or o.high_absence_weeks >= 2 or o.high_tardiness_weeks >= 2
    )
    order by (g.group_type = 'section') desc,
      greatest(o.high_absence_weeks, o.high_tardiness_weeks) desc nulls last,
      greatest(g.absence, g.tardiness) desc, g.group_key
    limit 20
  )
  select jsonb_build_object(
    'start', start_date, 'end', end_date,
    'minimum_group', minimum_group,
    'absence_threshold', absence_threshold, 'tardiness_threshold', tardiness_threshold,
    'overall', (select to_jsonb(s) - 'grain' - 'period' from series s where grain = 'overall'),
    'daily', coalesce((select jsonb_agg(to_jsonb(s) - 'grain' order by period) from series s where grain = 'day'), '[]'::jsonb),
    'weekly', coalesce((select jsonb_agg(to_jsonb(s) - 'grain' order by period) from series s where grain = 'week'), '[]'::jsonb),
    'monthly', coalesce((select jsonb_agg(to_jsonb(s) - 'grain' order by period) from series s where grain = 'month'), '[]'::jsonb),
    'groups', coalesce((select jsonb_agg(g order by (g.group_type = 'section') desc,
      greatest(g.high_absence_weeks, g.high_tardiness_weeks) desc,
      greatest(g.absence, g.tardiness) desc, g.label) from priority_groups g), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

revoke all on function public.iris_attendance_context(date) from public, anon, authenticated;
grant execute on function public.iris_attendance_context(date) to authenticated;
