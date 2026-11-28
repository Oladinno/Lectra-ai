from sqlalchemy import Column, String, DateTime, JSON, ForeignKey, Boolean, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, relationship
import uuid
from datetime import datetime
from pydantic import BaseModel
from pydantic import ConfigDict
from typing import List, Optional, Any

class Base(DeclarativeBase):
    pass

class User(Base):
    __tablename__ = "users"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    email = Column(String, nullable=False, unique=True, index=True)
    # Nullable for Google OAuth users who never set a password
    hashed_password = Column(String, nullable=True)
    google_id = Column(String, nullable=True, unique=True, index=True)
    auth_provider = Column(String, nullable=False, default="email")  # email | google
    role = Column(String, nullable=False, default="student")  # student | lecturer | admin
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    lectures = relationship("Lecture", back_populates="user", cascade="all, delete-orphan")
    taught_courses = relationship("Course", back_populates="lecturer", foreign_keys="Course.lecturer_id")
    enrollments = relationship("CourseEnrollment", back_populates="student", cascade="all, delete-orphan")

class Course(Base):
    __tablename__ = "courses"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    code = Column(String, nullable=False, unique=True, index=True)
    title = Column(String, nullable=False)
    description = Column(String, nullable=True)
    lecturer_id = Column(String, ForeignKey("users.id"), nullable=True)
    allow_student_uploads = Column(Boolean, nullable=False, default=True)
    default_consent_required = Column(Boolean, nullable=False, default=True)
    academic_term = Column(String, nullable=True)
    recording_enabled = Column(Boolean, nullable=False, default=False)
    recording_conditions = Column(String, nullable=True)
    recording_expires_at = Column(DateTime, nullable=True)
    recording_revoked_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    lecturer = relationship("User", back_populates="taught_courses", foreign_keys=[lecturer_id])
    enrollments = relationship("CourseEnrollment", back_populates="course", cascade="all, delete-orphan")
    recording_requests = relationship("RecordingRequest", back_populates="course", cascade="all, delete-orphan")
    materials = relationship("CourseMaterial", back_populates="course", cascade="all, delete-orphan")
    sessions = relationship("LectureSession", back_populates="course", cascade="all, delete-orphan")

class CourseEnrollment(Base):
    __tablename__ = "course_enrollments"
    __table_args__ = (UniqueConstraint("course_id", "student_id", name="uq_course_student"),)

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    course_id = Column(String, ForeignKey("courses.id"), nullable=False, index=True)
    student_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    joined_at = Column(DateTime, default=datetime.utcnow)

    course = relationship("Course", back_populates="enrollments")
    student = relationship("User", back_populates="enrollments")

class LectureSession(Base):
    __tablename__ = "lecture_sessions"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    course_id = Column(String, ForeignKey("courses.id"), nullable=False, index=True)
    title = Column(String, nullable=False)
    session_date = Column(DateTime, nullable=True)
    starts_at = Column(DateTime, nullable=True)
    ends_at = Column(DateTime, nullable=True)
    recording_override = Column(String, nullable=False, default="inherit")  # inherit | allow | deny
    override_note = Column(String, nullable=True)
    revoked_at = Column(DateTime, nullable=True)
    created_by = Column(String, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    course = relationship("Course", back_populates="sessions")

class RecordingRequest(Base):
    __tablename__ = "recording_requests"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    course_id = Column(String, ForeignKey("courses.id"), nullable=False, index=True)
    student_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    lecturer_id = Column(String, ForeignKey("users.id"), nullable=True)
    title = Column(String, nullable=False)
    reason = Column(String, nullable=True)
    status = Column(String, nullable=False, default="pending")  # pending | approved | rejected | revoked
    consent_scope = Column(String, nullable=False, default="single_session")  # single_session | course_wide
    expires_at = Column(DateTime, nullable=True)
    reviewed_by = Column(String, ForeignKey("users.id"), nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    rejection_reason = Column(String, nullable=True)
    consumed_at = Column(DateTime, nullable=True)
    consumed_lecture_id = Column(String, ForeignKey("lectures.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    course = relationship("Course", back_populates="recording_requests")

class CourseMaterial(Base):
    __tablename__ = "course_materials"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    course_id = Column(String, ForeignKey("courses.id"), nullable=False, index=True)
    uploaded_by = Column(String, ForeignKey("users.id"), nullable=False)
    title = Column(String, nullable=False)
    file_url = Column(String, nullable=False)
    material_type = Column(String, nullable=False, default="document")
    created_at = Column(DateTime, default=datetime.utcnow)

    course = relationship("Course", back_populates="materials")

class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    actor_id = Column(String, ForeignKey("users.id"), nullable=True, index=True)
    action = Column(String, nullable=False, index=True)
    target_type = Column(String, nullable=False)
    target_id = Column(String, nullable=True)
    metadata_json = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)

class SystemConfig(Base):
    __tablename__ = "system_configs"

    key = Column(String, primary_key=True)
    value = Column(String, nullable=False)
    updated_by = Column(String, ForeignKey("users.id"), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

class Lecture(Base):
    __tablename__ = "lectures"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    title = Column(String, nullable=False, default="Untitled Lecture")
    audio_url = Column(String, nullable=False)
    status = Column(String, nullable=False, default="processing")  # pending, processing, completed, failed
    error_message = Column(String, nullable=True)
    duration = Column(String, nullable=True)  # e.g., "45:12"
    accuracy = Column(String, nullable=True)  # e.g., "98%"

    transcript = Column(JSON, nullable=True)  # Array of {time: str, text: str}
    summary = Column(JSON, nullable=True)     # Array of strings
    notes = Column(JSON, nullable=True)       # Array of {title: str, bullets: List[str]}
    flashcards = Column(JSON, nullable=True)  # Array of {q: str, a: str}
    quiz = Column(JSON, nullable=True)        # Array of {question: str, options: List[str], correct_answer_index: int}

    created_at = Column(DateTime, default=datetime.utcnow)
    
    user_id = Column(String, ForeignKey("users.id"), nullable=True)
    course_id = Column(String, ForeignKey("courses.id"), nullable=True)
    recording_request_id = Column(String, ForeignKey("recording_requests.id"), nullable=True)
    lecture_session_id = Column(String, ForeignKey("lecture_sessions.id"), nullable=True)
    user = relationship("User", back_populates="lectures")

# Pydantic Schemas
class UserCreate(BaseModel):
    email: str
    password: str

class UserLogin(BaseModel):
    email: str
    password: str

class GoogleAuthRequest(BaseModel):
    id_token: str

class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    email: str
    role: str = "student"
    is_active: bool = True
    created_at: datetime

class TokenResponse(BaseModel):
    access_token: str
    token_type: str

class LectureBase(BaseModel):
    title: str
    audio_url: str

class LectureCreate(LectureBase):
    pass

class LectureResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    audio_url: str
    status: str
    error_message: Optional[str] = None
    duration: Optional[str] = None
    accuracy: Optional[str] = None
    transcript: Optional[List[Any]] = None
    summary: Optional[List[str]] = None
    notes: Optional[List[Any]] = None
    flashcards: Optional[List[Any]] = None
    quiz: Optional[List[Any]] = None
    created_at: Optional[datetime] = None
    user_id: Optional[str] = None
    course_id: Optional[str] = None
    recording_request_id: Optional[str] = None
    lecture_session_id: Optional[str] = None

class CourseCreate(BaseModel):
    code: str
    title: str
    description: Optional[str] = None
    academic_term: Optional[str] = None
    lecturer_id: Optional[str] = None
    allow_student_uploads: bool = True
    default_consent_required: bool = True

class CourseUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    academic_term: Optional[str] = None
    lecturer_id: Optional[str] = None
    allow_student_uploads: Optional[bool] = None
    default_consent_required: Optional[bool] = None

class CourseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    code: str
    title: str
    description: Optional[str] = None
    academic_term: Optional[str] = None
    lecturer_id: Optional[str] = None
    allow_student_uploads: bool
    default_consent_required: bool
    recording_enabled: bool = False
    recording_conditions: Optional[str] = None
    recording_expires_at: Optional[datetime] = None
    recording_revoked_at: Optional[datetime] = None
    created_at: datetime

class JoinByCode(BaseModel):
    code: str

class EnrollmentByEmail(BaseModel):
    email: str

class RecordingPolicyUpdate(BaseModel):
    recording_enabled: bool
    recording_conditions: Optional[str] = None
    recording_expires_at: Optional[datetime] = None

class LectureSessionCreate(BaseModel):
    title: str
    session_date: Optional[datetime] = None
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    recording_override: str = "inherit"
    override_note: Optional[str] = None

class LectureSessionUpdate(BaseModel):
    title: Optional[str] = None
    session_date: Optional[datetime] = None
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    recording_override: Optional[str] = None
    override_note: Optional[str] = None

class LectureSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    course_id: str
    title: str
    session_date: Optional[datetime] = None
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    recording_override: str
    override_note: Optional[str] = None
    revoked_at: Optional[datetime] = None
    created_by: Optional[str] = None
    created_at: datetime

class RecordingRequestCreate(BaseModel):
    course_id: str
    title: str
    reason: Optional[str] = None
    consent_scope: str = "single_session"

class RecordingRequestAction(BaseModel):
    rejection_reason: Optional[str] = None
    consent_scope: Optional[str] = None

class CaptureAuthorizeResponse(BaseModel):
    allowed: bool
    code: str
    message: str
    course_id: Optional[str] = None
    recording_request_id: Optional[str] = None
    consent_scope: Optional[str] = None
    course_code: Optional[str] = None
    course_title: Optional[str] = None
    lecture_session_id: Optional[str] = None
    lecturer: Optional[dict] = None

class RecordingRequestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    course_id: str
    student_id: str
    lecturer_id: Optional[str] = None
    title: str
    reason: Optional[str] = None
    status: str
    consent_scope: str
    expires_at: Optional[datetime] = None
    consumed_at: Optional[datetime] = None
    consumed_lecture_id: Optional[str] = None
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    rejection_reason: Optional[str] = None
    created_at: datetime
    student_email: Optional[str] = None
    course_code: Optional[str] = None
    course_title: Optional[str] = None

class RoleUpdate(BaseModel):
    role: str

class StatusUpdate(BaseModel):
    is_active: bool

class SystemConfigUpdate(BaseModel):
    configs: dict[str, str]

class AuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    actor_id: Optional[str] = None
    action: str
    target_type: str
    target_id: Optional[str] = None
    metadata_json: Optional[Any] = None
    created_at: datetime

class CourseMaterialCreate(BaseModel):
    title: str
    file_url: str
    material_type: str = "document"

class CourseMaterialResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    course_id: str
    uploaded_by: str
    title: str
    file_url: str
    material_type: str
    created_at: datetime

class PortalField(BaseModel):
    name: str
    label: str
    placeholder: Optional[str] = None
    required: bool = True

class PortalAction(BaseModel):
    id: str
    label: str
    method: str
    path: str
    body: Optional[dict[str, Any]] = None
    style: str = "primary"
    form: Optional[List[PortalField]] = None

class PortalCard(BaseModel):
    id: str
    title: str
    lines: List[str] = []
    actions: List[PortalAction] = []

class PortalSection(BaseModel):
    id: str
    title: str
    empty: Optional[str] = None
    cards: List[PortalCard] = []

class PortalScreen(BaseModel):
    role: str
    title: str
    subtitle: str
    sections: List[PortalSection]
