from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

import auth
import database
import models

router = APIRouter()

VALID_ROLES = {"student", "lecturer", "admin"}


@router.get("/me", response_model=models.UserResponse)
def get_me(current_user: models.User = Depends(auth.get_current_active_user)):
    """Return the authenticated user's profile including role and active status."""
    return current_user


# ---------------------------------------------------------------------------
# Student Endpoints
# ---------------------------------------------------------------------------

@router.get("/courses", response_model=List[models.CourseResponse])
def list_courses(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_active_user),
):
    """List all available courses."""
    return db.query(models.Course).order_by(models.Course.code.asc()).all()


@router.post("/courses/{course_id}/join", status_code=status.HTTP_201_CREATED)
def join_course(
    course_id: str,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("student", "admin")),
):
    """Enroll the current student in a course."""
    course = db.query(models.Course).filter(models.Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    existing = (
        db.query(models.CourseEnrollment)
        .filter(
            models.CourseEnrollment.course_id == course_id,
            models.CourseEnrollment.student_id == current_user.id,
        )
        .first()
    )
    if existing:
        return {"message": "Already enrolled", "enrollment_id": existing.id}

    enrollment = models.CourseEnrollment(course_id=course_id, student_id=current_user.id)
    db.add(enrollment)
    db.commit()
    db.refresh(enrollment)
    auth.log_activity(db, current_user.id, "COURSE_JOINED", "course", course_id)
    return {"message": "Enrolled successfully", "enrollment_id": enrollment.id}


@router.post("/consent-requests", response_model=models.RecordingRequestResponse, status_code=status.HTTP_201_CREATED)
def create_consent_request(
    payload: models.RecordingRequestCreate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("student", "admin")),
):
    """Submit a lecture recording permission request for an enrolled course."""
    course = db.query(models.Course).filter(models.Course.id == payload.course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    enrolled = (
        db.query(models.CourseEnrollment)
        .filter(
            models.CourseEnrollment.course_id == payload.course_id,
            models.CourseEnrollment.student_id == current_user.id,
        )
        .first()
    )
    if not enrolled and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="You must join the course before requesting recording permission")

    req = models.RecordingRequest(
        course_id=payload.course_id,
        student_id=current_user.id,
        lecturer_id=course.lecturer_id,
        title=payload.title,
        reason=payload.reason,
        consent_scope=payload.consent_scope,
        status="pending",
    )
    db.add(req)
    db.commit()
    db.refresh(req)
    auth.log_activity(db, current_user.id, "CONSENT_REQUESTED", "recording_request", req.id, {"course_id": payload.course_id})
    return req


@router.get("/consent-requests/my", response_model=List[models.RecordingRequestResponse])
def list_my_consent_requests(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_active_user),
):
    """List recording requests submitted by the current user."""
    return (
        db.query(models.RecordingRequest)
        .filter(models.RecordingRequest.student_id == current_user.id)
        .order_by(models.RecordingRequest.created_at.desc())
        .all()
    )


# ---------------------------------------------------------------------------
# Lecturer Endpoints
# ---------------------------------------------------------------------------

@router.get("/lecturer/courses", response_model=List[models.CourseResponse])
def list_lecturer_courses(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    """List courses assigned to the current lecturer (or all courses for admin)."""
    query = db.query(models.Course)
    if current_user.role != "admin":
        query = query.filter(models.Course.lecturer_id == current_user.id)
    return query.order_by(models.Course.code.asc()).all()


@router.patch("/lecturer/courses/{course_id}/consent-settings", response_model=models.CourseResponse)
def update_course_consent_settings(
    course_id: str,
    payload: models.CourseUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    """Manage consent permissions for an assigned course."""
    course = db.query(models.Course).filter(models.Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")
    if current_user.role != "admin" and course.lecturer_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not assigned to this course")

    if payload.allow_student_uploads is not None:
        course.allow_student_uploads = payload.allow_student_uploads
    if payload.default_consent_required is not None:
        course.default_consent_required = payload.default_consent_required

    db.commit()
    db.refresh(course)
    auth.log_activity(db, current_user.id, "COURSE_CONSENT_UPDATED", "course", course_id)
    return course


@router.get("/lecturer/consent-requests", response_model=List[models.RecordingRequestResponse])
def list_lecturer_consent_requests(
    status_filter: Optional[str] = Query(None, alias="status"),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    """List recording requests for courses assigned to the lecturer."""
    query = db.query(models.RecordingRequest)
    if current_user.role != "admin":
        course_ids = [
            c.id for c in db.query(models.Course.id).filter(models.Course.lecturer_id == current_user.id).all()
        ]
        query = query.filter(models.RecordingRequest.course_id.in_(course_ids))
    if status_filter:
        query = query.filter(models.RecordingRequest.status == status_filter)
    return query.order_by(models.RecordingRequest.created_at.desc()).all()


def _review_request(
    request_id: str,
    new_status: str,
    payload: Optional[models.RecordingRequestAction],
    db: Session,
    current_user: models.User,
) -> models.RecordingRequest:
    req = db.query(models.RecordingRequest).filter(models.RecordingRequest.id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Recording request not found")

    course = db.query(models.Course).filter(models.Course.id == req.course_id).first()
    if current_user.role != "admin" and (not course or course.lecturer_id != current_user.id):
        raise HTTPException(status_code=403, detail="Not authorized to review requests for this course")

    req.status = new_status
    req.reviewed_by = current_user.id
    req.reviewed_at = datetime.utcnow()
    if payload and payload.rejection_reason:
        req.rejection_reason = payload.rejection_reason
    if payload and payload.consent_scope:
        req.consent_scope = payload.consent_scope

    db.commit()
    db.refresh(req)
    auth.log_activity(db, current_user.id, f"CONSENT_{new_status.upper()}", "recording_request", req.id)
    return req


@router.post("/lecturer/consent-requests/{request_id}/approve", response_model=models.RecordingRequestResponse)
def approve_consent_request(
    request_id: str,
    payload: Optional[models.RecordingRequestAction] = None,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    return _review_request(request_id, "approved", payload, db, current_user)


@router.post("/lecturer/consent-requests/{request_id}/reject", response_model=models.RecordingRequestResponse)
def reject_consent_request(
    request_id: str,
    payload: Optional[models.RecordingRequestAction] = None,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    return _review_request(request_id, "rejected", payload, db, current_user)


@router.post("/lecturer/consent-requests/{request_id}/revoke", response_model=models.RecordingRequestResponse)
def revoke_consent_request(
    request_id: str,
    payload: Optional[models.RecordingRequestAction] = None,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    return _review_request(request_id, "revoked", payload, db, current_user)


@router.get("/lecturer/recordings", response_model=List[models.LectureResponse])
def list_lecturer_recordings(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    """View lecture recording history for assigned courses."""
    query = db.query(models.Lecture)
    if current_user.role != "admin":
        course_ids = [
            c.id for c in db.query(models.Course.id).filter(models.Course.lecturer_id == current_user.id).all()
        ]
        query = query.filter(models.Lecture.course_id.in_(course_ids))
    return query.order_by(models.Lecture.created_at.desc()).all()


@router.post("/lecturer/courses/{course_id}/materials", response_model=models.CourseMaterialResponse, status_code=status.HTTP_201_CREATED)
def upload_course_material(
    course_id: str,
    payload: models.CourseMaterialCreate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("lecturer", "admin")),
):
    """Upload or share lecture materials if enabled in system configuration."""
    cfg = db.query(models.SystemConfig).filter(models.SystemConfig.key == "allow_lecturer_materials").first()
    if cfg and cfg.value.lower() == "false":
        raise HTTPException(status_code=403, detail="Uploading lecture materials is disabled by system configuration")

    course = db.query(models.Course).filter(models.Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")
    if current_user.role != "admin" and course.lecturer_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not assigned to this course")

    material = models.CourseMaterial(
        course_id=course_id,
        uploaded_by=current_user.id,
        title=payload.title,
        file_url=payload.file_url,
        material_type=payload.material_type,
    )
    db.add(material)
    db.commit()
    db.refresh(material)
    auth.log_activity(db, current_user.id, "MATERIAL_UPLOADED", "course_material", material.id, {"course_id": course_id})
    return material


# ---------------------------------------------------------------------------
# System Administrator Endpoints
# ---------------------------------------------------------------------------

@router.get("/admin/users", response_model=List[models.UserResponse])
def admin_list_users(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """List all student, lecturer, and admin accounts."""
    return db.query(models.User).order_by(models.User.created_at.desc()).all()


@router.patch("/admin/users/{user_id}/role", response_model=models.UserResponse)
def admin_update_user_role(
    user_id: str,
    payload: models.RoleUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """Assign a role to a user."""
    if payload.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role. Must be one of: {', '.join(sorted(VALID_ROLES))}")

    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    old_role = user.role
    user.role = payload.role
    db.commit()
    db.refresh(user)
    auth.log_activity(db, current_user.id, "ROLE_UPDATED", "user", user_id, {"old_role": old_role, "new_role": payload.role})
    return user


@router.patch("/admin/users/{user_id}/status", response_model=models.UserResponse)
def admin_update_user_status(
    user_id: str,
    payload: models.StatusUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """Activate or deactivate a user account."""
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    user.is_active = payload.is_active
    db.commit()
    db.refresh(user)
    auth.log_activity(db, current_user.id, "USER_STATUS_UPDATED", "user", user_id, {"is_active": payload.is_active})
    return user


@router.post("/admin/courses", response_model=models.CourseResponse, status_code=status.HTTP_201_CREATED)
def admin_create_course(
    payload: models.CourseCreate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """Create a new course and optionally assign a lecturer."""
    existing = db.query(models.Course).filter(models.Course.code == payload.code).first()
    if existing:
        raise HTTPException(status_code=400, detail="Course code already exists")

    course = models.Course(
        code=payload.code,
        title=payload.title,
        description=payload.description,
        lecturer_id=payload.lecturer_id,
        allow_student_uploads=payload.allow_student_uploads,
        default_consent_required=payload.default_consent_required,
    )
    db.add(course)
    db.commit()
    db.refresh(course)
    auth.log_activity(db, current_user.id, "COURSE_CREATED", "course", course.id, {"code": course.code})
    return course


@router.patch("/admin/courses/{course_id}", response_model=models.CourseResponse)
def admin_update_course(
    course_id: str,
    payload: models.CourseUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """Update course details or reassign lecturer."""
    course = db.query(models.Course).filter(models.Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    fields_set = payload.model_fields_set
    if "lecturer_id" in fields_set:
        course.lecturer_id = payload.lecturer_id
    for field in ("title", "description", "allow_student_uploads", "default_consent_required"):
        if field in fields_set and getattr(payload, field) is not None:
            setattr(course, field, getattr(payload, field))

    db.commit()
    db.refresh(course)
    auth.log_activity(db, current_user.id, "COURSE_UPDATED", "course", course_id)
    return course


@router.get("/admin/audit-logs", response_model=List[models.AuditLogResponse])
def admin_list_audit_logs(
    limit: int = Query(100, ge=1, le=500),
    action: Optional[str] = None,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """Monitor system activities."""
    query = db.query(models.AuditLog)
    if action:
        query = query.filter(models.AuditLog.action == action)
    return query.order_by(models.AuditLog.created_at.desc()).limit(limit).all()


@router.get("/admin/config")
def admin_get_config(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """Retrieve all system configuration key-value pairs."""
    rows = db.query(models.SystemConfig).all()
    return {row.key: row.value for row in rows}


@router.put("/admin/config")
def admin_update_config(
    payload: models.SystemConfigUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.require_role("admin")),
):
    """Update system configuration key-value pairs."""
    for key, value in payload.configs.items():
        row = db.query(models.SystemConfig).filter(models.SystemConfig.key == key).first()
        if row:
            row.value = str(value)
            row.updated_by = current_user.id
        else:
            db.add(models.SystemConfig(key=key, value=str(value), updated_by=current_user.id))
    db.commit()
    auth.log_activity(db, current_user.id, "SYSTEM_CONFIG_UPDATED", "system_config", None, {"keys": list(payload.configs.keys())})
    return {"message": "Configuration updated", "configs": payload.configs}
