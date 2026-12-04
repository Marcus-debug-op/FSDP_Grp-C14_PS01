import "../../css/closures.css";

function dayLabel(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" });
}

export function closureText(closure) {
  return `${closure.allDojos ? "All dojos" : closure.centreName} closed for ${closure.reason}`;
}

export default function ClosureNotice({ closures, title = "Dojo closures", note, className = "" }) {
  if (!closures || closures.length === 0) return null;
  return (
    <div className={`closure-notice ${className}`.trim()} role="note">
      <p className="closure-notice-title">{title}</p>
      <ul>
        {closures.map((c) => (
          <li key={c.id}>
            <span className="closure-notice-day">{dayLabel(c.date)}</span>
            <span>{closureText(c)}</span>
          </li>
        ))}
      </ul>
      {note && <p className="closure-notice-more">{note}</p>}
    </div>
  );
}
