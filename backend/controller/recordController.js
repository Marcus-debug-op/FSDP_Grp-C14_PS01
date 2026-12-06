// CONTROLLER: belt and membership record (FSDP-116).
import * as Record from "../model/recordModel.js";
import { findBeltHistory } from "../model/beltModel.js";
import { findTrainingSinceBelt } from "../model/gradingModel.js";

// No member number column exists, so the record shows the account id in a fixed format.
const memberId = (id) => `ASK-${String(id).padStart(6, "0")}`;

// The earliest belt that didn't come from a grading (their entry belt). null if every belt was graded.
function startingBelt(history) {
  const recorded = history.filter((h) => !h.from_grading);
  if (recorded.length === 0) return null;
  const first = recorded.reduce((a, b) => (b.achieved_on < a.achieved_on || (b.achieved_on === a.achieved_on && b.rank_order < a.rank_order) ? b : a));
  return { name: first.name, colour: first.colour, recordedOn: first.achieved_on };
}

// Everything the printable record shows, or null if studentId isn't a student.
async function buildRecord(studentId) {
  const student = await Record.findRecordStudent(studentId);
  if (!student) return null;

  const [gradings, membership, history, training] = await Promise.all([
    Record.findPassedGradings(studentId),
    Record.findRecordMembership(studentId),
    findBeltHistory(studentId),
    findTrainingSinceBelt(studentId),
  ]);

  return {
    generatedOn: student.today,
    student: {
      id: student.id,
      memberId: memberId(student.id),
      fullName: student.full_name,
      hasPhoto: Boolean(student.has_photo),
      dojo: student.centre_name,
    },
    belt: student.belt_id
      ? { name: student.belt_name, colour: student.belt_colour, awardedOn: student.belt_awarded_on }
      : null,
    startingBelt: student.belt_id ? startingBelt(history) : null,
    gradings: gradings.map((g) => ({
      id: g.id,
      date: g.grading_date,
      beltName: g.belt_name,
      beltColour: g.belt_colour,
      dojo: g.centre_name,
      isPrivate: g.is_private,
    })),
    membership: membership
      ? { plan: membership.plan_name, endDate: membership.end_date, active: membership.is_active }
      : null,
    // Same count as the Grading page; null without a belt (nothing to count from).
    classesSinceBelt: student.belt_id ? Number(training?.classes_attended) || 0 : null,
  };
}

// GET /api/record/me  (student: own record only, there's no id to change)
export async function getMyRecord(req, res, next) {
  try {
    const record = await buildRecord(req.user.id);
    if (!record) return res.status(404).json({ message: "No student record found for this account." });
    res.set("Cache-Control", "private, no-store");
    res.json({ record });
  } catch (err) { next(err); }
}

// GET /api/record/students/:id  (admin: any student)
export async function getStudentRecord(req, res, next) {
  try {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Invalid student id." });
    const record = await buildRecord(Number(req.params.id));
    if (!record) return res.status(404).json({ message: "Student not found." });
    res.set("Cache-Control", "private, no-store");
    res.json({ record });
  } catch (err) { next(err); }
}

async function sendPhoto(studentId, res) {
  const image = await Record.findRecordPhoto(studentId);
  if (!image?.photo_data || !image.photo_mime) return res.status(404).json({ message: "No photo for this record." });
  res.set("Content-Type", image.photo_mime);
  res.set("Cache-Control", "private, no-store");
  res.send(image.photo_data);
}

// GET /api/record/me/photo  and  GET /api/record/students/:id/photo
export async function getMyPhoto(req, res, next) {
  try { await sendPhoto(req.user.id, res); } catch (err) { next(err); }
}

export async function getStudentPhoto(req, res, next) {
  try {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Invalid student id." });
    await sendPhoto(Number(req.params.id), res);
  } catch (err) { next(err); }
}
