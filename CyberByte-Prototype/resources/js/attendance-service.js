// js/attendance-service.js
import { supabase } from './supabase.js';

// 1. Fetch user profile by institutional email (replaces hardcoded demo users)
export async function getUserSessionProfile(email) {
  const { data, error } = await supabase
    .from('users')
    .select('*, shs_students(*)')
    .eq('email', email.trim().toLowerCase())
    .single();

  if (error) {
    console.error('Error fetching user profile:', error.message);
    return null;
  }
  return data;
}

// 2. Get courses assigned to a Faculty member
export async function getFacultyCourses(facultyId) {
  const { data, error } = await supabase
    .from('courses')
    .select('*')
    .eq('faculty_id', facultyId);

  if (error) {
    console.error('Error fetching faculty courses:', error.message);
    return [];
  }
  return data;
}

// 3. Start a 30-minute class session (Faculty)
export async function startClassSession(courseId) {
  const { data: existing, error: existingErr } = await supabase
    .from('class_sessions')
    .select('*')
    .eq('course_id', courseId)
    .eq('is_active', true)
    .maybeSingle();

  if (existingErr) {
    console.error('Existing session check error:', existingErr);
    return { error: existingErr.message };
  }

  if (existing) {
    return { error: 'An active session already exists for this course.', session: existing };
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);
  const qrHash = `FLASH-${courseId.slice(0, 8)}-${crypto.randomUUID()}`;

  const { data, error } = await supabase
    .from('class_sessions')
    .insert([{
      course_id: courseId,
      qr_code_hash: qrHash,
      expiration_timer_minutes: 30,
      started_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      is_active: true
    }])
    .select()
    .single();

  if (error) {
    console.error('Start session error:', error);
    return { error: error.message };
  }
  return { session: data };
}

// 4. Student QR / ID check-in validation (Present vs Late)
export async function submitStudentCheckin({ qrHash, studentId, mode = 'QR', lat = null, lng = null }) {
  const { data: session, error: sessErr } = await supabase
    .from('class_sessions')
    .select('*')
    .eq('qr_code_hash', qrHash)
    .eq('is_active', true)
    .single();

  if (sessErr || !session) {
    console.error('Session lookup error:', sessErr);
    return { error: 'Invalid or inactive QR code.' };
  }

  const now = new Date();
  if (now > new Date(session.expires_at)) {
    return { error: 'This session QR code has expired.' };
  }

  const { data: enrollment, error: enrollErr } = await supabase
    .from('course_enrollments')
    .select('enrollment_id')
    .eq('course_id', session.course_id)
    .eq('student_id', studentId)
    .maybeSingle();

  if (enrollErr) {
    console.error('Enrollment check error:', enrollErr);
    return { error: enrollErr.message };
  }

  if (!enrollment) {
    return { error: 'Student is not enrolled in this course.' };
  }

  const { data: rule, error: ruleErr } = await supabase
    .from('attendance_rules')
    .select('grace_period_minutes')
    .eq('course_id', session.course_id)
    .maybeSingle();

  if (ruleErr) {
    console.warn('Attendance rule lookup warning:', ruleErr.message);
  }

  const graceMins = rule?.grace_period_minutes ?? 15;
  const minutesElapsed = (now - new Date(session.started_at)) / 60000;
  const status = minutesElapsed <= graceMins ? 'Present' : 'Late';

  const { data: log, error: logErr } = await supabase
    .from('attendance_logs')
    .insert([{
      session_id: session.session_id,
      student_id: studentId,
      status,
      mode,
      latitude: lat,
      longitude: lng,
      scanned_at: now.toISOString(),
      synced_at: now.toISOString()
    }])
    .select()
    .single();

  if (logErr) {
    if (logErr.code === '23505') return { error: 'You have already checked in for this session.' };
    console.error('Check-in insert error:', logErr);
    return { error: logErr.message };
  }

  return { log, status };
}

// 5. Close session & auto-mark non-scanned enrolled students as Absent
export async function closeClassSession(sessionId, autoMode = 'QR') {
  const now = new Date().toISOString();

  const { data: session, error: closeErr } = await supabase
    .from('class_sessions')
    .update({ is_active: false, closed_at: now })
    .eq('session_id', sessionId)
    .select()
    .single();

  if (closeErr) {
    console.error('Close session error:', closeErr);
    return { error: closeErr.message };
  }

  const { data: enrolled, error: enrollErr } = await supabase
    .from('course_enrollments')
    .select('student_id')
    .eq('course_id', session.course_id);

  if (enrollErr) {
    console.error('Enrolled fetch error during close:', enrollErr);
  }

  const { data: existingLogs, error: logsErr } = await supabase
    .from('attendance_logs')
    .select('student_id')
    .eq('session_id', sessionId);

  if (logsErr) {
    console.error('Existing logs fetch error during close:', logsErr);
  }

  const loggedIds = new Set((existingLogs || []).map(l => l.student_id));
  const absentRows = (enrolled || [])
    .filter(e => !loggedIds.has(e.student_id))
    .map(e => ({
      session_id: sessionId,
      student_id: e.student_id,
      status: 'Absent',
      mode: autoMode,
      scanned_at: now,
      synced_at: now
    }));

  if (absentRows.length > 0) {
    const { error: absErr } = await supabase.from('attendance_logs').insert(absentRows);
    if (absErr) {
      console.error('Auto-absent insert error:', absErr);
    }
  }

  return { session, autoAbsentCount: absentRows.length };
}

// 6. Director Executive Portal KPI summary
export async function getDirectorOverviewStats() {
  const [{ data: logs, error: logsErr }, { count: activeSessions, error: sessErr }] = await Promise.all([
    supabase.from('attendance_logs').select('status'),
    supabase.from('class_sessions').select('*', { count: 'exact', head: true }).eq('is_active', true)
  ]);

  if (logsErr || sessErr) {
    console.error('Director stats error:', { logsErr, sessErr });
  }

  const total = logs?.length || 0;
  const presentOrLate = logs?.filter(l => l.status === 'Present' || l.status === 'Late').length || 0;
  const late = logs?.filter(l => l.status === 'Late').length || 0;

  return {
    overallAttendanceRate: total ? ((presentOrLate / total) * 100).toFixed(1) : '0.0',
    tardinessRate: total ? ((late / total) * 100).toFixed(1) : '0.0',
    activeSessions: activeSessions || 0
  };
}