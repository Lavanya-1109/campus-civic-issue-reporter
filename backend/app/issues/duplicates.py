"""
Duplicate detection for new issue reports.

Implements the three-signal heuristic described in the project report
(Implementation Details -> Module 1) and README ("Duplicate Detection"):

1. Location match   -- exact (case/whitespace-insensitive) match on
                       building and floor, fuzzy match on area/room.
2. Department match -- a new report is only compared against issues
                       already routed to the same department.
3. Description similarity -- TF-IDF cosine similarity between the new
                       report's title+description and each candidate's.

Only *open* issues (status != finished) are compared -- a resolved issue
recurring is a new problem, not a duplicate.

Signals 1 (building/floor) and 2 are hard filters applied in SQL (the
"bucket", served by idx_issues_dept_status / idx_issues_location). Within
the bucket, area/room similarity and text similarity are blended into one
score. The weights are chosen so that no single weak signal can flag a
duplicate on its own: an identical room with unrelated text scores at most
AREA_WEIGHT (0.30), below the default threshold.

The system never auto-merges or rejects: candidates are shown to the
reporter, who decides (upvote vs. file as new). That decision is logged
to duplicate_checks by the routes in routes.py.

The scoring functions below are pure Python (no DB access), so they can be
unit-tested without Postgres.
"""

import math
import re
from collections import Counter
from difflib import SequenceMatcher

from sqlalchemy import func

from app.db import Issue, IssueStatus, db_session

TEXT_WEIGHT = 0.70
AREA_WEIGHT = 0.30
DEFAULT_THRESHOLD = 0.45
MAX_CANDIDATES = 3

# Small, domain-agnostic stopword list -- enough to stop "the"/"is"/"in"
# from making two unrelated reports look similar.
STOPWORDS = frozenset(
    """
    a an the and or but if of at by for with about against between into
    through during before after above below to from up down in out on off
    over under again further then once here there when where why how all
    any both each few more most other some such no nor not only own same
    so than too very can will just should now is are was were be been
    being have has had having do does did doing i me my we our you your he
    him his she her it its they them their this that these those am please
    also near room floor since still been getting got keeps keep issue
    problem
    """.split()
)

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def _stem(token: str) -> str:
    """Very light suffix stripping so "leaking"/"leaks"/"leaked" and "fan"/
    "fans" line up. Deliberately crude -- good enough for short reports
    without pulling in an NLP dependency."""
    for suffix in ("ing", "ed", "es", "s"):
        if len(token) > len(suffix) + 2 and token.endswith(suffix):
            return token[: -len(suffix)]
    return token


def tokenize(text: str) -> list[str]:
    return [
        _stem(t)
        for t in _TOKEN_RE.findall((text or "").lower())
        if t not in STOPWORDS and len(t) > 1
    ]


def normalize_location(value: str) -> str:
    """'  Hostel-3 ' -> 'hostel 3'. Used for both the SQL equality filter on
    building/floor and the fuzzy area/room comparison."""
    return " ".join(_TOKEN_RE.findall((value or "").lower()))


def _room_numbers(value: str) -> set[str]:
    return set(re.findall(r"\d+", normalize_location(value)))


def rooms_conflict(a: str, b: str) -> bool:
    """True when both area strings name room numbers and none match --
    "Room 204" vs "Room 206" are different places however similar the
    descriptions are (two broken fans in neighbouring rooms are two issues)."""
    a_nums, b_nums = _room_numbers(a), _room_numbers(b)
    return bool(a_nums and b_nums and not (a_nums & b_nums))


def area_similarity(a: str, b: str) -> float:
    a_norm, b_norm = normalize_location(a), normalize_location(b)
    if not a_norm or not b_norm:
        return 0.0
    if a_norm == b_norm:
        return 1.0
    if rooms_conflict(a_norm, b_norm):
        return 0.0
    ratio = SequenceMatcher(None, a_norm, b_norm).ratio()
    # A shared room number is the strongest part of an area string:
    # "Room 204" vs "Lab-204" is very likely the same place.
    if _room_numbers(a_norm) & _room_numbers(b_norm):
        ratio = max(ratio, 0.8)
    return ratio


def tfidf_cosine_scores(query_text: str, documents: list[str]) -> list[float]:
    """Cosine similarity between query_text and each document, using TF-IDF
    weights computed over (documents + query). Returns one score in [0, 1]
    per document, in order."""
    query_tokens = tokenize(query_text)
    doc_tokens = [tokenize(d) for d in documents]
    if not query_tokens or not documents:
        return [0.0] * len(documents)

    corpus = doc_tokens + [query_tokens]
    n_docs = len(corpus)
    df = Counter()
    for tokens in corpus:
        df.update(set(tokens))
    # Smoothed IDF (as in scikit-learn) so a term present in every document
    # still carries some weight -- important when the bucket is tiny (often
    # just one or two open issues in the same room).
    idf = {term: math.log((1 + n_docs) / (1 + count)) + 1 for term, count in df.items()}

    def vector(tokens):
        tf = Counter(tokens)
        return {term: count * idf[term] for term, count in tf.items()}

    def norm(vec):
        return math.sqrt(sum(w * w for w in vec.values()))

    q_vec = vector(query_tokens)
    q_norm = norm(q_vec)
    scores = []
    for tokens in doc_tokens:
        d_vec = vector(tokens)
        d_norm = norm(d_vec)
        if not d_vec or q_norm == 0 or d_norm == 0:
            scores.append(0.0)
            continue
        dot = sum(w * d_vec.get(term, 0.0) for term, w in q_vec.items())
        scores.append(dot / (q_norm * d_norm))
    return scores


def score_candidates(new_report: dict, candidates: list, threshold: float) -> list[tuple]:
    """Scores bucket candidates (Issue-like objects with title, description,
    area_room) against new_report (dict with title, description, area_room).
    Returns [(issue, score), ...] at or above threshold, best first."""
    if not candidates:
        return []
    query_text = f"{new_report.get('title', '')} {new_report.get('description', '')}"
    text_scores = tfidf_cosine_scores(
        query_text, [f"{c.title} {c.description}" for c in candidates]
    )
    scored = []
    for issue, text_score in zip(candidates, text_scores):
        if rooms_conflict(new_report.get("area_room", ""), issue.area_room):
            continue
        area_score = area_similarity(new_report.get("area_room", ""), issue.area_room)
        score = TEXT_WEIGHT * text_score + AREA_WEIGHT * area_score
        if score >= threshold:
            scored.append((issue, round(min(score, 1.0), 4)))
    scored.sort(key=lambda pair: pair[1], reverse=True)
    return scored


def find_duplicate_candidates(
    *,
    department_id,
    building: str,
    floor: str,
    area_room: str,
    title: str,
    description: str,
    threshold: float = DEFAULT_THRESHOLD,
    limit: int = MAX_CANDIDATES,
) -> list[tuple]:
    """Runs the bucket query (same department, same building+floor, still
    open) and scores what comes back. Returns [(Issue, score), ...]."""
    bucket = (
        db_session.query(Issue)
        .filter(
            Issue.department_id == department_id,
            Issue.status != IssueStatus.finished,
            func.lower(func.trim(Issue.building)) == (building or "").strip().lower(),
            func.lower(func.trim(Issue.floor)) == str(floor or "").strip().lower(),
        )
        .all()
    )
    new_report = {"title": title, "description": description, "area_room": area_room}
    return score_candidates(new_report, bucket, threshold)[:limit]


def similarity_to_issue(issue, title: str, description: str, area_room: str) -> float:
    """Score of one specific issue against a would-be report -- used when
    logging an 'upvoted' decision so the stored similarity_score is computed
    server-side rather than trusted from the client."""
    scored = score_candidates(
        {"title": title, "description": description, "area_room": area_room},
        [issue],
        threshold=0.0,
    )
    return scored[0][1] if scored else 0.0
