-- Delete an owned archived class atomically without granting table-wide DELETE.
create or replace function public.delete_archived_class(p_course_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  perform 1 from public.courses c
    join public.users u on u.user_id = c.faculty_id
    where c.course_id::text = p_course_id
      and lower(u.email) = lower(auth.jwt()->>'email')
      and c.archived is true
    for update of c;
  if not found then
    raise exception 'Archived class not found or not owned by you' using errcode = '42501';
  end if;
  delete from public.attendance_logs l using public.class_sessions s
    where l.session_id = s.session_id and s.course_id::text = p_course_id;
  delete from public.class_sessions where course_id::text = p_course_id;
  delete from public.course_enrollments where course_id::text = p_course_id;
  delete from public.courses where course_id::text = p_course_id;
end;
$$;
revoke all on function public.delete_archived_class(text) from public, anon;
grant execute on function public.delete_archived_class(text) to authenticated;