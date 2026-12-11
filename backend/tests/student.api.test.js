import request from "supertest";
import app from "../app.js";
import { bearer } from "./helpers/auth.js";
import * as fx from "./helpers/fixtures.js";

const api = request(app);
let admin, sensei, dojo, dana, eli, broke, lapsed, days;

beforeAll(async () => {
  admin = await fx.makeUser("admin", "Jest Admin");
  sensei = await fx.makeUser("instructor", "Jest Sensei Kenji");
  dojo = await fx.makeCentre("Jest Dojo South");
  dana = await fx.makeStudent("Jest Student Dana", { credits: 10, centreId: dojo.id });
  eli = await fx.makeStudent("Jest Student Eli", { credits: 10, centreId: dojo.id });
  broke = await fx.makeStudent("Jest Student Fay", { credits: 0, centreId: dojo.id });
  lapsed = await fx.makeStudent("Jest Student Gus", { credits: 5, centreId: dojo.id, member: false });
  days = await fx.openWeekdays(4, 10);
});

afterAll(async () => {
  await fx.cleanUp();
});

const as = (user) => bearer(user);
const futureClass = (extra = {}) =>
  fx.makeSession({ centreId: dojo.id, instructorId: sensei.id, date: days[0], start: "19:00", end: "20:00", active: true, ...extra });

describe("Student access", () => {
  test("S1 student routes block anyone who is not a student", async () => {
    await api.get("/api/student/dashboard").expect(401);
    await api.get("/api/student/dashboard").set(as(sensei)).expect(403);
    await api.get("/api/student/dashboard").set(as(admin)).expect(403);
    await api.get("/api/student/dashboard").set(as(dana)).expect(200);
  });

  test("S2 a student cannot open another student's record", async () => {
    await api.get(`/api/record/students/${eli.id}`).set(as(dana)).expect(403);
    await api.get(`/api/record/students/${eli.id}`).set(as(admin)).expect(200);
  });
});

describe("Booking classes", () => {
  let session;

  test("S3 booking a class takes 1 credit and can't be done twice", async () => {
    session = await futureClass();
    const before = await fx.creditsOf(dana.id);
    const res = await api.post(`/api/student/lessons/${session.id}/book`).set(as(dana)).send({});
    expect(res.status).toBe(201);
    expect(await fx.creditsOf(dana.id)).toBe(before - 1);
    await api.post(`/api/student/lessons/${session.id}/book`).set(as(dana)).send({}).expect(409);
  });

  test("S4 cancelling more than 24 hours before gives the credit back", async () => {
    const before = await fx.creditsOf(dana.id);
    await api.post(`/api/student/lessons/${session.id}/cancel`).set(as(dana)).send({}).expect(200);
    expect(await fx.creditsOf(dana.id)).toBe(before + 1);
  });

  test("S5 cancelling less than 24 hours before warns that the credit is lost", async () => {
    const soon = await fx.singaporeIn(5);
    const late = await futureClass({ date: soon.date, start: soon.time, end: fx.addMinutes(soon.time, 60) });
    await api.post(`/api/student/lessons/${late.id}/book`).set(as(dana)).send({}).expect(201);
    const before = await fx.creditsOf(dana.id);

    const warn = await api.post(`/api/student/lessons/${late.id}/cancel`).set(as(dana)).send({});
    expect(warn.status).toBe(409);
    expect(warn.body.code).toBe("late_cancel");

    await api.post(`/api/student/lessons/${late.id}/cancel`).set(as(dana)).send({ acceptLostCredit: true }).expect(200);
    expect(await fx.creditsOf(dana.id)).toBe(before);
  });

  test("S6 booking is refused with no credits, no membership, or a full class", async () => {
    const open = await futureClass();
    await api.post(`/api/student/lessons/${open.id}/book`).set(as(broke)).send({}).expect(409);
    await api.post(`/api/student/lessons/${open.id}/book`).set(as(lapsed)).send({}).expect(403);

    const small = await futureClass({ capacity: 1 });
    await api.post(`/api/student/lessons/${small.id}/book`).set(as(dana)).send({}).expect(201);
    const full = await api.post(`/api/student/lessons/${small.id}/book`).set(as(eli)).send({});
    expect(full.status).toBe(409);
    expect(full.body.message).toMatch(/full/);
  });
});

describe("Private lesson requests", () => {
  const ask = (user, body) => api.post("/api/student/private-lessons").set(as(user)).send(body);
  const valid = () => ({ centreId: dojo.id, preferredDate: days[1], preferredTime: "Any time", note: "Jest request" });

  test("S7 a request needs a valid time, enough credits, and at most 2 waiting", async () => {
    await ask(eli, { ...valid(), preferredTime: "Midnight" }).expect(400);
    await ask(broke, valid()).expect(409);

    const first = await ask(eli, valid()).expect(201);
    await ask(eli, valid()).expect(201);
    const third = await ask(eli, valid());
    expect(third.status).toBe(409);
    expect(third.body.message).toMatch(/2 requests waiting/);

    await api.post(`/api/student/private-lessons/${first.body.id}/withdraw`).set(as(eli)).expect(200);
    await ask(eli, valid()).expect(201);
  });
});

describe("QR code check-in", () => {
  test("S8 only booked students with the right code can check in, once", async () => {
    const start = await fx.singaporeIn(-0.25);
    const now = await fx.makeSession({ centreId: dojo.id, instructorId: sensei.id, date: start.date, start: start.time, end: fx.addMinutes(start.time, 60), active: true });
    await fx.bookSeat(dana.id, now.id);

    const qr = await api.post(`/api/instructor/sessions/${now.id}/qr`).set(as(sensei)).expect(200);
    const code = qr.body.code;
    const wrong = String((Number(code) + 1) % 1000000).padStart(6, "0");

    await api.post("/api/student/check-in/code").set(as(dana)).send({ code: wrong }).expect(400);
    await api.post("/api/student/check-in/code").set(as(eli)).send({ code }).expect(403);
    await api.post("/api/student/check-in/code").set(as(dana)).send({ code }).expect(201);
    const again = await api.post("/api/student/check-in/code").set(as(dana)).send({ code }).expect(200);
    expect(again.body.alreadyCheckedIn).toBe(true);

    const [mark] = await fx.query("SELECT status, method FROM attendance WHERE session_id = $1 AND student_id = $2", [now.id, dana.id]);
    expect(mark).toEqual({ status: "present", method: "code" });
  });
});

describe("Grading", () => {
  test("S9 a student cannot apply for a grading session that isn't offered to them", async () => {
    const res = await api.post("/api/grading/applications").set(as(eli)).send({ gradingSessionId: 2147483000 });
    expect(res.status).toBe(409);
    await api.post("/api/grading/applications").set(as(eli)).send({}).expect(400);
  });

  test("S10 a private grading request needs the student to be eligible first", async () => {
    const body = { centreId: dojo.id, dates: [days[2], days[3]], note: "Jest grading" };
    const early = await api.post("/api/grading-requests").set(as(eli)).send(body);
    expect(early.status).toBe(409);
    expect(early.body.message).toMatch(/meet every requirement/);

    await fx.addTraining(eli.id, 25, admin.id);
    await api.post("/api/grading-requests").set(as(eli)).send({ ...body, dates: [days[2], days[2]] }).expect(400);
    const made = await api.post("/api/grading-requests").set(as(eli)).send(body);
    expect(made.status).toBe(201);
    await api.post("/api/grading-requests").set(as(eli)).send(body).expect(409);

    const mine = await api.get("/api/grading-requests/me").set(as(eli)).expect(200);
    expect(JSON.stringify(mine.body)).toContain(String(made.body.request.id));

    await api.post(`/api/grading-requests/${made.body.request.id}/withdraw`).set(as(dana)).expect(404);
    await api.post(`/api/grading-requests/${made.body.request.id}/withdraw`).set(as(eli)).expect(200);
  });
});

describe("Record and inbox", () => {
  test("S11 the student's own record shows their belt", async () => {
    const res = await api.get("/api/record/me").set(as(dana)).expect(200);
    expect(JSON.stringify(res.body.record)).toMatch(/Ungraded/);
  });

  test("S12 notices can be listed and marked as read", async () => {
    const list = await api.get("/api/student/notices").set(as(eli)).expect(200);
    expect(Array.isArray(list.body.notices)).toBe(true);
    await api.post("/api/student/notices/read").set(as(eli)).expect(200);
    const after = await api.get("/api/student/notices").set(as(eli)).expect(200);
    expect(after.body.unread).toBe(0);
  });
});
