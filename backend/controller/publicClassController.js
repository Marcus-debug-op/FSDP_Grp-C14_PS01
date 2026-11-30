import { listPublicClasses } from "../model/publicClassModel.js";
import { listClosures } from "../model/closureModel.js";
import { addDays, isValidDate } from "../utils/schedule.js";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export async function getPublicClasses(req, res, next) {
  try {
    const rows = await listPublicClasses();
    res.json(rows.map((row) => ({
      id: row.id,
      name: row.title,
      type: row.title.replace(/\s+Class$/i, ""),
      day: DAY_NAMES[row.day_of_week],
      start: row.start_time,
      time: `${row.start_time} - ${row.end_time}`,
      instructorId: row.instructor_id,
      instructor: row.instructor_name,
      dojo: row.dojo,
      dojoAddress: row.dojo_address,
      note: "",
    })));
  } catch (error) {
    next(error);
  }
}

const todaySgt = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

export async function getClosures(req, res, next) {
  try {
    const from = req.query.from || todaySgt();
    const to = req.query.to || addDays(from, 60);
    if (!isValidDate(from) || !isValidDate(to) || to < from) {
      return res.status(400).json({ message: "Please give a valid date range." });
    }
    if (addDays(from, 120) < to) return res.status(400).json({ message: "Please ask for 4 months or less." });
    const closures = await listClosures({ from, to });
    res.json({
      from,
      to,
      closures: closures.map((c) => ({
        id: c.id, date: c.date, kind: c.kind, reason: c.reason,
        centreId: c.centreId, centreName: c.centreName, allDojos: c.allDojos,
      })),
    });
  } catch (error) {
    next(error);
  }
}
