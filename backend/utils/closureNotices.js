import { lessonCancelled, privateLessonClosed, classesClosed } from "./notices.js";

export function announceClosure(result) {
  const byInstructor = new Map();
  const addFor = (instructorId, item) => {
    if (!instructorId) return;
    if (!byInstructor.has(instructorId)) byInstructor.set(instructorId, []);
    byInstructor.get(instructorId).push(item);
  };

  let studentsTold = 0;
  let creditsReturned = 0;
  for (const s of result.cancelledSessions) {
    for (const a of s.affected) {
      lessonCancelled(a.studentId, s.session, a.refunded);
      studentsTold += 1;
      creditsReturned += a.refunded;
    }
    addFor(s.instructorId, { title: s.title, centre: s.centre, startTime: s.startTime });
  }
  for (const p of result.cancelledPrivates) {
    privateLessonClosed(p.lesson, p.refunded);
    studentsTold += 1;
    creditsReturned += p.refunded;
    addFor(p.instructorId, { title: `1-on-1 with ${p.lesson.student.name}`, centre: p.centre, startTime: p.startTime });
  }
  for (const [instructorId, items] of byInstructor) classesClosed(instructorId, result.closure, items);

  return {
    closure: result.closure,
    classesCancelled: result.cancelledSessions.length,
    privateLessonsCancelled: result.cancelledPrivates.length,
    studentsTold,
    instructorsTold: byInstructor.size,
    creditsReturned,
    gradings: result.gradings.map((g) => ({ id: g.id, centre: g.centre, startTime: g.start_time })),
  };
}
