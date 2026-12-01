"""
End-to-end API tests -- the test cases TC-01 to TC-19 in the project
report (Section 5.2). Requires TEST_DATABASE_URL (see conftest.py).
"""

import io
import uuid

from conftest import CATEGORY, DEPARTMENT, STUDENTS

SUPER_ADMIN = "superadmin@thapar.edu"
ADMIN_PLUMBING = "admin.plumbing@thapar.edu"
ADMIN_ELECTRICAL = "admin.electrical@thapar.edu"


def _create(client, headers, report):
    res = client.post("/api/issues", json=report, headers=headers)
    assert res.status_code == 201, res.get_json()
    return res.get_json()


# ---------------------------------------------------------------- auth / RBAC

def test_tc01_student_can_sign_up(client):
    res = client.post("/api/auth/signup", json={
        "name": "Test Student", "email": f"t{uuid.uuid4().hex[:6]}@thapar.edu",
        "password": "Str0ng-pass", "role": "student"})
    assert res.status_code == 201


def test_tc02_admin_cannot_self_sign_up(client):
    res = client.post("/api/auth/signup", json={
        "name": "X", "email": f"a{uuid.uuid4().hex[:6]}@thapar.edu",
        "password": "Str0ng-pass", "role": "administrator"})
    assert res.status_code == 400


def test_tc03_wrong_password_rejected(client):
    res = client.post("/api/auth/login", json={"email": STUDENTS[0], "password": "wrong"})
    assert res.status_code == 401


def test_tc04_api_requires_jwt(client):
    assert client.get("/api/issues").status_code == 401


# ---------------------------------------------------------- reporting/routing

def test_tc05_issue_routed_by_category(client, login, new_report):
    issue = _create(client, login(STUDENTS[0]), new_report())
    assert issue["department"]["id"] == DEPARTMENT["plumbing"]
    assert issue["status"] == "reported"


def test_tc06_manual_department_override(client, login, new_report):
    issue = _create(client, login(STUDENTS[0]), new_report(
        title="Broken window pane", description="Glass pane of the window is cracked",
        category_id=CATEGORY["structural"], department_id=DEPARTMENT["hostel"]))
    assert issue["department"]["id"] == DEPARTMENT["hostel"]
    assert issue["was_department_overridden"] is True


# --------------------------------------------------------- duplicate detection

def test_tc07_to_tc09_duplicate_flow(client, login, new_report):
    report = new_report()
    original = _create(client, login(STUDENTS[0]), report)
    other = login(STUDENTS[1])
    reworded = dict(report, title="Leaking water cooler",
                    description="water cooler leaking near staircase, floor slippery")

    # TC-07: candidate surfaced
    res = client.post("/api/issues/check-duplicates", json=reworded, headers=other)
    dups = res.get_json()["duplicates"]
    assert res.status_code == 200
    assert dups[0]["issue"]["id"] == original["id"]
    assert dups[0]["similarity_score"] >= 0.45

    # TC-08: direct submission is held back
    assert client.post("/api/issues", json=reworded, headers=other).status_code == 409

    # TC-09: reporter may still file it as new
    res = client.post("/api/issues", json=dict(reworded, confirm_not_duplicate=True), headers=other)
    assert res.status_code == 201


def test_tc10_unrelated_text_same_room_not_flagged(client, login, new_report):
    report = new_report()
    _create(client, login(STUDENTS[0]), report)
    unrelated = dict(report, title="Fan not working", description="ceiling fan stopped rotating")
    res = client.post("/api/issues/check-duplicates", json=unrelated, headers=login(STUDENTS[1]))
    assert res.get_json()["duplicates"] == []


# -------------------------------------------------------------- upvote/status

def test_tc11_second_upvote_rejected(client, login, new_report):
    issue = _create(client, login(STUDENTS[0]), new_report())
    voter = login(STUDENTS[1])
    assert client.post(f"/api/issues/{issue['id']}/upvote", headers=voter).status_code == 201
    assert client.post(f"/api/issues/{issue['id']}/upvote", headers=voter).status_code == 409


def test_tc12_to_tc15_status_rules(client, login, new_report):
    reporter = login(STUDENTS[0])
    issue = _create(client, reporter, new_report())
    url = f"/api/issues/{issue['id']}/status"

    # TC-12: students cannot change status
    assert client.patch(url, json={"status": "ongoing"}, headers=reporter).status_code == 403
    # TC-13: another department's admin cannot even see it
    assert client.patch(url, json={"status": "ongoing"}, headers=login(ADMIN_ELECTRICAL)).status_code == 404
    # TC-14: no skipping Reported -> Finished
    owner = login(ADMIN_PLUMBING)
    assert client.patch(url, json={"status": "finished"}, headers=owner).status_code == 400
    # TC-15: one step at a time is allowed
    res = client.patch(url, json={"status": "ongoing"}, headers=owner)
    assert res.status_code == 200 and res.get_json()["status"] == "ongoing"
    res = client.patch(url, json={"status": "finished"}, headers=owner)
    assert res.status_code == 200 and res.get_json()["resolved_at"]


def test_tc16_tc17_escalation_and_notifications(client, login, new_report):
    reporter = login(STUDENTS[0])
    issue = _create(client, reporter, new_report())
    super_admin = login(SUPER_ADMIN)
    before = client.get("/api/notifications/summary", headers=super_admin).get_json()["unread_count"]

    for email in STUDENTS[1:5]:  # 4 upvotes: still below the threshold of 5
        client.post(f"/api/issues/{issue['id']}/upvote", headers=login(email))
    assert client.get(f"/api/issues/{issue['id']}", headers=reporter).get_json()["priority"] == "normal"

    client.post(f"/api/issues/{issue['id']}/upvote", headers=login(STUDENTS[5]))  # 5th
    current = client.get(f"/api/issues/{issue['id']}", headers=reporter).get_json()
    assert current["upvote_count"] == 5 and current["priority"] == "high"
    after = client.get("/api/notifications/summary", headers=super_admin).get_json()["unread_count"]
    assert after > before

    # TC-17: the reporter hears about the upvotes and the escalation
    types = {n["type"] for n in client.get("/api/notifications", headers=reporter).get_json()["notifications"]}
    assert {"upvote_activity", "escalation"} <= types


# --------------------------------------------------------------- uploads/history

def test_tc18_fake_image_rejected(client, login):
    data = {"photo": (io.BytesIO(b"not really a png"), "photo.png")}
    res = client.post("/api/uploads", data=data, headers=login(STUDENTS[0]),
                      content_type="multipart/form-data")
    assert res.status_code == 400


def test_tc19_status_history_recorded(client, login, new_report):
    reporter = login(STUDENTS[0])
    issue = _create(client, reporter, new_report())
    client.patch(f"/api/issues/{issue['id']}/status", json={"status": "ongoing"}, headers=login(ADMIN_PLUMBING))
    res = client.get(f"/api/issues/{issue['id']}/history", headers=reporter)
    assert res.status_code == 200
    body = res.get_json()
    history = body["history"] if isinstance(body, dict) else body
    assert history[-1]["new_status"] == "ongoing"
