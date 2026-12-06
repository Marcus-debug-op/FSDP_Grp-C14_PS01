// FSDP-116: the one-page A4 belt and membership record. Display only; BeltRecord.jsx loads the data.
import { colourHex, formatDate } from "../../js/utils/beltFormat.js";

function Swatch({ colour }) {
  return <span className="record-swatch" style={{ background: colourHex(colour) }} aria-hidden="true" />;
}

export default function RecordSheet({ record, photoUrl, showClasses }) {
  const { student, belt, startingBelt, gradings, membership } = record;
  const classes = record.classesSinceBelt;

  // A long history (e.g. a full children's ladder) gets tighter spacing so it still fits one A4 page.
  return (
    <article className={gradings.length > 8 ? "record-sheet is-compact" : "record-sheet"} aria-label={`Belt and membership record for ${student.fullName}`}>
      <header className="record-head">
        <img className="record-logo" src="/images/logo.png" alt="Aikido Shinju-Kai logo" width="64" height="64" />
        <div>
          <p className="record-org">Aikido Shinju-Kai</p>
          <h2 className="record-title">Belt and membership record</h2>
        </div>
        <dl className="record-generated">
          <dt>Generated</dt>
          <dd>{formatDate(record.generatedOn)}</dd>
        </dl>
      </header>

      <section className="record-member" aria-label="Member">
        <div className="record-photo">
          {photoUrl ? <img src={photoUrl} alt={`Photo of ${student.fullName}`} /> : <span>No photo on file</span>}
        </div>
        <div>
          <p className="record-name">{student.fullName}</p>
          <dl className="record-facts">
            <div><dt>Member ID</dt><dd>{student.memberId}</dd></div>
            <div><dt>Home dojo</dt><dd>{student.dojo || "Not set"}</dd></div>
          </dl>
        </div>
      </section>

      <div className="record-boxes">
        <section className="record-box">
          <h3>Current belt</h3>
          {belt ? (
            <>
              <p className="record-big"><Swatch colour={belt.colour} />{belt.name}</p>
              <p className="record-sub">Awarded {formatDate(belt.awardedOn)}</p>
            </>
          ) : (
            <p className="record-big">No belt recorded yet</p>
          )}
        </section>

        {/* An expired membership is printed in red so it can't be missed. */}
        <section className={membership && !membership.active ? "record-box is-expired" : "record-box"}>
          <h3>Membership</h3>
          {membership ? (
            <>
              <p className="record-big">{membership.plan}</p>
              <p className={membership.active ? "record-status is-active" : "record-status is-expired"}>
                {membership.active
                  ? `Active, valid until ${formatDate(membership.endDate)}`
                  : `Membership expired on ${formatDate(membership.endDate)}`}
              </p>
            </>
          ) : (
            <p className="record-big">No membership on record</p>
          )}
        </section>
      </div>

      <section className="record-section">
        <h3>Grading history</h3>
        {gradings.length === 0 ? (
          <p className="record-empty">No gradings recorded yet.</p>
        ) : (
          <table className="record-table">
            <thead>
              <tr><th scope="col">Date</th><th scope="col">Belt awarded</th><th scope="col">Grading session</th></tr>
            </thead>
            <tbody>
              {gradings.map((g) => (
                <tr key={g.id}>
                  <td>{formatDate(g.date)}</td>
                  <td><Swatch colour={g.beltColour} />{g.beltName}</td>
                  <td>{g.isPrivate ? "Private grading" : "Grading"} · {g.dojo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {startingBelt && (
          <p className="record-note">
            Starting belt: <strong>{startingBelt.name}</strong>, on record from {formatDate(startingBelt.recordedOn)}.
          </p>
        )}
      </section>

      {/* Optional section: the student or admin can leave it out before saving. */}
      {showClasses && belt && classes !== null && (
        <section className="record-section">
          <h3>Training at current belt</h3>
          <p className="record-text">
            <strong>{classes} {classes === 1 ? "class" : "classes"}</strong> attended since {formatDate(belt.awardedOn)},
            when {belt.name} was awarded.
          </p>
        </section>
      )}

      <p className="record-fineprint">
        Issued by Aikido Shinju-Kai from its member records on {formatDate(record.generatedOn)}.
        To confirm these details are still current, please contact the dojo.
      </p>
    </article>
  );
}
