# Testing

We test the admin and instructor features three ways. Jest and Supertest check the backend rules, Playwright clicks through the real website, and Swagger lets us try each admin endpoint by hand. Every test runs against a separate Neon test branch so the live data is never touched.

## One-time setup

1. In Neon, create a branch from your main branch and call it `test`. Copy its connection string.
2. Create `backend/.env.test` with one line:

   ```
   TEST_DATABASE_URL=postgresql://...your test branch...
   ```

3. Install the new packages:

   ```
   cd backend
   npm install
   cd ../frontend
   npm install
   npx playwright install chromium
   ```

`.env.test` and `.env.e2e` are already ignored by git, so the passwords stay on your laptop.

## Jest and Supertest (backend rules)

```
cd backend
npm test
```

The tests create their own dojos, instructors and students named "Jest ...", run against the Express app directly (no server needs to be running), then delete everything they made. They refuse to run if `TEST_DATABASE_URL` is missing or the same as the live `DATABASE_URL`, and email is switched off while they run.

| # | Test | Expected |
| --- | --- | --- |
| J1 | Admin route with no token, a student token and an instructor token | 401, 403, 403 |
| J2 | Schedule a private lesson with a free instructor | 201 and 3 credits taken |
| J3 | Book the same instructor for an overlapping time | 409 naming the instructor |
| J4 | Instructor taught at another dojo until 10:00, lesson at 10:30 then at 11:30 | 409 then 201 |
| J5 | Cancel the private lesson | 3 credits given back |
| J6 | Close a dojo for a day with a class booking and a private lesson | Both cancelled, 4 credits refunded |
| J7 | Student books a class on a closed day | 409 saying the dojo is closed |
| J7b | Admin schedules a private lesson on a closed day | 409 |
| J8 | Grading with a chief examiner and 4 panel members | 400, up to 3 allowed |
| J9 | Private grading for one student | Only that student sees it |
| J10 | Cover request where one instructor already teaches at that dojo | That instructor is suggested |

The instructor tests (`tests/instructor.api.test.js`) cover the instructor pages and Aswin's leave feature.

| # | Test | Expected |
| --- | --- | --- |
| I1 | Instructor route with no token, a student token and an admin token | 401, 403, 403 |
| I2 | An instructor opens another instructor's class roster | 404 |
| I3 | Preview leave over two of their classes | Both listed as "will ask for cover" |
| I4 | Take that leave | 201, 2 cover requests opened, admins told |
| I5 | Take leave that overlaps it | 409 |
| I6 | Leave starting yesterday, ending before it starts, or longer than 3 months | 400 each time |
| I7 | Another instructor cancels the leave, then the owner cancels it | 404, then 200 with 2 cover requests withdrawn |
| I8 | Ask for cover with a 2-letter reason, then properly, then again | 400, 201, 409 |
| I9 | Ask for cover 3 hours before class | 400, needs 12 hours |
| I10 | Second instructor declines with no reason, accepts, accepts again | 400, 200, 409, and the class moves to them |
| I11 | Mark a student who isn't booked, a booked student, and a future class | 400, 200, 400 |
| I12 | Past lessons with offset -1, then normally | 400, then the class just marked is listed |

`npm test` runs both files. To run one, use `npm test -- instructor` or `npm test -- admin`.

## Playwright (through the website)

Create `frontend/.env.e2e`:

```
BASE_URL=http://localhost:5173
E2E_ADMIN_EMAIL=
E2E_ADMIN_PASSWORD=
E2E_INSTRUCTOR_EMAIL=
E2E_INSTRUCTOR_PASSWORD=
E2E_INSTRUCTOR_NAME=Instructor Elaine Ong
E2E_STUDENT_EMAIL=
E2E_STUDENT_PASSWORD=
E2E_ALLOW_WRITES=false
```

`E2E_INSTRUCTOR_NAME` must match the name in the admin's instructor list. The student needs at least 3 credits.

Start the backend (pointed at the test branch) and the frontend, then run:

```
cd frontend
npm run test:e2e
npm run test:e2e:report
```

| # | Flow | Changes data? |
| --- | --- | --- |
| P1 | Admin opens every sidebar page with no errors | No |
| P2 | Admin schedules a private lesson, the instructor accepts in a second browser, the admin sees Confirmed, then cancels it | Yes |
| P3 | Admin closes a dojo, the student sees the closure on Book Lessons, then the admin reopens it | Yes |
| P4 | Admin opens a grading's panel overview and clicks a candidate | No |
| P5 | Instructor opens every page and the Past lessons tab with no errors | No |
| P6 | Instructor takes leave on the Calendar, then cancels it | Yes |

P2, P3 and P6 only run when `E2E_ALLOW_WRITES=true`, so keep it `false` when testing the live site. To run the read-only tests against Vercel, set `BASE_URL=https://fsdp-grp-c14-ps-01.vercel.app`. The first sign in can take about a minute while Render wakes up.

## Swagger (manual)

Start the backend and open http://localhost:3000/api-docs. To use it on Render, open `/api-docs` on the Render address and pick the Render server at the top (put your Render address in `backend/docs/openapi.yaml` first).

1. Open POST /api/auth/login, press Try it out, sign in as the admin and copy the token.
2. Press Authorize, paste the token and close the box.
3. Try each admin endpoint and screenshot the response.
4. Sign in as a student, authorize with that token instead and try one admin endpoint again. It should answer 403.

Good ones to show: availability with a busy instructor (shows the clash), schedule a lesson at a clashing time (409), closures preview, and cover availability (shows the suggested instructor and why).

For the instructor endpoints, sign in as an instructor and authorize with that token. Good ones to show: leave preview, taking leave (then GET leave to see the cover requests waiting), a cover request with a 2-letter reason (400), and an admin token on an instructor endpoint (403).

## Manual checklist

| # | Check | Pass when |
| --- | --- | --- |
| M1 | Schedule a private lesson and open the instructor's email | The email arrives and its button opens the offer page |
| M2 | Open each admin page on a phone | Nothing is cut off and the menu opens |
| M3 | Fill in every date field on the admin pages | Dates show and type as dd/mm/yyyy |
| M4 | Open Closures and holidays | Singapore public holidays are listed |
| M5 | Three laptops as admin, instructor and student | An offer accepted on one shows on the others within a few seconds |
