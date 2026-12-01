# Week 2 : Duplicate Detection

## Task

Implemented duplicate detection at submission time (`backend/app/issues/duplicates.py`).

## Work Done

+  Filtered candidates to open issues in the same department, building and floor.
+  Scored each candidate as 0.70 x TF-IDF text similarity + 0.30 x room similarity, with a 0.45 threshold.
+  Added a room-number veto so that "Room 204" and "Room 301" never match.
+  Built the duplicate prompt in the UI ("Upvote this instead" / "Not the same - submit as new") and logged each decision in `duplicate_checks`.

## Relevant Context

A strict threshold misses real duplicates, while a loose one annoys reporters with false matches.

## Key Observation

Weighting the signals so that an identical room alone scores at most 0.30 means no single weak signal can flag a duplicate.

## Outcome

Duplicate detection live; a re-worded report scores about 0.9 while unrelated text in the same room is not flagged.
