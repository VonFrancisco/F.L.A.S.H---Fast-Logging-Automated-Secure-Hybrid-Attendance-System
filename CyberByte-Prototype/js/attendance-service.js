// js/attendance-service.js
import { supabase } from './supabase.js';

const CAMPUS_POLYGON = [
  [14.530831, 121.02142],
  [14.530901, 121.021566],
  [14.531308, 121.021349],
  [14.531237, 121.021209],
];
const CAMPUS_CENTER = CAMPUS_POLYGON.reduce(
  (sum, [lat, lng]) => [sum[0] + lat / CAMPUS_POLYGON.length, sum[1] + lng / CAMPUS_POLYGON.length],
  [0, 0],
);
const CAMPUS_RADIUS_METERS = 1150;

function pointInPolygon(lat, lng, polygon = CAMPUS_POLYGON) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersects = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const earthRadius = 6371000;
  const toRadians = (value) => (value * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function classifyLocation(lat, lng) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return 'Location unavailable';
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (pointInPolygon(latitude, longitude)) return 'Onsite';
  return distanceMeters(latitude, longitude, CAMPUS_CENTER[0], CAMPUS_CENTER[1]) <= CAMPUS_RADIUS_METERS
    ? 'Near the campus = Online'
    : 'Online';
}

// 1. Fetch user profile by institutional email (replaces hardcoded demo users)
export async function getUserSessionProfile(email, authUserId = null) {
  const query = supabase
    .from('users')
    .select('*, shs_students(*)');

  let { data, error } = authUserId
    ? await query.eq('user_id', authUserId).maybeSingle()
    : await query.eq('email', email.trim().toLowerCase()).maybeSingle();

  // Some existing profiles were created before user_id was linked to Auth.
  // Keep email as a compatibility fallback, while preferring the Auth UUID.
  if (!data && !error && authUserId) {
    ({ data, error } = await supabase
      .from('users')
      .select('*, shs_students(*)')
      .eq('email', email.trim().toLowerCase())
      .maybeSingle());
  }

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

// 3. Start a class session (Faculty)
export async function startClassSession(courseId, durationMinutes = 30) {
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
  const sessionMinutes = Math.min(Math.max(Number(durationMinutes) || 30, 1), 120);
  const expiresAt = new Date(now.getTime() + sessionMinutes * 60 * 1000);
  const qrHash = `FLASH-${courseId.slice(0, 8)}-${crypto.randomUUID()}`;

  const { data, error } = await supabase
    .from('class_sessions')
    .insert([{
      course_id: courseId,
      qr_code_hash: qrHash,
      expiration_timer_minutes: sessionMinutes,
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
      location_status: classifyLocation(lat, lng),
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
  const [logsResult, sessionsResult, enrollmentsResult, coursesResult, studentsResult] =
    await Promise.all([
      supabase
        .from('attendance_logs')
        .select('attendance_id, session_id, student_id, status, scanned_at'),
      supabase
        .from('class_sessions')
        .select('session_id, course_id, started_at, expires_at, is_active'),
      supabase.from('course_enrollments').select('course_id, student_id'),
      supabase
        .from('courses')
        .select('course_id, course_code, course_name, strand'),
      supabase.from('shs_students').select('student_id, strand'),
    ]);

  const errors = [
    logsResult.error,
    sessionsResult.error,
    enrollmentsResult.error,
    coursesResult.error,
    studentsResult.error,
  ].filter(Boolean);
  if (errors.length) {
    console.error('Director stats error:', errors);
  }

  const logs = logsResult.data || [];
  const sessions = sessionsResult.data || [];
  const enrollments = enrollmentsResult.data || [];
  const courses = coursesResult.data || [];
  const students = studentsResult.data || [];
  const rows = buildDirectorAttendanceRows({ logs, sessions, enrollments, courses, students });
  const enrolled = rows.reduce((sum, row) => sum + row.enrolled, 0);
  const attended = rows.reduce((sum, row) => sum + row.present + row.late, 0);
  const late = rows.reduce((sum, row) => sum + row.late, 0);
  const studentIds = new Set(enrollments.map((row) => row.student_id).filter(Boolean));
  const studentTotals = new Map();

  rows.forEach((row) => {
    row.studentIds.forEach((studentId) => {
      const current = studentTotals.get(studentId) || { attended: 0, enrolled: 0 };
      current.enrolled += 1;
      if (row.presentStudentIds.has(studentId) || row.lateStudentIds.has(studentId)) {
        current.attended += 1;
      }
      studentTotals.set(studentId, current);
    });
  });

  const atRiskStudents = [...studentTotals.entries()].filter(([, total]) =>
    total.enrolled > 0 && total.attended / total.enrolled < 0.8,
  ).length;

  return {
    overallAttendanceRate: enrolled ? ((attended / enrolled) * 100).toFixed(1) : null,
    tardinessRate: enrolled ? ((late / enrolled) * 100).toFixed(1) : null,
    totalStudents: studentIds.size,
    atRiskStudents,
    activeSessions: sessions.filter((session) => session.is_active && (!session.expires_at || new Date(session.expires_at).getTime() > Date.now())).length,
    rows: rows.map(({ studentIds: _studentIds, presentStudentIds: _present, lateStudentIds: _late, ...row }) => row),
  };
}

function buildDirectorAttendanceRows({ logs, sessions, enrollments, courses, students }) {
  const coursesById = new Map(courses.map((course) => [course.course_id, course]));
  const enrollmentsByCourse = new Map();
  enrollments.forEach((enrollment) => {
    const list = enrollmentsByCourse.get(enrollment.course_id) || [];
    list.push(enrollment.student_id);
    enrollmentsByCourse.set(enrollment.course_id, list);
  });
  const studentsById = new Map(students.map((student) => [student.student_id, student]));
  const logsBySession = new Map();
  logs.forEach((log) => {
    const list = logsBySession.get(log.session_id) || [];
    list.push(log);
    logsBySession.set(log.session_id, list);
  });

  return sessions
    .map((session) => {
      const course = coursesById.get(session.course_id) || {};
      const studentIds = enrollmentsByCourse.get(session.course_id) || [];
      const sessionLogs = logsBySession.get(session.session_id) || [];
      const presentStudentIds = new Set(
        sessionLogs.filter((log) => log.status === 'Present').map((log) => log.student_id),
      );
      const lateStudentIds = new Set(
        sessionLogs.filter((log) => log.status === 'Late').map((log) => log.student_id),
      );
      const absentCount = session.is_active
        ? sessionLogs.filter((log) => log.status === 'Absent').length
        : Math.max(studentIds.length - presentStudentIds.size - lateStudentIds.size, 0);
      const strand = course.strand || studentIds.map((id) => studentsById.get(id)?.strand).find(Boolean) || '';
      return {
        date: (session.started_at || '').slice(0, 10),
        course: course.course_code && course.course_name
          ? `${course.course_code} - ${course.course_name}`
          : course.course_name || course.course_code || session.course_id || 'Unknown course',
        strand,
        enrolled: studentIds.length,
        present: presentStudentIds.size,
        late: lateStudentIds.size,
        absent: absentCount,
        studentIds,
        presentStudentIds,
        lateStudentIds,
      };
    })
    .filter((row) => row.date)
    .sort((a, b) => a.date.localeCompare(b.date));
}
