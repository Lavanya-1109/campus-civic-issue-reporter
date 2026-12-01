# Week 4 : End-Semester Report and Test Suite

## Task

Prepared the final report and the automated tests.

## Work Done

+  Wrote the end-semester report in LaTeX with UML diagrams, screenshots and test results.
+  Added the pytest suite in `backend/tests/`: 13 API tests (TC-01 to TC-19) and 8 duplicate-scoring unit tests.
+  Cleaned up the site footer and login page.

## Relevant Context

The test results in the report had to be repeatable by anyone, not only by a one-off script.

## Key Observation

Resetting a throwaway database before every run makes the tests independent of existing data.

## Outcome

Final report submitted; all 21 tests pass.
