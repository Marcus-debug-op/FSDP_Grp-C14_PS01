import request from "supertest";
import app from "../app.js";
import { bearer } from "./helpers/auth.js";
import * as fx from "./helpers/fixtures.js";

const api = request(app);
let admin, east, west, chief, sensei2, sensei3, sensei4, ada, ben, days;

beforeAll(async () => {
  admin = await fx.makeUser("admin", "Jest Admin");
  chief = await fx.makeUser("instructor", "Jest Sensei One");
  sensei2 = await fx.makeUser("instructor", "Jest Sensei Two");
  sensei3 = await fx.makeUser("instructor", "Jest Sensei Three");
  sensei4 = await fx.makeUser("instructor", "Jest Sensei Four");
  east = await fx.makeCentre("Jest Dojo East");
  west = await fx.makeCentre("Jest Dojo West");
  ada = await fx.makeStudent("Jest Ada", { credits: 10, centreId: east.id });
  ben = await fx.makeStudent("Jest Ben", { credits: 10, centreId: east.id });
  days = await fx.openWeekdays(8);
});

afterAll(async () => {
  await fx.cleanUp();
});

function schedule(body) {
  return api.post("/api/admin/private-lessons").set(bearer(admin)).send(body);
}

describe("Admin access", () => {
  test("J1 admin routes block anyone who is not an admin", async () => {
    await api.get("/api/admin/private-lessons").expect(401);
    await api.get("/api/admin/private-lessons").set(bearer(ada)).expect(403);
    await api.get("/api/admin/private-lessons").set(bearer(chief)).expect(403);
    await api.get("/api/admin/private-lessons").set(bearer(admin)).expect(200);
  });
});

describe("Private lessons", () => {
  let lessonId;

  test("J2 scheduling a private lesson with a free instructor takes 3 credits", async () => {
    const before = await fx.creditsOf(ada.id);
    const res = await schedule({ studentId: ada.id, centreId: east.id, instructorId: sensei2.id, date: days[0], startTime: "10:00", endTime: "11:00" });
    expect(res.status).toBe(201);
    expect(res.body.lesson.status).toBe("scheduled");
    lessonId = res.body.lesson.id;
    expect(await fx.creditsOf(ada.id)).toBe(before - 3);
  });

  test("J3 the same instructor cannot be booked for an overlapping time", async () => {
    const res = await schedule({ studentId: ben.id, centreId: east.id, instructorId: sensei2.id, date: days[0], startTime: "10:30", endTime: "11:30" });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Sensei Two/);
  });

  test("J4 an instructor needs 1 hour 30 minutes to travel between dojos", async () => {
    await fx.makeSession({ centreId: west.id, instructorId: sensei3.id, date: days[1], start: "09:00", end: "10:00" });
    const tooClose = await schedule({ studentId: ben.id, centreId: east.id, instructorId: sensei3.id, date: days[1], startTime: "10:30", endTime: "11:30" });
    expect(tooClose.status).toBe(409);
    const enoughGap = await schedule({ studentId: ben.id, centreId: east.id, instructorId: sensei3.id, date: days[1], startTime: "11:30", endTime: "12:30" });
    expect(enoughGap.status).toBe(201);
  });

  test("J5 cancelling a private lesson gives the credits back", async () => {
    const before = await fx.creditsOf(ada.id);
    const res = await api.patch(`/api/admin/private-lessons/${lessonId}/cancel`).set(bearer(admin)).send({ adminNote: "Jest cancel" });
    expect(res.status).toBe(200);
    expect(await fx.creditsOf(ada.id)).toBe(before + 3);
  });
});

describe("Dojo closures", () => {
  test("J6 closing a dojo cancels that day's classes and private lessons and refunds students", async () => {
    const day = days[2];
    const session = await fx.makeSession({ centreId: east.id, instructorId: chief.id, date: day, start: "19:00", end: "20:00" });
    await fx.bookSeat(ada.id, session.id);
    const lesson = await schedule({ studentId: ada.id, centreId: east.id, instructorId: sensei2.id, date: day, startTime: "10:00", endTime: "11:00" });
    expect(lesson.status).toBe(201);
    const before = await fx.creditsOf(ada.id);

    const res = await api.post("/api/admin/closures").set(bearer(admin)).send({ date: day, centreId: east.id, reason: "Jest maintenance" });
    expect(res.status).toBe(201);

    const [cls] = await fx.query("SELECT status FROM class_sessions WHERE id = $1", [session.id]);
    const [pl] = await fx.query("SELECT status FROM private_lessons WHERE id = $1", [lesson.body.lesson.id]);
    expect(cls.status).toBe("cancelled");
    expect(pl.status).toBe("cancelled");
    expect(await fx.creditsOf(ada.id)).toBe(before + 4);
  });

  test("J7 students cannot book a class on a closed day", async () => {
    const day = days[3];
    const session = await fx.makeSession({ centreId: east.id, instructorId: chief.id, date: day, start: "19:00", end: "20:00" });
    await fx.closeDay(east.id, day, "Jest repairs");
    const res = await api.post(`/api/student/lessons/${session.id}/book`).set(bearer(ben)).send({});
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/closed/i);
  });

  test("J7b admin cannot schedule a private lesson on a closed day", async () => {
    const res = await schedule({ studentId: ben.id, centreId: east.id, instructorId: sensei4.id, date: days[3], startTime: "10:00", endTime: "11:00" });
    expect(res.status).toBe(409);
  });
});

describe("Grading panels", () => {
  test("J8 a panel can have at most 3 instructors besides the chief examiner", async () => {
    const extra = await fx.makeUser("instructor", "Jest Sensei Five");
    const res = await api.post("/api/admin/grading-sessions").set(bearer(admin)).send({
      centreId: east.id,
      gradingDate: days[4],
      startTime: "10:00",
      registrationClosesOn: fx.addDays(days[4], -7),
      minBeltId: 2,
      maxBeltId: 3,
      examinerId: chief.id,
      panelIds: [sensei2.id, sensei3.id, sensei4.id, extra.id],
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/up to 3/);
  });

  test("J9 a private grading only shows for the student it was made for", async () => {
    const res = await api.post("/api/admin/private-gradings").set(bearer(admin)).send({
      studentId: ada.id,
      centreId: east.id,
      gradingDate: days[5],
      startTime: "10:00",
      examinerId: chief.id,
      panelIds: [sensei4.id],
    });
    expect(res.status).toBe(201);
    const gradingId = res.body.session.id;

    const mine = await api.get("/api/grading/eligibility").set(bearer(ada)).expect(200);
    const theirs = await api.get("/api/grading/eligibility").set(bearer(ben)).expect(200);
    expect(mine.body.nextGrading?.id).toBe(gradingId);
    expect(theirs.body.nextGrading?.id).not.toBe(gradingId);
  });
});

describe("Cover requests", () => {
  test("J10 the instructor who already teaches at that dojo is suggested for cover", async () => {
    const day = days[6];
    const session = await fx.makeSession({ centreId: west.id, instructorId: chief.id, date: day, start: "12:00", end: "13:00" });
    await fx.sessionOnClass({ classId: session.class_id, centreId: west.id, instructorId: sensei4.id, date: fx.addDays(day, -7), start: "19:00", end: "20:00" });
    const [cover] = await fx.query(
      "INSERT INTO cover_requests (session_id, instructor_id, reason) VALUES ($1, $2, 'Jest leave') RETURNING id",
      [session.id, chief.id]
    );

    const res = await api.get(`/api/admin/cover-requests/${cover.id}/availability`).set(bearer(admin)).expect(200);
    expect(res.body.suggestedId).toBe(sensei4.id);
    const pick = res.body.instructors.find((i) => i.id === sensei4.id);
    expect(pick.fit.reasons.join(" ")).toMatch(/Teaches at/);
  });
});
