import re
import uuid

from flask import Blueprint, current_app, g, jsonify, request
from sqlalchemy.exc import IntegrityError

from app.auth.decorators import load_current_user, role_required
from app.db import (
    Category,
    Department,
    DuplicateCheck,
    DuplicateDecision,
    Issue,
    IssuePriority,
    IssueStatus,
    StatusHistory,
    Upvote,
    User,
    db_session,
)
from app.errors import ApiError
from app.issues.duplicates import find_duplicate_candidates, similarity_to_issue
from app.notifications.service import (
    notify_escalation,
    notify_new_report,
    notify_status_change,
    notify_upvote,
)

bp = Blueprint("issues", __name__, url_prefix="/api/issues")

# Status only ever moves forward one step at a time -- Reported -> Ongoing
# -> Finished, per the project spec's lifecycle. Postgres's enum type
# can't see the previous row's value in a CHECK constraint (noted in
# database/SCHEMA_DESIGN.md #3), so this is enforced here instead.
STATUS_ORDER = [IssueStatus.reported, IssueStatus.ongoing, IssueStatus.finished]


def issue_to_dict(issue: Issue, upvoted_by_me: bool = False) -> dict:
    next_index = STATUS_ORDER.index(issue.status) + 1
    return {
        "id": str(issue.issue_id),
        "title": issue.title,
        "description": issue.description,
        "photo_url": issue.photo_url,
        "building": issue.building,
        "floor": issue.floor,
        "area_room": issue.area_room,
        "status": issue.status.value,
        # The only status this issue could legally move to next via PATCH
        # .../status, or null if it's already 'finished' -- lets the
        # frontend offer just that one option instead of guessing the
        # backend's transition rule.
        "next_status": STATUS_ORDER[next_index].value if next_index < len(STATUS_ORDER) else None,
        "priority": issue.priority.value,
        "upvote_count": issue.upvote_count,
        "upvoted_by_me": upvoted_by_me,
        "was_department_overridden": issue.was_department_overridden,
        "department": {"id": str(issue.department_id), "name": issue.department.name},
        "category": {"id": str(issue.category_id), "name": issue.category.name},
        "reporter": {"id": str(issue.reporter_id), "name": issue.reporter.name},
        "created_at": issue.created_at.isoformat(),
        "updated_at": issue.updated_at.isoformat(),
        "resolved_at": issue.resolved_at.isoformat() if issue.resolved_at else None,
    }


def scoped_department_id(user, requested_department_id):
    """Turns a client-supplied ?department_id= into the department_id an
    issues query should actually filter by, given who's asking:

    - administrator: always their own department, no matter what (or
      nothing) was requested -- this is what stops a department admin
      from browsing another department's queue, matching the frontend's
      own data-department scoping in assets/shared.js.
    - super_admin / student / faculty: the requested filter, or None
      (no filter -- see everything) if none was given.
    """
    if user["role"] == "administrator":
        return user["department_id"]
    return requested_department_id


@bp.get("")
def list_issues():
    user = load_current_user()

    query = db_session.query(Issue)

    department_id = scoped_department_id(user, request.args.get("department_id"))
    if department_id:
        query = query.filter(Issue.department_id == department_id)

    status = request.args.get("status")
    if status:
        try:
            query = query.filter(Issue.status == IssueStatus(status))
        except ValueError:
            raise ApiError(f"invalid status '{status}'")

    category_id = request.args.get("category_id")
    if category_id:
        query = query.filter(Issue.category_id == category_id)

    if request.args.get("mine") == "true":
        query = query.filter(Issue.reporter_id == user["user_id"])

    # Most-upvoted first within each status, matching the spec's "surface
    # most-reported issues first" for public listings; newest first as a
    # tiebreaker.
    query = query.order_by(Issue.upvote_count.desc(), Issue.created_at.desc())
    issues = query.all()

    # One query for "which of these did I upvote" instead of one per card.
    upvoted_ids = set()
    if user["role"] in ("student", "faculty") and issues:
        rows = (
            db_session.query(Upvote.issue_id)
            .filter(
                Upvote.user_id == user["user_id"],
                Upvote.issue_id.in_([i.issue_id for i in issues]),
            )
            .all()
        )
        upvoted_ids = {row[0] for row in rows}

    return jsonify(
        [issue_to_dict(i, upvoted_by_me=i.issue_id in upvoted_ids) for i in issues]
    )


def _get_visible_issue(user, issue_id) -> Issue:
    try:
        issue_uuid = uuid.UUID(str(issue_id))
    except ValueError:
        raise ApiError("issue not found", 404)
    issue = db_session.get(Issue, issue_uuid)
    if issue is None:
        raise ApiError("issue not found", 404)
    if user["role"] == "administrator" and str(issue.department_id) != str(
        user["department_id"]
    ):
        raise ApiError("issue not found", 404)  # don't reveal other depts' issues exist
    return issue


@bp.get("/<issue_id>")
def get_issue(issue_id):
    user = load_current_user()
    issue = _get_visible_issue(user, issue_id)

    upvoted_by_me = (
        user["role"] in ("student", "faculty")
        and db_session.get(Upvote, (issue.issue_id, user["user_id"])) is not None
    )
    return jsonify(issue_to_dict(issue, upvoted_by_me=upvoted_by_me))


@bp.get("/<issue_id>/history")
def get_issue_history(issue_id):
    """Status timeline for one issue (status_history rows, oldest first),
    shown in the issue detail view opened from a notification."""
    user = load_current_user()
    issue = _get_visible_issue(user, issue_id)
    rows = (
        db_session.query(StatusHistory, User.name, User.role)
        .join(User, User.user_id == StatusHistory.changed_by)
        .filter(StatusHistory.issue_id == issue.issue_id)
        .order_by(StatusHistory.changed_at.asc())
        .all()
    )
    return jsonify(
        [
            {
                "old_status": h.old_status.value if h.old_status else None,
                "new_status": h.new_status.value,
                "changed_at": h.changed_at.isoformat(),
                "changed_by": {"name": name, "role": role.value},
            }
            for h, name, role in rows
        ]
    )


REPORT_REQUIRED_FIELDS = ["category_id", "title", "description", "building", "floor", "area_room"]

# Only accept photo URLs that our own /api/uploads endpoint handed out.
# photo_url is rendered straight into <img src> on every dashboard, so an
# arbitrary client-supplied string here would be an injection vector (and
# would let anyone hotlink arbitrary images into the feed).
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
LOCAL_PHOTO_URL_RE = re.compile(rf"^/api/uploads/{_UUID}\.(png|jpg|jpeg|webp|heic)$")


def _cloudinary_photo_url_re():
    """Matches URLs app/uploads/routes.py builds for *our* Cloudinary cloud
    and folder only, e.g. https://res.cloudinary.com/<cloud>/image/upload/
    f_auto,q_auto/v1712345678/civic-issue-reporter/<uuid>."""
    cloudinary_url = current_app.config.get("CLOUDINARY_URL") or ""
    cloud_name = cloudinary_url.rsplit("@", 1)[-1].split("?", 1)[0] if "@" in cloudinary_url else ""
    if not cloud_name:
        return None
    folder = re.escape(current_app.config["CLOUDINARY_FOLDER"])
    return re.compile(
        rf"^https://res\.cloudinary\.com/{re.escape(cloud_name)}/image/upload/"
        rf"f_auto,q_auto/v\d+/{folder}/{_UUID}$"
    )


def is_valid_photo_url(url: str) -> bool:
    if LOCAL_PHOTO_URL_RE.match(url):
        return True
    cloud_re = _cloudinary_photo_url_re()
    return bool(cloud_re and cloud_re.match(url))


def _validate_report_fields(data: dict):
    missing = [f for f in REPORT_REQUIRED_FIELDS if not str(data.get(f) or "").strip()]
    if missing:
        raise ApiError(f"missing required field(s): {', '.join(missing)}")


def _resolve_routing(data: dict):
    """Returns (category, department_id, was_overridden) for a report
    payload. Manual department override (README: "manual department
    selection alongside auto-suggested routing") -- default to the
    category's suggested department when the reporter didn't override it."""
    category = db_session.get(Category, data["category_id"])
    if category is None:
        raise ApiError("category not found", 404)

    requested_department_id = data.get("department_id")
    if requested_department_id:
        department = db_session.get(Department, requested_department_id)
        if department is None:
            raise ApiError("department not found", 404)
        department_id = department.department_id
        was_overridden = str(department_id) != str(category.department_id)
    else:
        department_id = category.department_id
        was_overridden = False
    return category, department_id, was_overridden


def _duplicate_candidates_for(data: dict, department_id):
    return find_duplicate_candidates(
        department_id=department_id,
        building=data["building"],
        floor=str(data["floor"]),
        area_room=data["area_room"],
        title=data["title"],
        description=data["description"],
        threshold=current_app.config["DUPLICATE_SIMILARITY_THRESHOLD"],
    )


def _candidates_to_json(candidates, user) -> list[dict]:
    upvoted_ids = set()
    if candidates:
        rows = (
            db_session.query(Upvote.issue_id)
            .filter(
                Upvote.user_id == user["user_id"],
                Upvote.issue_id.in_([issue.issue_id for issue, _ in candidates]),
            )
            .all()
        )
        upvoted_ids = {row[0] for row in rows}
    return [
        {
            "similarity_score": score,
            "issue": issue_to_dict(issue, upvoted_by_me=issue.issue_id in upvoted_ids),
        }
        for issue, score in candidates
    ]


@bp.post("/check-duplicates")
@role_required("student", "faculty")
def check_duplicates():
    """Read-only pre-submit check: given a would-be report, returns likely
    duplicates among open issues (best first). The frontend calls this
    before uploading the photo / creating the issue, so a reporter who ends
    up upvoting an existing issue never uploads anything. Nothing is
    logged here -- the reporter's decision is logged when they act on it
    (POST /api/issues with confirm_not_duplicate, or POST .../upvote with
    duplicate_of)."""
    user = g.current_user
    data = request.get_json(silent=True) or {}
    _validate_report_fields(data)
    _, department_id, _ = _resolve_routing(data)
    candidates = _duplicate_candidates_for(data, department_id)
    return jsonify({"duplicates": _candidates_to_json(candidates, user)})


@bp.post("")
@role_required("student", "faculty")
def create_issue():
    user = g.current_user
    data = request.get_json(silent=True) or {}

    _validate_report_fields(data)

    photo_url = data.get("photo_url") or None
    if photo_url and not is_valid_photo_url(photo_url):
        raise ApiError("photo_url must be a URL returned by POST /api/uploads")

    category, department_id, was_overridden = _resolve_routing(data)

    # Duplicate check at submission time (report §Module 1). Enforced here,
    # not just in the frontend: unless the reporter has explicitly seen the
    # candidates and chosen to file anyway, a likely duplicate gets a 409
    # carrying the candidates instead of a new row. Never auto-merged or
    # silently dropped -- the human always decides.
    candidates = _duplicate_candidates_for(data, department_id)
    if candidates and not data.get("confirm_not_duplicate"):
        raise ApiError(
            "This looks like it may already be reported.",
            409,
            payload={"duplicates": _candidates_to_json(candidates, user)},
        )

    issue = Issue(
        reporter_id=user["user_id"],
        category_id=category.category_id,
        department_id=department_id,
        was_department_overridden=was_overridden,
        title=data["title"].strip(),
        description=data["description"].strip(),
        photo_url=photo_url,
        building=data["building"].strip(),
        floor=str(data["floor"]).strip(),
        area_room=data["area_room"].strip(),
    )
    db_session.add(issue)
    db_session.flush()  # assigns issue.issue_id for the rows below

    # Reporter saw these candidates and rejected them -- log each one as
    # 'filed_as_new' so duplicate-detection precision (report §Evaluation)
    # can be computed from duplicate_checks.
    for matched_issue, score in candidates:
        db_session.add(
            DuplicateCheck(
                new_report_description=issue.description,
                matched_issue_id=matched_issue.issue_id,
                submitted_by=user["user_id"],
                similarity_score=score,
                decision=DuplicateDecision.filed_as_new,
            )
        )

    db_session.add(
        StatusHistory(
            issue_id=issue.issue_id,
            old_status=None,
            new_status=IssueStatus.reported,
            changed_by=user["user_id"],
        )
    )

    # Let the routed department's admin(s) know a new report landed.
    notify_new_report(issue, actor_id=user["user_id"])

    db_session.commit()
    return jsonify(issue_to_dict(issue)), 201


@bp.patch("/<issue_id>/status")
@role_required("administrator", "super_admin")
def update_status(issue_id):
    user = g.current_user
    issue = db_session.get(Issue, issue_id)
    if issue is None:
        raise ApiError("issue not found", 404)

    if user["role"] == "administrator" and str(issue.department_id) != str(
        user["department_id"]
    ):
        raise ApiError("issue not found", 404)

    data = request.get_json(silent=True) or {}
    new_status_raw = data.get("status")
    try:
        new_status = IssueStatus(new_status_raw)
    except ValueError:
        raise ApiError(
            f"status must be one of {[s.value for s in IssueStatus]}"
        )

    old_index = STATUS_ORDER.index(issue.status)
    new_index = STATUS_ORDER.index(new_status)
    if new_index != old_index + 1:
        raise ApiError(
            f"cannot move status from '{issue.status.value}' to "
            f"'{new_status.value}' -- status advances one step at a time "
            f"({' -> '.join(s.value for s in STATUS_ORDER)})"
        )

    old_status = issue.status
    issue.status = new_status
    if new_status == IssueStatus.finished:
        from datetime import datetime, timezone

        issue.resolved_at = datetime.now(timezone.utc)

    db_session.add(
        StatusHistory(
            issue_id=issue.issue_id,
            old_status=old_status,
            new_status=new_status,
            changed_by=user["user_id"],
        )
    )
    notify_status_change(issue, old_status, new_status, actor_id=user["user_id"])

    db_session.commit()
    return jsonify(issue_to_dict(issue))


@bp.post("/<issue_id>/upvote")
@role_required("student", "faculty")
def upvote(issue_id):
    user = g.current_user
    issue = db_session.get(Issue, issue_id)
    if issue is None:
        raise ApiError("issue not found", 404)

    existing = db_session.get(Upvote, (issue.issue_id, user["user_id"]))
    if existing is not None:
        raise ApiError("already upvoted", 409)

    db_session.add(Upvote(issue_id=issue.issue_id, user_id=user["user_id"]))
    try:
        # Flush so the AFTER INSERT trigger (trg_upvotes_sync_count) runs
        # and updates issues.upvote_count before we read it back below --
        # all still inside the one transaction this request commits at
        # the end, per database/SCHEMA_DESIGN.md #3 ("casting an upvote
        # -> possibly escalating" must be atomic).
        db_session.flush()
    except IntegrityError:
        # Two requests for the same user+issue raced past the check
        # above (a genuine double-click, a flaky client retry, or two
        # open tabs) -- upvotes.PRIMARY KEY (issue_id, user_id) is what
        # actually prevents the duplicate row; this just turns the loser
        # of that race into a clean 409 instead of a raw 500.
        db_session.rollback()
        raise ApiError("already upvoted", 409)
    db_session.refresh(issue)

    # Upvote came from the duplicate prompt ("this is already reported --
    # upvote it instead"): log the reporter's decision. The score is
    # recomputed server-side from the would-be report rather than trusted
    # from the client.
    duplicate_of = (request.get_json(silent=True) or {}).get("duplicate_of")
    from_duplicate = isinstance(duplicate_of, dict) and bool(
        str(duplicate_of.get("description") or "").strip()
    )
    if from_duplicate:
        db_session.add(
            DuplicateCheck(
                new_report_description=str(duplicate_of["description"]).strip(),
                matched_issue_id=issue.issue_id,
                submitted_by=user["user_id"],
                similarity_score=similarity_to_issue(
                    issue,
                    title=str(duplicate_of.get("title") or ""),
                    description=str(duplicate_of["description"]),
                    area_room=str(duplicate_of.get("area_room") or ""),
                ),
                decision=DuplicateDecision.upvoted,
            )
        )

    if (
        issue.priority == IssuePriority.normal
        and issue.upvote_count >= issue.category.escalation_threshold
    ):
        issue.priority = IssuePriority.high
        notify_escalation(issue, actor_id=user["user_id"])

    notify_upvote(issue, actor_id=user["user_id"], from_duplicate=from_duplicate)

    db_session.commit()
    return jsonify(issue_to_dict(issue, upvoted_by_me=True)), 201


@bp.delete("/<issue_id>/upvote")
@role_required("student", "faculty")
def remove_upvote(issue_id):
    user = g.current_user
    existing = db_session.get(Upvote, (issue_id, user["user_id"]))
    if existing is None:
        raise ApiError("you haven't upvoted this issue", 404)

    db_session.delete(existing)
    db_session.flush()

    issue = db_session.get(Issue, issue_id)
    db_session.refresh(issue)
    # Deliberately not de-escalating priority back to 'normal' here --
    # once an issue is flagged High Priority that fact stays true (it did
    # cross the threshold at some point), matching how escalation is
    # described as a one-way flag in the schema design notes.

    db_session.commit()
    return jsonify(issue_to_dict(issue, upvoted_by_me=False))
