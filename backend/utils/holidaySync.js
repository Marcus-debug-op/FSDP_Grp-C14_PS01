import * as Holidays from "../model/holidayModel.js";
import * as Closures from "../model/closureModel.js";
import { announceClosure } from "./closureNotices.js";
import { SINGAPORE_PUBLIC_HOLIDAYS } from "./publicHolidays.js";

const COLLECTION_URL = "https://api-production.data.gov.sg/v2/public/api/collections/691/metadata";
const SEARCH_URL = "https://data.gov.sg/api/action/datastore_search";
const CONSOLIDATED_DATASET = () => process.env.HOLIDAY_DATASET_ID || "d_8ef23381f9417e4d4254ee8b4dcdb176";
const REFRESH_HOURS = 12;
const SYSTEM_USER = { id: null, role: "admin" };

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`data.gov.sg answered ${res.status}`);
  return res.json();
}

async function fetchDataset(datasetId) {
  const records = [];
  let offset = 0;
  for (let page = 0; page < 20; page += 1) {
    const data = await getJson(`${SEARCH_URL}?resource_id=${encodeURIComponent(datasetId)}&limit=500&offset=${offset}`);
    if (!data?.success || !Array.isArray(data.result?.records)) throw new Error("data.gov.sg sent an unexpected reply");
    records.push(...data.result.records);
    offset += data.result.records.length;
    if (data.result.records.length === 0 || offset >= (data.result.total ?? offset)) break;
  }
  return records;
}

function clean(records) {
  const byDate = new Map();
  for (const record of records) {
    const date = String(record.Date ?? record.date ?? "").slice(0, 10);
    const name = String(record.Holiday ?? record.holiday ?? "").trim().replace(/\(Observed\)/i, "(observed)");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) continue;
    const current = byDate.get(date);
    if (!current) byDate.set(date, name.slice(0, 120));
    else if (!current.includes(name)) byDate.set(date, `${current} / ${name}`.slice(0, 120));
  }
  return [...byDate.entries()].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchHolidays() {
  let firstError = null;
  try {
    const holidays = clean(await fetchDataset(CONSOLIDATED_DATASET()));
    if (holidays.length > 0) return holidays;
  } catch (err) {
    firstError = err;
  }
  const meta = await getJson(COLLECTION_URL);
  const ids = meta?.data?.collectionMetadata?.childDatasets || [];
  const records = [];
  for (const id of ids) {
    try {
      records.push(...(await fetchDataset(id)));
    } catch (err) {
      firstError = firstError || err;
    }
  }
  const holidays = clean(records);
  if (holidays.length === 0) throw firstError || new Error("data.gov.sg had no public holidays");
  return holidays;
}

let running = null;

export function syncHolidays({ force = false } = {}) {
  if (!running) running = runSync(force).finally(() => { running = null; });
  return running;
}

async function runSync(force) {
  const settings = await Holidays.getSettings();
  const lastSync = settings.last_synced_at ? new Date(settings.last_synced_at).getTime() : 0;
  const stale = Date.now() - lastSync > REFRESH_HOURS * 3600 * 1000;
  if (force || stale) {
    try {
      const holidays = await fetchHolidays();
      await Holidays.saveHolidays(holidays);
      await Holidays.recordSync({ source: "data.gov.sg", error: null });
    } catch (err) {
      console.error("Couldn't refresh public holidays:", err.message);
      if ((await Holidays.countHolidays()) === 0) {
        await Holidays.saveHolidays(SINGAPORE_PUBLIC_HOLIDAYS);
        await Holidays.recordFallback(err.message);
      } else {
        await Holidays.recordError(err.message);
      }
    }
  }
  return applyHolidayClosures();
}

export async function closeHoliday(holiday, user = SYSTEM_USER) {
  const result = await Closures.createClosure({
    date: holiday.date,
    centreId: null,
    kind: "public_holiday",
    reason: holiday.name,
    user,
    automatic: true,
  });
  return announceClosure(result);
}

export async function applyHolidayClosures() {
  const settings = await Holidays.getSettings();
  const closed = [];
  if (settings.auto_close) {
    for (const holiday of await Holidays.listToClose()) {
      try {
        closed.push(await closeHoliday(holiday));
      } catch (err) {
        if (!(err instanceof Closures.ClosureError)) throw err;
      }
    }
  }
  for (const closure of await Closures.listUpcomingClosures()) {
    const result = await Closures.enforceClosure(closure, SYSTEM_USER);
    if (result.cancelledSessions.length > 0 || result.cancelledPrivates.length > 0) announceClosure(result);
  }
  return { closed };
}

export function startHolidaySync() {
  const tick = () => syncHolidays().catch((err) => console.error("Public holiday sync failed:", err.message));
  setTimeout(tick, 5000);
  const timer = setInterval(tick, REFRESH_HOURS * 3600 * 1000);
  timer.unref?.();
}
