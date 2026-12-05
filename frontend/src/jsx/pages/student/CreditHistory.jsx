import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import ScrollReveal from "../../components/ScrollReveal.jsx";
import { useMembershipAccess } from "../../context/MembershipAccessContext.jsx";
import { getCreditHistory } from "../../../js/services/studentService.js";
import { formatShortDate, formatTime } from "../../../js/utils/formatters.js";
import "../../../css/content.css";
import "../../../css/my-timetable.css";

// FSDP-117 View my credit history: every top-up, booking, refund and dojo
// adjustment, newest first, with the balance after each one. Late
// cancellations are labelled "Credit not returned". Laid out like the
// "Past lessons" tab of My Timetable (FSDP-59), and uses its table styles.

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function monthLabel(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-SG", { month: "long", year: "numeric" });
}

// "+10" or "−1" (a real minus sign, not a hyphen).
const signed = (n) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);

// What each change was, and the line under it.
function describe(c) {
  const title = c.lesson?.title;
  const on = c.lesson?.date ? `Lesson on ${formatShortDate(c.lesson.date)}` : "";
  switch (c.type) {
    case "topup":
      return { text: "Bought lesson credits" };
    case "membership_grant":
      return { text: "Included with your membership" };
    case "adjustment":
      return { text: "Adjusted by the dojo", sub: c.note };
    case "booking":
      return { text: title ? `Booked ${title}` : "Booked a lesson", sub: on };
    case "private_booking":
      return { text: "Booked a 1-on-1 lesson", sub: on };
    case "cancelled":
      return { text: title ? `Cancelled ${title}` : "Cancelled a lesson", sub: on && `${on} · credit returned` };
    case "dojo_cancelled":
      return { text: title ? `Dojo cancelled ${title}` : "The dojo cancelled a lesson", sub: on && `${on} · credit returned` };
    case "private_refund":
      return { text: "1-on-1 lesson cancelled", sub: on && `${on} · credits returned` };
    default:
      return { text: "Credit change" };
  }
}

export default function CreditHistory() {
  const { isActiveMember } = useMembershipAccess();
  const [month, setMonth] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);

  useEffect(() => {
    const id = ++latest.current;
    setLoading(true);
    getCreditHistory(month)
      .then((result) => {
        if (id !== latest.current) return;
        setData(result);
        setError("");
      })
      .catch((err) => {
        if (id === latest.current) setError(err.message);
      })
      .finally(() => {
        if (id === latest.current) setLoading(false);
      });
  }, [month]);

  return (
    <section className="section mt-page">
      <div className="container">
        <ScrollReveal>
          <p className="eyebrow">Lesson credits</p>
          <h1>Credit History</h1>
          <p className="lead">
            Every change to your lesson credits: top-ups, bookings, refunds and changes made by the dojo.
          </p>
        </ScrollReveal>

        {!data && error && <p className="notice" role="alert">{error}</p>}
        {!data && !error && <p>Loading your credit history...</p>}

        {data && (
          <>
            <ul className="stats mt-stats">
              <li><strong>{data.balance}</strong><span>Credits now</span></li>
              <li><strong>{data.summary.added}</strong><span>Added{month ? ` in ${monthLabel(month).split(" ")[0]}` : ""}</span></li>
              <li><strong>{data.summary.used}</strong><span>Used{month ? ` in ${monthLabel(month).split(" ")[0]}` : ""}</span></li>
            </ul>

            <div className="filters mt-filters">
              <label>
                Month
                <select value={month} onChange={(e) => setMonth(e.target.value)}>
                  <option value="">All months</option>
                  {data.months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </select>
              </label>
              {isActiveMember && (
                <Link to="/payments" className="btn btn-outline btn-small mt-reset">Top up credits</Link>
              )}
            </div>

            {error && <p className="notice" role="alert">{error}</p>}

            <div aria-live="polite" aria-busy={loading}>
              <p className="result-count">{loading ? "Updating..." : `Showing ${plural(data.changes.length, "change")}`}</p>
              {data.changes.length === 0 && !loading ? (
                <p className="mt-empty">
                  {month ? "No credit changes in this month." : "No credit changes yet. Credits you buy and use will show up here."}
                </p>
              ) : (
                <div className="mt-history-box">
                  <table className="mt-history">
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col">What changed</th>
                        <th scope="col">Change</th>
                        <th scope="col">Balance after</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.changes.map((c) => {
                        const what = describe(c);
                        return (
                          <tr key={c.id}>
                            <td data-label="Date">
                              {formatShortDate(c.date)}
                              <span className="mt-cell-sub">{formatTime(c.time)}</span>
                            </td>
                            <td data-label="What">
                              {/* One wrapper, so the phone layout keeps these lines stacked */}
                              <div>
                                {what.text}
                                {what.sub && <span className="mt-cell-sub">{what.sub}</span>}
                                {c.creditNotReturned && (
                                  <>
                                    <span className="mt-label mt-label-cancelled">Credit not returned</span>
                                    <span className="mt-cell-sub">
                                      Cancelled less than {data.cancelNoticeHours} hours before the lesson
                                      {c.cancelledOn ? ` (on ${formatShortDate(c.cancelledOn)})` : ""}
                                    </span>
                                  </>
                                )}
                              </div>
                            </td>
                            <td data-label="Change">
                              <strong>{signed(c.change)}</strong>
                            </td>
                            <td data-label="Balance">{c.balanceAfter}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
