from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

import models

STUDENT_CAPTURE_CODES = {
    "OK": "Capture is authorized for this course.",
    "COURSE_REQUIRED": "Select an enrolled course before recording or uploading.",
    "COURSE_NOT_FOUND": "Course not found.",
    "NOT_ENROLLED": "You must join this course before recording.",
    "UPLOADS_DISABLED": "Student uploads are disabled for this course.",
    "CONSENT_REQUIRED": "Lecturer approval is required. Request consent in the Portal.",
    "CONSENT_NOT_FOUND": "No valid recording permission for this course.",
    "CONSENT_MISMATCH": "The consent reference does not match this course.",
    "CONSENT_EXPIRED": "Recording permission has expired.",
    "SINGLE_SESSION_USED": "This single-session permission was already used for another recording.",
    "SESSION_DENIED": "Recording is denied for this lecture session.",
    "SESSION_MISMATCH": "That lecture session does not belong to this course.",
    "COURSE_RECORDING_DENIED": "The lecturer has not granted recording for this course.",
    "COURSE_RECORDING_EXPIRED": "Course recording permission has expired.",
    "COURSE_RECORDING_REVOKED": "Course recording permission has been revoked.",
}


def _lecturer_info(db: Session, course: models.Course) -> Optional[dict]:
    if not course.lecturer_id:
        return None
    lecturer = db.query(models.User).filter(models.User.id == course.lecturer_id).first()
    if not lecturer:
        return None
    return {"id": lecturer.id, "email": lecturer.email}


def _request_is_valid(req: models.RecordingRequest, db: Session, recording_request_id: Optional[str]) -> Optional[str]:
    """Return error code or None if valid."""
    if req.status != "approved":
        return "CONSENT_REQUIRED"
    if req.expires_at and req.expires_at < datetime.utcnow():
        return "CONSENT_EXPIRED"
    if req.consent_scope == "single_session":
        if req.consumed_at is not None:
            return "SINGLE_SESSION_USED"
        existing = (
            db.query(models.Lecture)
            .filter(models.Lecture.recording_request_id == req.id)
            .first()
        )
        if existing:
            return "SINGLE_SESSION_USED"
    return None


def _course_grant_code(course: models.Course) -> Optional[str]:
    """None when the course-level grant currently allows capture."""
    if course.recording_revoked_at is not None or not course.recording_enabled:
        if course.recording_revoked_at is not None:
            return "COURSE_RECORDING_REVOKED"
        return "COURSE_RECORDING_DENIED"
    if course.recording_expires_at and course.recording_expires_at < datetime.utcnow():
        return "COURSE_RECORDING_EXPIRED"
    return None


def authorize_student_capture(
    db: Session,
    user: models.User,
    course_id: Optional[str],
    recording_request_id: Optional[str] = None,
    lecture_session_id: Optional[str] = None,
) -> dict:
    """
  Determine whether a student may start in-app recording or upload for a course.
  Returns a dict suitable for API responses (allowed, code, message, ...).
    """
    base = {
        "allowed": False,
        "code": "COURSE_REQUIRED",
        "message": STUDENT_CAPTURE_CODES["COURSE_REQUIRED"],
        "course_id": course_id,
        "recording_request_id": None,
        "consent_scope": None,
        "course_code": None,
        "course_title": None,
        "lecture_session_id": lecture_session_id,
        "lecturer": None,
    }

    if not course_id:
        return base

    course = db.query(models.Course).filter(models.Course.id == course_id).first()
    if not course:
        return {**base, "code": "COURSE_NOT_FOUND", "message": STUDENT_CAPTURE_CODES["COURSE_NOT_FOUND"]}

    enrolled = (
        db.query(models.CourseEnrollment)
        .filter(
            models.CourseEnrollment.course_id == course_id,
            models.CourseEnrollment.student_id == user.id,
        )
        .first()
    )
    if not enrolled:
        return {
            **base,
            "code": "NOT_ENROLLED",
            "message": STUDENT_CAPTURE_CODES["NOT_ENROLLED"],
            "course_code": course.code,
            "course_title": course.title,
        }

    if not course.allow_student_uploads:
        return {
            **base,
            "code": "UPLOADS_DISABLED",
            "message": STUDENT_CAPTURE_CODES["UPLOADS_DISABLED"],
            "course_code": course.code,
            "course_title": course.title,
            "lecturer": _lecturer_info(db, course),
        }

    session = None
    if lecture_session_id:
        session = db.query(models.LectureSession).filter(models.LectureSession.id == lecture_session_id).first()
        if not session or session.course_id != course_id:
            return {
                **base,
                "code": "SESSION_MISMATCH",
                "message": STUDENT_CAPTURE_CODES["SESSION_MISMATCH"],
                "course_code": course.code,
                "course_title": course.title,
                "lecturer": _lecturer_info(db, course),
            }
        if session.recording_override == "deny" or session.revoked_at is not None:
            return {
                **base,
                "code": "SESSION_DENIED",
                "message": STUDENT_CAPTURE_CODES["SESSION_DENIED"],
                "course_code": course.code,
                "course_title": course.title,
                "lecturer": _lecturer_info(db, course),
            }
        if session.recording_override == "allow":
            return {
                "allowed": True,
                "code": "OK",
                "message": STUDENT_CAPTURE_CODES["OK"],
                "course_id": course_id,
                "recording_request_id": None,
                "consent_scope": "session_allow",
                "course_code": course.code,
                "course_title": course.title,
                "lecture_session_id": lecture_session_id,
                "lecturer": _lecturer_info(db, course),
            }

    grant_code = _course_grant_code(course)
    if grant_code is None:
        return {
            "allowed": True,
            "code": "OK",
            "message": STUDENT_CAPTURE_CODES["OK"],
            "course_id": course_id,
            "recording_request_id": None,
            "consent_scope": "course_grant",
            "course_code": course.code,
            "course_title": course.title,
            "lecture_session_id": lecture_session_id,
            "lecturer": _lecturer_info(db, course),
        }

    if not course.default_consent_required:
        return {
            **base,
            "code": grant_code,
            "message": STUDENT_CAPTURE_CODES[grant_code],
            "course_code": course.code,
            "course_title": course.title,
            "lecturer": _lecturer_info(db, course),
        }

    linked_request_id: Optional[str] = None
    consent_scope: Optional[str] = None

    if course.default_consent_required:
        req: Optional[models.RecordingRequest] = None
        if recording_request_id:
            req = (
                db.query(models.RecordingRequest)
                .filter(
                    models.RecordingRequest.id == recording_request_id,
                    models.RecordingRequest.student_id == user.id,
                    models.RecordingRequest.course_id == course_id,
                )
                .first()
            )
            if not req:
                return {
                    **base,
                    "code": "CONSENT_MISMATCH",
                    "message": STUDENT_CAPTURE_CODES["CONSENT_MISMATCH"],
                    "course_code": course.code,
                    "course_title": course.title,
                    "lecturer": _lecturer_info(db, course),
                }
        else:
            req = (
                db.query(models.RecordingRequest)
                .filter(
                    models.RecordingRequest.student_id == user.id,
                    models.RecordingRequest.course_id == course_id,
                    models.RecordingRequest.status == "approved",
                )
                .order_by(models.RecordingRequest.created_at.desc())
                .first()
            )

        if not req or req.status != "approved":
            return {
                **base,
                "code": "CONSENT_REQUIRED",
                "message": STUDENT_CAPTURE_CODES["CONSENT_REQUIRED"],
                "course_code": course.code,
                "course_title": course.title,
                "lecturer": _lecturer_info(db, course),
            }

        err = _request_is_valid(req, db, recording_request_id)
        if err:
            return {
                **base,
                "code": err,
                "message": STUDENT_CAPTURE_CODES[err],
                "course_code": course.code,
                "course_title": course.title,
                "recording_request_id": req.id,
                "consent_scope": req.consent_scope,
                "lecturer": _lecturer_info(db, course),
            }
        linked_request_id = req.id
        consent_scope = req.consent_scope

    return {
        "allowed": True,
        "code": "OK",
        "message": STUDENT_CAPTURE_CODES["OK"],
        "course_id": course_id,
        "recording_request_id": linked_request_id,
        "consent_scope": consent_scope,
        "course_code": course.code,
        "course_title": course.title,
        "lecture_session_id": lecture_session_id,
        "lecturer": _lecturer_info(db, course),
    }


def consume_single_session_consent(
    db: Session,
    recording_request_id: Optional[str],
    lecture_id: str,
) -> None:
    if not recording_request_id:
        return
    req = db.query(models.RecordingRequest).filter(models.RecordingRequest.id == recording_request_id).first()
    if not req or req.consent_scope != "single_session":
        return
    if req.consumed_at is None:
        req.consumed_at = datetime.utcnow()
        req.consumed_lecture_id = lecture_id
        db.add(req)