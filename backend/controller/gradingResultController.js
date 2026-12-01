// grading results.
// GET  /api/grading/results/me                                  student's own results (hidden until released)
// POST /api/grading-results/applications/:applicationId/release  admin or chief examiner, one result
// POST /api/grading-results/sessions/:id/release                 admin or chief examiner, whole grading
import * as Results from "../model/gradingResultModel.js";
import { gradingResultReleased } from "../utils/notices.js";

const parseId = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// Unreleased rows come back with result/feedback/examiner already null from the model.
function toResult(row) {
  return {
    applicationId: row.application_id,
    belt: { name: row.belt_name, colour: row.belt_colour },
    gradingDate: row.grading_date,
    startTime: row.start_time,
    centreName: row.centre_name,
    assessedOn: row.assessed_on,
    released: row.released,
    releasedOn: row.released_on,
    result: row.result,            // 'pass' | 'fail' | 'deferred' | null while hidden
    feedback: row.feedback,
    examinerName: row.examiner_name,
  };
}

// GET /api/grading/results/me
export async function getMyResults(req, res, next) {
  try {
    const rows = await Results.findResultsForStudent(req.user.id);
    res.json({ results: rows.map(toResult) });
  } catch (err) {
    next(err);
  }
}

// ---------- Releasing (admin or the grading's chief examiner) ----------

const canRelease = (user, examinerId) =>
  user.role === "admin" || (user.role === "instructor" && examinerId === user.id);

const NOT_ALLOWED = "Only an admin or this grading's chief examiner can release its results.";

const RELEASE_ERRORS = {
  not_found: [404, "Grading application not found."],
  already_released: [409, "This result has already been released."],
  not_live: [409, "This application was withdrawn or rejected, so it has no result to release."],
  not_submitted: [409, "The examiner hasn't submitted this assessment yet, so there's nothing to release."],
};

// Release, then send the notice + email (notify never throws, so a mail failure can't undo the release).
async function releaseOne(applicationId, userId) {
  const outcome = await Results.releaseResult(applicationId, userId);
  if (outcome.released) gradingResultReleased(outcome.released);
  return outcome;
}

const publicRelease = (r) => ({
  applicationId: r.applicationId,
  studentId: r.studentId,
  result: r.result,
  beltUpdated: r.beltUpdated,
});

// POST /api/grading-results/applications/:applicationId/release
export async function releaseApplication(req, res, next) {
  try {
    const applicationId = parseId(req.params.applicationId);
    const target = applicationId && (await Results.findReleaseTarget(applicationId));
    if (!target) return res.status(404).json({ message: RELEASE_ERRORS.not_found[1] });
    if (!canRelease(req.user, target.examiner_id)) return res.status(403).json({ message: NOT_ALLOWED });

    const outcome = await releaseOne(applicationId, req.user.id);
    if (outcome.error) {
      const [code, message] = RELEASE_ERRORS[outcome.error];
      return res.status(code).json({ message });
    }
    res.json({ released: publicRelease(outcome.released) });
  } catch (err) {
    next(err);
  }
}

// POST /api/grading-results/sessions/:id/release
// Releases every submitted, unreleased result in one grading. Each one is its own transaction.
export async function releaseSession(req, res, next) {
  try {
    const sessionId = parseId(req.params.id);
    const session = sessionId && (await Results.findSessionForRelease(sessionId));
    if (!session) return res.status(404).json({ message: "Grading not found." });
    if (!canRelease(req.user, session.examiner_id)) return res.status(403).json({ message: NOT_ALLOWED });

    const released = [];
    for (const applicationId of await Results.listUnreleasedInSession(sessionId)) {
      const outcome = await releaseOne(applicationId, req.user.id);
      if (outcome.released) released.push(publicRelease(outcome.released));
    }
    res.json({ releasedCount: released.length, released });
  } catch (err) {
    next(err);
  }
}
