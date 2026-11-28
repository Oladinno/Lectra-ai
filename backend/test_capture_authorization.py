"""Authorization rules for course grants and session overrides. Uses SQLite, not Neon."""
from datetime import datetime, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import capture_authorization
import models


def _db():
    engine = create_engine("sqlite://")
    models.Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def _people(db):
    lecturer = models.User(email="lecturer@uni.edu", role="lecturer", auth_provider="email")
    student = models.User(email="student@uni.edu", role="student", auth_provider="email")
    outsider = models.User(email="other@uni.edu", role="student", auth_provider="email")
    db.add_all([lecturer, student, outsider])
    db.commit()
    return lecturer, student, outsider


def _course(db, lecturer, *, enabled=True, revoked=False, expires_at=None, consent_required=False):
    course = models.Course(
        code="CSC440",
        title="Computer Graphics",
        academic_term="2026/2027",
        lecturer_id=lecturer.id,
        allow_student_uploads=True,
        default_consent_required=consent_required,
        recording_enabled=enabled and not revoked,
        recording_revoked_at=datetime.utcnow() if revoked else None,
        recording_expires_at=expires_at,
    )
    db.add(course)
    db.commit()
    return course


def _enroll(db, course, student):
    db.add(models.CourseEnrollment(course_id=course.id, student_id=student.id))
    db.commit()


def _session(db, course, lecturer, override="inherit"):
    row = models.LectureSession(
        course_id=course.id,
        title="Week 4",
        recording_override=override,
        revoked_at=datetime.utcnow() if override == "deny" else None,
        created_by=lecturer.id,
    )
    db.add(row)
    db.commit()
    return row


def test_course_grant_allows_without_request():
    db = _db()
    lecturer, student, _ = _people(db)
    course = _course(db, lecturer, enabled=True)
    _enroll(db, course, student)
    result = capture_authorization.authorize_student_capture(db, student, course.id)
    assert result["allowed"] is True
    assert result["code"] == "OK"
    assert result["consent_scope"] == "course_grant"
    assert result["recording_request_id"] is None


def test_revoked_course_grant_denied():
    db = _db()
    lecturer, student, _ = _people(db)
    course = _course(db, lecturer, enabled=False, revoked=True, consent_required=False)
    _enroll(db, course, student)
    result = capture_authorization.authorize_student_capture(db, student, course.id)
    assert result["allowed"] is False
    assert result["code"] == "COURSE_RECORDING_REVOKED"


def test_expired_course_grant_denied():
    db = _db()
    lecturer, student, _ = _people(db)
    course = _course(db, lecturer, enabled=True, expires_at=datetime.utcnow() - timedelta(hours=1))
    _enroll(db, course, student)
    result = capture_authorization.authorize_student_capture(db, student, course.id)
    assert result["code"] == "COURSE_RECORDING_EXPIRED"


def test_session_deny_overrides_course_grant():
    db = _db()
    lecturer, student, _ = _people(db)
    course = _course(db, lecturer, enabled=True)
    _enroll(db, course, student)
    session = _session(db, course, lecturer, "deny")
    result = capture_authorization.authorize_student_capture(db, student, course.id, None, session.id)
    assert result["code"] == "SESSION_DENIED"


def test_session_allow_overrides_disabled_course():
    db = _db()
    lecturer, student, _ = _people(db)
    course = _course(db, lecturer, enabled=False, consent_required=False)
    _enroll(db, course, student)
    session = _session(db, course, lecturer, "allow")
    result = capture_authorization.authorize_student_capture(db, student, course.id, None, session.id)
    assert result["allowed"] is True
    assert result["consent_scope"] == "session_allow"


def test_inherit_follows_course_grant():
    db = _db()
    lecturer, student, _ = _people(db)
    course = _course(db, lecturer, enabled=True)
    _enroll(db, course, student)
    session = _session(db, course, lecturer, "inherit")
    allowed = capture_authorization.authorize_student_capture(db, student, course.id, None, session.id)
    assert allowed["allowed"] is True
    course.recording_enabled = False
    course.recording_revoked_at = datetime.utcnow()
    course.default_consent_required = False
    db.commit()
    denied = capture_authorization.authorize_student_capture(db, student, course.id, None, session.id)
    assert denied["code"] == "COURSE_RECORDING_REVOKED"


def test_unenrolled_student_denied():
    db = _db()
    lecturer, _, outsider = _people(db)
    course = _course(db, lecturer, enabled=True)
    result = capture_authorization.authorize_student_capture(db, outsider, course.id)
    assert result["code"] == "NOT_ENROLLED"


def test_consumed_single_session_request_denied():
    db = _db()
    lecturer, student, _ = _people(db)
    course = _course(db, lecturer, enabled=False, consent_required=True)
    _enroll(db, course, student)
    request = models.RecordingRequest(
        course_id=course.id,
        student_id=student.id,
        title="One lecture",
        status="approved",
        consent_scope="single_session",
        consumed_at=datetime.utcnow(),
    )
    db.add(request)
    db.commit()
    result = capture_authorization.authorize_student_capture(db, student, course.id, request.id)
    assert result["code"] == "SINGLE_SESSION_USED"


if __name__ == "__main__":
    test_course_grant_allows_without_request()
    test_revoked_course_grant_denied()
    test_expired_course_grant_denied()
    test_session_deny_overrides_course_grant()
    test_session_allow_overrides_disabled_course()
    test_inherit_follows_course_grant()
    test_unenrolled_student_denied()
    test_consumed_single_session_request_denied()
    print("capture authorization tests passed")
