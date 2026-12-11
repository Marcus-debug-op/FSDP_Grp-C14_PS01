# Testing

We test the admin, instructor and student features three ways. Jest and Supertest check the backend rules, Playwright clicks through the real website, and Swagger lets us try each admin endpoint by hand. Every test runs against a separate Neon test branch so the live data is never touched.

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

The student tests (`tests/student.api.test.js`) cover booking, 1-on-1 requests, QR code check-in, grading and the inbox.

| # | Test | Expected |
| --- | --- | --- |
| S1 | Student route with no token, an instructor token and an admin token | 401, 403, 403 |
| S2 | A student opens another student's record, then an admin does | 403, then 200 |
| S3 | Book a class, then book it again | 201 and 1 credit taken, then 409 |
| S4 | Cancel more than 24 hours before | Credit given back |
| S5 | Cancel 5 hours before, then confirm | 409 "late_cancel", then 200 and the credit is kept by the dojo |
| S6 | Book with no credits, with no membership, and into a full class | 409, 403, 409 |
| S7 | Ask for a 1-on-1 with a made-up time, with no credits, then 3 times in a row, then withdraw one | 400, 409, 201, 201, 409, then a new one works |
| S8 | Check in with a wrong code, when not booked, with the right code, then again | 400, 403, 201, 200 "already checked in" |
| S9 | Apply for a grading session that isn't offered to the student | 409 |
| S10 | Ask for a private grading before and after meeting the requirements, twice, then withdraw as another student and as themselves | 409, 201, 409, 404, 200 |
| S11 | Open their own record | Shows their belt |
| S12 | List notices and mark them read | Unread becomes 0 |

The payment tests (`tests/payment.api.test.js`) cover Stripe Checkout without going to Stripe. Stripe's "create checkout" call is swapped for a fake inside the test, and the webhooks are signed with a test secret, so no internet or Stripe keys are needed and no real or test money moves.

| # | Test | Expected |
| --- | --- | --- |
| PAY1 | Checkout with a made-up kind, an unknown package, and credits without a membership | 400, 404, 403, and Stripe is never called |
| PAY2 | Checkout for a credit package, sending a fake price of 1 cent | 201, a pending payment at the real database price, and Stripe gets that price |
| PAY3 | Webhook with a wrong signature | 400, payment still pending, no credits |
| PAY4 | Signed "checkout completed" webhook | Payment marked paid and the package's credits added |
| PAY5 | The same webhook again (Stripe retries) | Credits not added twice |
| PAY6 | Signed "card declined" webhook | Payment marked failed with "Your card was declined." |
| PAY7 | Another student looks up the payment | 404, while the owner sees it as paid |

`npm test` runs all four files. To run one, use `npm test -- payment`, `npm test -- student`, `npm test -- instructor` or `npm test -- admin`.

The full payment through Stripe's own page is checked by hand: run `npm run dev:stripe`, buy a credit package as a student, pay with card 4242 4242 4242 4242, any future date and any CVC, and check the credits go up.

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
| P7 | Student opens every student page with no errors | No |
| P8 | Student tries admin and instructor pages and is sent back to their dashboard | No |
| P9 | Student books a class on Book Lessons, then cancels it for free | Yes |
| P10 | Student asks for a 1-on-1 session, then withdraws it | Yes |

Each run signs in once per role at the start and reuses it, because the login only allows 30 tries per 15 minutes. If you still see "Too many attempts", wait 15 minutes or restart the backend. The saved sign-ins go in `frontend/e2e/.auth/`, which git ignores.

P2, P3, P6, P9 and P10 only run when `E2E_ALLOW_WRITES=true`, so keep it `false` when testing the live site. To run the read-only tests against Vercel, set `BASE_URL=https://fsdp-grp-c14-ps-01.vercel.app`. The first sign in can take about a minute while Render wakes up.

## Swagger (manual)

Start the backend and open http://localhost:3000/api-docs. To use it on Render, open `/api-docs` on the Render address and pick the Render server at the top (put your Render address in `backend/docs/openapi.yaml` first).

1. Open POST /api/auth/login, press Try it out, sign in as the admin and copy the token.
2. Press Authorize, paste the token and close the box.
3. Try each admin endpoint and screenshot the response.
4. Sign in as a student, authorize with that token instead and try one admin endpoint again. It should answer 403.

Good ones to show: availability with a busy instructor (shows the clash), schedule a lesson at a clashing time (409), closures preview, and cover availability (shows the suggested instructor and why).

For the instructor endpoints, sign in as an instructor and authorize with that token. Good ones to show: leave preview, taking leave (then GET leave to see the cover requests waiting), a cover request with a 2-letter reason (400), and an admin token on an instructor endpoint (403).

For the student endpoints, sign in as a student. Good ones to show: booking a class with no credits left (409), a late cancel (409 with "late_cancel"), a 1-on-1 request with a made-up time (400), the grading eligibility check, and a student token on an admin endpoint (403).

## Manual checklist

| # | Check | Pass when |
| --- | --- | --- |
| M1 | Schedule a private lesson and open the instructor's email | The email arrives and its button opens the offer page |
| M2 | Open each admin page on a phone | Nothing is cut off and the menu opens |
| M3 | Fill in every date field on the admin pages | Dates show and type as dd/mm/yyyy |
| M4 | Open Closures and holidays | Singapore public holidays are listed |
| M5 | Three laptops as admin, instructor and student | An offer accepted on one shows on the others within a few seconds |
