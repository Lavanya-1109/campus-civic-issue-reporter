"""Unit tests for the pure scoring functions in app/issues/duplicates.py.
These need no database."""

import pytest

from app.issues.duplicates import (
    area_similarity,
    normalize_location,
    rooms_conflict,
    tfidf_cosine_scores,
    tokenize,
)


def test_tokenize_drops_stopwords_and_stems():
    assert tokenize("The tap is leaking in the washroom") == ["tap", "leak", "washroom"]


def test_normalize_location_ignores_case_and_punctuation():
    assert normalize_location("  Hostel-3 ") == "hostel 3"


@pytest.mark.parametrize(
    "a, b, expected",
    [
        ("Room 204", "Room 206", True),   # different rooms
        ("Room 204", "Lab-204", False),   # same room number
        ("Common Room", "Room 204", False),  # only one side has a number
    ],
)
def test_rooms_conflict(a, b, expected):
    assert rooms_conflict(a, b) is expected


def test_area_similarity_identical_and_conflicting():
    assert area_similarity("LT-101", "lt 101") == 1.0
    assert area_similarity("Room 204", "Room 301") == 0.0
    assert area_similarity("Room 204", "Lab-204") >= 0.8


def test_tfidf_reworded_report_scores_higher_than_unrelated():
    existing = [
        "Projector not working in LT-101, lectures disrupted",
        "Ceiling fan stopped rotating",
    ]
    scores = tfidf_cosine_scores("projector in LT-101 does not turn on", existing)
    assert scores[0] > 0.3
    assert scores[0] > scores[1]


def test_tfidf_empty_query_scores_zero():
    assert tfidf_cosine_scores("the and of", ["Leaking tap"]) == [0.0]
