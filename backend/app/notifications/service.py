"""
Notification generation for the four event types in the project report.

Every function here only *adds* rows to the current db_session -- the
calling route commits, so a notification is written in the same
transaction as the event that caused it (an upvote that escalates an
issue, and the escalation notice, either both happen or neither does).
"""

from datetime import datetime, timezone

from app.db import (
    Issue,
    IssueStatus,
    Notification,
    NotificationType,
    Upvote,
    User,
    UserRole,
    db_session,
)

STATUS_LABELS = {
    IssueStatus.reported: "Reported",
    IssueStatus.ongoing: "Ongoing",
    IssueStatus.finished: "Finished",
}


def _short(title: str, limit: int = 70) -> str:
    title = (title or "").strip()
    return title if len(title) <= limit else title[: limit - 1].rstrip() + "…"


def _add(user_ids, issue: Issue, ntype: NotificationType, message: str, exclude=()):
    """One notification per distinct recipient, never to the person who
    caused the event (exclude)."""
    skip = {str(u) for u in exclude if u}
    seen = set()
    for user_id in user_ids:
        key = str(user_id)
        if key in skip or key in seen:
            continue
        seen.add(key)
        db_session.add(
            Notification(user_id=user_id, issue_id=issue.issue_id, type=ntype, message=message)
        )


def _department_admin_ids(department_id):
    return [
        row[0]
        for row in db_session.query(User.user_id).filter(
            User.role == UserRole.administrator, User.department_id == department_id
        )
    ]


def _super_admin_ids():
    return [row[0] for row in db_session.query(User.user_id).filter(User.role == UserRole.super_admin)]


def _upvoter_ids(issue: Issue):
    return [row[0] for row in db_session.query(Upvote.user_id).filter(Upvote.issue_id == issue.issue_id)]


# --- new_report -> owning department's administrator(s) ----------------------

def notify_new_report(issue: Issue, actor_id):
    title = _short(issue.title)
    where = f"{issue.building}, Floor {issue.floor}, {issue.area_room}"
    routed = " (reporter chose your department manually)" if issue.was_department_overridden else ""
    recipients = _department_admin_ids(issue.department_id)
    if recipients:
        message = f'New {issue.category.name} report in your queue{routed}: "{title}" at {where}.'
    else:
        # No administrator provisioned for this department yet -- make sure
        # the report still reaches a human instead of nobody.
        recipients = _super_admin_ids()
        message = (
            f'New {issue.category.name} report for {issue.department.name}, which has no '
            f'administrator assigned: "{title}" at {where}.'
        )
    _add(recipients, issue, NotificationType.new_report, message, exclude=[actor_id])


# --- status_change -> reporter + upvoters ------------------------------------

def notify_status_change(issue: Issue, old_status: IssueStatus, new_status: IssueStatus, actor_id):
    title = _short(issue.title)
    dept = issue.department.name
    if new_status == IssueStatus.ongoing:
        reporter_msg = f'{dept} has started working on your report "{title}" (Reported → Ongoing).'
        follower_msg = f'Work has started on "{title}", an issue you upvoted (Reported → Ongoing).'
    elif new_status == IssueStatus.finished:
        reporter_msg = f'Your report "{title}" has been resolved by {dept} (Ongoing → Finished). Thanks for reporting!'
        follower_msg = f'"{title}", an issue you upvoted, has been resolved by {dept}.'
    else:
        old, new = STATUS_LABELS[old_status], STATUS_LABELS[new_status]
        reporter_msg = f'Your report "{title}" moved from {old} to {new}.'
        follower_msg = f'"{title}", an issue you upvoted, moved from {old} to {new}.'

    _add([issue.reporter_id], issue, NotificationType.status_change, reporter_msg, exclude=[actor_id])
    _add(
        _upvoter_ids(issue),
        issue,
        NotificationType.status_change,
        follower_msg,
        exclude=[actor_id, issue.reporter_id],
    )


# --- upvote_activity -> reporter ---------------------------------------------

def notify_upvote(issue: Issue, actor_id, from_duplicate: bool):
    """Tells the reporter about an upvote. A reporter whose issue is getting
    popular shouldn't get one notification per vote: while they still have
    an unread upvote notice for this issue, it is updated in place (new
    count, bumped timestamp) instead of a new row being added. Duplicate
    deflections always get their own row -- they're a distinct signal
    ("someone else hit the same problem")."""
    if str(issue.reporter_id) == str(actor_id):
        return  # upvoting your own report isn't news to you

    title = _short(issue.title)
    count = issue.upvote_count
    votes = f"{count} upvote{'s' if count != 1 else ''}"

    if from_duplicate:
        message = (
            f'Someone else reported the same problem and upvoted your report "{title}" '
            f"instead of filing a duplicate. It now has {votes}."
        )
        _add([issue.reporter_id], issue, NotificationType.upvote_activity, message)
        return

    message = f'Your report "{title}" now has {votes}.'
    existing = (
        db_session.query(Notification)
        .filter(
            Notification.user_id == issue.reporter_id,
            Notification.issue_id == issue.issue_id,
            Notification.type == NotificationType.upvote_activity,
            Notification.read_status.is_(False),
            ~Notification.message.like("Someone else reported%"),
        )
        .order_by(Notification.created_at.desc())
        .first()
    )
    if existing is not None:
        existing.message = message
        existing.created_at = datetime.now(timezone.utc)
    else:
        _add([issue.reporter_id], issue, NotificationType.upvote_activity, message)


# --- escalation -> super_admin(s), owning department, reporter ----------------

def notify_escalation(issue: Issue, actor_id):
    title = _short(issue.title)
    threshold = issue.category.escalation_threshold
    count = issue.upvote_count
    dept = issue.department.name

    _add(
        _super_admin_ids(),
        issue,
        NotificationType.escalation,
        f'Escalated to High Priority: "{title}" ({dept}) reached {count} upvotes, '
        f"crossing the {issue.category.name} threshold of {threshold}.",
    )
    _add(
        _department_admin_ids(issue.department_id),
        issue,
        NotificationType.escalation,
        f'"{title}" in your queue is now High Priority after reaching {count} upvotes.',
    )
    _add(
        [issue.reporter_id],
        issue,
        NotificationType.escalation,
        f'Your report "{title}" was escalated to High Priority — {count} people have backed it.',
        exclude=[actor_id],
    )
