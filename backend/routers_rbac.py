from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

import auth
import database
import models

router = APIRouter()

VALID_ROLES = {"student", "lecturer", "admin"}


def _present_request(db: Session, req: models.RecordingRequest) -> models.RecordingRequestResponse:
    course = db.query(models.Course).filter(models.Course.id == req.course_id).first()
    student = db.query(models.User).filter(models.User.id == req.student_id).first()
    payload = models.RecordingRequestResponse.model_validate(req)
    return payload.model_copy(
        update={
            "student_email": student.email if student else None,
            "course_code": course.code if course else None,
            "course_title": course.title if course else None,
        }
    )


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


@router.get("/enrollments/my", response_model=List[models.CourseResponse])
def list_my_enrollments(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_active_user),
):
    """Courses the current user has joined."""
    return (
        db.query(models.Course)
        .join(models.CourseEnrollment, models.CourseEnrollment.course_id == models.Course.id)
        .filter(models.CourseEnrollment.student_id == current_user.id)
        .order_by(models.Course.code.asc())
        .all()
    )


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

    pending = (
        db.query(models.RecordingRequest)
        .filter(
            models.RecordingRequest.course_id == payload.course_id,
            models.RecordingRequest.student_id == current_user.id,
            models.RecordingRequest.status == "pending",
        )
        .first()
    )
    if pending:
        raise HTTPException(status_code=409, detail="You already have a pending request for this course")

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
    return _present_request(db, req)


@router.get("/consent-requests/my", response_model=List[models.RecordingRequestResponse])
def list_my_consent_requests(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_active_user),
):
    """List recording requests submitted by the current user."""
    rows = (
        db.query(models.RecordingRequest)
        .filter(models.RecordingRequest.student_id == current_user.id)
        .order_by(models.RecordingRequest.created_at.desc())
        .all()
    )
    return [_present_request(db, row) for row in rows]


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
        if not course_ids:
            return []
        query = query.filter(models.RecordingRequest.course_id.in_(course_ids))
    if status_filter:
        query = query.filter(models.RecordingRequest.status == status_filter)
    rows = query.order_by(models.RecordingRequest.created_at.desc()).all()
    return [_present_request(db, row) for row in rows]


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
    return _present_request(db, req)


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


def _latest_requests_by_course(rows: List[models.RecordingRequest]) -> dict[str, models.RecordingRequest]:
    latest: dict[str, models.RecordingRequest] = {}
    for row in rows:
        latest.setdefault(row.course_id, row)
    return latest


def _student_portal(db: Session, user: models.User) -> models.PortalScreen:
    courses = db.query(models.Course).order_by(models.Course.code.asc()).all()
    enrolled_ids = {
        row[0]
        for row in db.query(models.CourseEnrollment.course_id)
        .filter(models.CourseEnrollment.student_id == user.id)
        .all()
    }
    requests = (
        db.query(models.RecordingRequest)
        .filter(models.RecordingRequest.student_id == user.id)
        .order_by(models.RecordingRequest.created_at.desc())
        .all()
    )
    latest = _latest_requests_by_course(requests)

    my_cards: List[models.PortalCard] = []
    for course in courses:
        if course.id not in enrolled_ids:
            continue
        current = latest.get(course.id)
        lines: List[str] = []
        actions: List[models.PortalAction] = []
        if course.default_consent_required:
            lines.append("Recording needs lecturer approval")
        elif course.allow_student_uploads:
            lines.append("You can record this course without a separate request")
        else:
            lines.append("Student uploads are turned off for this course")
        if current:
            lines.append(f"{current.title}: {current.status.upper()}")
            if current.rejection_reason:
                lines.append(current.rejection_reason)
        can_request = (
            course.default_consent_required
            and course.allow_student_uploads
            and (current is None or current.status in {"rejected", "revoked"})
        )
        if current and current.status == "approved":
            lines.append("Approved. Attach this course when you record or upload.")
        if current and current.status == "pending":
            lines.append("Waiting for your lecturer")
        if can_request:
            actions.append(
                models.PortalAction(
                    id=f"request-{course.id}",
                    label="Request permission" if current is None else "Request again",
                    method="POST",
                    path="/consent-requests",
                    body={"course_id": course.id},
                    form=[
                        models.PortalField(name="title", label="Session title", placeholder="Week 3 lecture"),
                        models.PortalField(name="reason", label="Reason", placeholder="Optional", required=False),
                    ],
                )
            )
        my_cards.append(
            models.PortalCard(
                id=course.id,
                title=f"{course.code} — {course.title}",
                lines=lines,
                actions=actions,
            )
        )

    join_cards: List[models.PortalCard] = []
    for course in courses:
        if course.id in enrolled_ids:
            continue
        join_cards.append(
            models.PortalCard(
                id=course.id,
                title=f"{course.code} — {course.title}",
                lines=[course.description] if course.description else ["Open to enrolled students"],
                actions=[
                    models.PortalAction(
                        id=f"join-{course.id}",
                        label="Join course",
                        method="POST",
                        path=f"/courses/{course.id}/join",
                    )
                ],
            )
        )

    return models.PortalScreen(
        role="student",
        title="Courses & consent",
        subtitle=user.email,
        sections=[
            models.PortalSection(
                id="mine",
                title="My courses",
                empty="Join a course before you ask to record it.",
                cards=my_cards,
            ),
            models.PortalSection(
                id="discover",
                title="Find a course",
                empty="No other courses are open right now.",
                cards=join_cards,
            ),
        ],
    )


def _lecturer_portal(db: Session, user: models.User) -> models.PortalScreen:
    courses = (
        db.query(models.Course)
        .filter(models.Course.lecturer_id == user.id)
        .order_by(models.Course.code.asc())
        .all()
    )
    course_ids = [course.id for course in courses]
    requests = []
    if course_ids:
        requests = (
            db.query(models.RecordingRequest)
            .filter(models.RecordingRequest.course_id.in_(course_ids))
            .order_by(models.RecordingRequest.created_at.desc())
            .all()
        )
    requests.sort(key=lambda row: {"pending": 0, "approved": 1, "rejected": 2, "revoked": 3}.get(row.status, 4))

    course_cards = []
    for course in courses:
        course_cards.append(
            models.PortalCard(
                id=course.id,
                title=f"{course.code} — {course.title}",
                lines=[
                    f"Student uploads: {'on' if course.allow_student_uploads else 'off'}",
                    f"Consent: {'required' if course.default_consent_required else 'optional'}",
                ],
                actions=[
                    models.PortalAction(
                        id=f"uploads-{course.id}",
                        label="Turn uploads off" if course.allow_student_uploads else "Allow uploads",
                        method="PATCH",
                        path=f"/lecturer/courses/{course.id}/consent-settings",
                        body={"allow_student_uploads": not course.allow_student_uploads},
                        style="neutral",
                    ),
                    models.PortalAction(
                        id=f"consent-{course.id}",
                        label="Make consent optional" if course.default_consent_required else "Require consent",
                        method="PATCH",
                        path=f"/lecturer/courses/{course.id}/consent-settings",
                        body={"default_consent_required": not course.default_consent_required},
                        style="neutral",
                    ),
                ],
            )
        )

    request_cards = []
    for req in requests:
        presented = _present_request(db, req)
        lines = [
            presented.student_email or "Student",
            f"Status: {presented.status.upper()}",
        ]
        if presented.reason:
            lines.append(presented.reason)
        if presented.rejection_reason:
            lines.append(presented.rejection_reason)
        actions = []
        if req.status == "pending":
            actions.extend(
                [
                    models.PortalAction(
                        id=f"approve-{req.id}",
                        label="Approve",
                        method="POST",
                        path=f"/lecturer/consent-requests/{req.id}/approve",
                        style="primary",
                    ),
                    models.PortalAction(
                        id=f"reject-{req.id}",
                        label="Reject",
                        method="POST",
                        path=f"/lecturer/consent-requests/{req.id}/reject",
                        style="danger",
                        form=[
                            models.PortalField(
                                name="rejection_reason",
                                label="Reason",
                                placeholder="Optional note for the student",
                                required=False,
                            )
                        ],
                    ),
                ]
            )
        elif req.status == "approved":
            actions.append(
                models.PortalAction(
                    id=f"revoke-{req.id}",
                    label="Revoke",
                    method="POST",
                    path=f"/lecturer/consent-requests/{req.id}/revoke",
                    style="warning",
                )
            )
        request_cards.append(
            models.PortalCard(
                id=req.id,
                title=f"{presented.course_code or 'Course'} — {presented.title}",
                lines=lines,
                actions=actions,
            )
        )

    return models.PortalScreen(
        role="lecturer",
        title="Lecturer studio",
        subtitle=user.email,
        sections=[
            models.PortalSection(
                id="courses",
                title="My courses",
                empty="An administrator has not assigned a course to you yet.",
                cards=course_cards,
            ),
            models.PortalSection(
                id="inbox",
                title="Consent inbox",
                empty="No recording requests yet.",
                cards=request_cards,
            ),
        ],
    )


def _admin_portal(user: models.User) -> models.PortalScreen:
    return models.PortalScreen(
        role="admin",
        title="Admin",
        subtitle=user.email,
        sections=[
            models.PortalSection(
                id="web",
                title="Web portal",
                cards=[
                    models.PortalCard(
                        id="web-admin",
                        title="Manage people and courses on the web",
                        lines=[
                            "User roles, course assignment, and the audit log live in the admin website.",
                            "Students and lecturers use this mobile Portal for joining courses and consent.",
                        ],
                    )
                ],
            )
        ],
    )


@router.get("/portal", response_model=models.PortalScreen)
def get_portal_screen(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_active_user),
):
    """Role-specific screen. The app renders this payload and does not decide who can join or approve."""
    if current_user.role == "lecturer":
        return _lecturer_portal(db, current_user)
    if current_user.role == "admin":
        return _admin_portal(current_user)
    return _student_portal(db, current_user)
