# Courses: progress

Branch `feat/courses`, from 9d5d718 (= origin/main).
Brief (owner, 2026-12-12): an admin-only Courses section that runs a self-paced
course as a web app. v0 ships the shell and runs Module 0 of "Running Mechanics
and Physics" end to end; later modules arrive as content only. The content
package (`courses-content/`) is private and never committed.

## Order

- [x] (a) `courses-content/` in .gitignore (checked with `git check-ignore`); package placed at the repo root
- [x] (b) pure libraries + suites: validator, grading, stride model, maths protection, import plan (courses/lib/, courses/*.test.js, made-up fixture in courses/test-fixture/)
- [x] (c) Firestore rules for courses/* and users/{uid}/course* (emulator, project demo-courses: 23 checks, admin yes; other account, signed out and admin-on-another-user no; existing user-doc read and catch-all unchanged)
- [x] (d) /admin/courses/ import page (browser check pending, see g)
- [x] (e) /courses/ shell: course, module, lesson, test views; widgets (browser check pending, see g)
- [ ] (f) docs/courses.md, AGENTS.md, account page link, npm test green
- [ ] (g) local checks: validator and real render libraries over the real package; browser check
- [ ] report

## Decisions

## To go live (owner)
