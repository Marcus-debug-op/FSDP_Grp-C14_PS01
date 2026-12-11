import request from "supertest";
import app from "../app.js";
import { bearer } from "./helpers/auth.js";
import * as fx from "./helpers/fixtures.js";

const api = request(app);
let admin, aiko, ben, dojo, student, days;

beforeAll(async () => {
  admin = await fx.makeUser("admin", "Jest Admin");
  aiko = await fx.makeUser("instructor", "Jest Sensei Aiko");
  ben = await fx.makeUser("instructor", "Jest Sensei Ben");
  dojo = await fx.makeCentre("Jest Dojo North");
  student = await fx.makeStudent("Jest Student Cara", { credits: 5, centreId: dojo.id });
  days = await fx.openWeekdays(6);
});

afterAll(async () => {
  await fx.cleanUp();
});

const as = (user) => bearer(user);

describe("Instructor access", () => {
  test("I1 instructor routes block anyone who is not an instructor", async () => {
    await api.get("/api/instructor/classes").expect(401);
    await api.get("/api/instructor/classes").set(as(student)).expect(403);
    await api.get("/api/instructor/classes").set(as(admin)).expect(403);
    await api.get("/api/instructor/classes").set(as(aiko)).expect(200);
  });

  test("I2 an instructor cannot open another instructor's roster", async () => {
    const session = await fx.makeSession({ centreId: dojo.id, instructorId: aiko.id, date: days[0], start: "19:00", end: "20:00" });
    await api.get(`/api/instructor/sessions/${session.id}/roster`).set(as(ben)).expect(404);
    await api.get(`/api/instructor/sessions/${session.id}/roster`).set(as(aiko)).expect(200);
  });
});

describe("Instructor leave", () => {
  let leaveId, sessions;
  const from = () => days[1];
  const to = () => fx.addDays(days[1], 2);

  beforeAll(async () => {
    sessions = [
      await fx.makeSession({ centreId: dojo.id, instructorId: aiko.id, date: from(), start: "19:00", end: "20:00" }),
      await fx.makeSession({ centreId: dojo.id, instructorId: aiko.id, date: to(), start: "10:00", end: "11:00" }),
    ];
  });

  test("I3 the leave preview lists the classes that will need cover", async () => {
    const res = await api.get("/api/instructor/leave/preview").query({ from: from(), to: to() }).set(as(aiko)).expect(200);
    expect(res.body.overlap).toBeNull();
    const ids = res.body.classes.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(sessions.map((s) => s.id)));
    expect(res.body.classes.every((c) => c.cover === "will_ask")).toBe(true);
  });

  test("I4 taking leave asks for cover for every class and tells the admins", async () => {
    const res = await api.post("/api/instructor/leave").set(as(aiko)).send({ from: from(), to: to(), reason: "Jest trip" });
    expect(res.status).toBe(201);
    expect(res.body.coverRequested).toBe(2);
    leaveId = res.body.leave.find((l) => l.startDate === from()).id;

    const covers = await fx.query("SELECT status, reason FROM cover_requests WHERE instructor_id = $1 AND session_id = ANY($2)", [aiko.id, sessions.map((s) => s.id)]);
    expect(covers).toHaveLength(2);
    expect(covers.every((c) => c.status === "open" && c.reason === "On leave: Jest trip")).toBe(true);

    const notices = await fx.query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'cover_request'", [admin.id]);
    expect(notices.length).toBeGreaterThan(0);
  });

  test("I5 leave cannot overlap leave already taken", async () => {
    const res = await api.post("/api/instructor/leave").set(as(aiko)).send({ from: to(), to: fx.addDays(to(), 1) });
    expect(res.status).toBe(409);
  });

  test("I6 leave dates are checked", async () => {
    const yesterday = (await fx.singaporeIn(-24)).date;
    await api.post("/api/instructor/leave").set(as(aiko)).send({ from: yesterday, to: from() }).expect(400);
    await api.post("/api/instructor/leave").set(as(aiko)).send({ from: to(), to: from() }).expect(400);
    await api.post("/api/instructor/leave").set(as(aiko)).send({ from: days[4], to: fx.addDays(days[4], 100) }).expect(400);
  });

  test("I7 only the instructor can cancel their leave, and cancelling withdraws the cover requests", async () => {
    await api.delete(`/api/instructor/leave/${leaveId}`).set(as(ben)).expect(404);

    const res = await api.delete(`/api/instructor/leave/${leaveId}`).set(as(aiko)).expect(200);
    expect(res.body.withdrawn).toBe(2);
    const open = await fx.query("SELECT 1 FROM cover_requests WHERE instructor_id = $1 AND session_id = ANY($2) AND status = 'open'", [aiko.id, sessions.map((s) => s.id)]);
    expect(open).toHaveLength(0);

    await api.delete(`/api/instructor/leave/${leaveId}`).set(as(aiko)).expect(404);
  });
});

describe("Can't make it and cover offers", () => {
  let session, coverId;

  test("I8 asking for cover needs a reason and can only be done once", async () => {
    session = await fx.makeSession({ centreId: dojo.id, instructorId: aiko.id, date: days[3], start: "19:00", end: "20:00" });
    const url = `/api/instructor/sessions/${session.id}/cover-request`;
    await api.post(url).set(as(aiko)).send({ reason: "no" }).expect(400);
    await api.post(url).set(as(aiko)).send({ reason: "Jest family event" }).expect(201);
    await api.post(url).set(as(aiko)).send({ reason: "Jest family event" }).expect(409);
    [{ id: coverId }] = await fx.query("SELECT id FROM cover_requests WHERE session_id = $1 AND status = 'open'", [session.id]);
  });

  test("I9 cover cannot be asked for less than 12 hours before class", async () => {
    const soon = await fx.singaporeIn(3);
    const close = await fx.makeSession({ centreId: dojo.id, instructorId: aiko.id, date: soon.date, start: soon.time, end: fx.addMinutes(soon.time, 60) });
    const res = await api.post(`/api/instructor/sessions/${close.id}/cover-request`).set(as(aiko)).send({ reason: "Jest feeling unwell" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/12 hours/);
  });

  test("I10 accepting a cover offer moves the class to the new instructor", async () => {
    await api.post(`/api/admin/cover-requests/${coverId}/offer`).set(as(admin)).send({ instructorId: ben.id }).expect(200);
    const offers = await api.get("/api/instructor/offers").set(as(ben)).expect(200);
    const offer = offers.body.offers.find((o) => o.kind === "cover" && o.date === days[3]);
    expect(offer).toBeDefined();

    await api.post(`/api/instructor/offers/${offer.id}/decline`).set(as(ben)).send({ reason: "" }).expect(400);
    await api.post(`/api/instructor/offers/${offer.id}/accept`).set(as(ben)).expect(200);
    await api.post(`/api/instructor/offers/${offer.id}/accept`).set(as(ben)).expect(409);

    const [cls] = await fx.query("SELECT instructor_id FROM class_sessions WHERE id = $1", [session.id]);
    const [cover] = await fx.query("SELECT status FROM cover_requests WHERE id = $1", [coverId]);
    expect(cls.instructor_id).toBe(ben.id);
    expect(cover.status).toBe("covered");
  });
});

describe("Attendance", () => {
  test("I11 attendance can only be marked for students on the roster, and not before the class", async () => {
    const started = await fx.singaporeIn(-3);
    const past = await fx.makeSession({ centreId: dojo.id, instructorId: aiko.id, date: started.date, start: started.time, end: fx.addMinutes(started.time, 60) });
    await fx.bookSeat(student.id, past.id);
    const url = `/api/instructor/sessions/${past.id}/attendance`;

    await api.put(url).set(as(aiko)).send({ records: [{ studentId: admin.id, status: "present" }] }).expect(400);
    const res = await api.put(url).set(as(aiko)).send({ records: [{ studentId: student.id, status: "present" }] }).expect(200);
    expect(res.body.roster.find((r) => r.studentId === student.id).status).toBe("present");

    const future = await fx.makeSession({ centreId: dojo.id, instructorId: aiko.id, date: days[5], start: "19:00", end: "20:00" });
    await api.put(`/api/instructor/sessions/${future.id}/attendance`).set(as(aiko)).send({ records: [{ studentId: student.id, status: "present" }] }).expect(400);
  });

  test("I12 past lessons list the class that was just marked", async () => {
    await api.get("/api/instructor/past-lessons").query({ offset: -1 }).set(as(aiko)).expect(400);
    const res = await api.get("/api/instructor/past-lessons").set(as(aiko)).expect(200);
    expect(res.body.lessons.some((l) => l.kind === "class" && l.title.startsWith("Jest Class"))).toBe(true);
  });
});
