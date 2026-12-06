// FSDP-116: printable belt and membership record. /record for the student, /admin/students/:id/record for admins.
// "Download PDF" opens the browser's print dialog; record.css lays it out as one A4 page.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router-dom";
import RecordSheet from "../components/RecordSheet.jsx";
import { getRecord, getRecordPhotoUrl } from "../../js/services/recordService.js";
import "../../css/record.css";

export default function BeltRecord() {
  const { id } = useParams(); // only set on the admin route
  const studentId = id ? Number(id) : null;
  const [loaded, setLoaded] = useState(null); // { record, photoUrl } once everything is ready
  const [error, setError] = useState("");
  const [showClasses, setShowClasses] = useState(true);

  // Load the record, then its photo, so printing never catches a half-drawn page.
  useEffect(() => {
    let active = true;
    let photoUrl = null;
    setLoaded(null);
    setError("");
    (async () => {
      try {
        const { record } = await getRecord(studentId);
        const photo = record.student.hasPhoto ? await getRecordPhotoUrl(studentId).catch(() => null) : null;
        photoUrl = photo;
        if (active) setLoaded({ record, photoUrl });
        else if (photo) URL.revokeObjectURL(photo);
      } catch (err) {
        if (active) setError(err.message);
      }
    })();
    return () => {
      active = false;
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
  }, [studentId]);

  // The tab title becomes the PDF's default file name.
  useEffect(() => {
    if (!loaded) return;
    const previous = document.title;
    document.title = `Aikido Shinju-Kai record - ${loaded.record.student.fullName} - ${loaded.record.generatedOn}`;
    return () => { document.title = previous; };
  }, [loaded]);

  const record = loaded?.record;
  const sheet = loaded && (
    <RecordSheet record={record} photoUrl={loaded.photoUrl} showClasses={showClasses} />
  );

  return (
    <section className="record-page">
      <div className="record-toolbar">
        <Link className="record-back" to={studentId ? `/admin/students/${studentId}` : "/profile"}>
          ← Back to {studentId ? "student" : "My Profile"}
        </Link>
        <h1>{studentId ? `Record for ${record?.student.fullName || "student"}` : "My belt and membership record"}</h1>
        <p>
          Press <strong>Download PDF</strong>, then choose <strong>Save as PDF</strong> as the printer.
          The QR code lets another dojo or your school check it's genuine.
        </p>
        <div className="record-actions">
          {record?.belt && record.classesSinceBelt !== null && (
            <label className="record-check">
              <input type="checkbox" checked={showClasses} onChange={(e) => setShowClasses(e.target.checked)} />
              Include classes attended at the current belt
            </label>
          )}
          <button type="button" className="record-btn" onClick={() => window.print()} disabled={!loaded}>
            Download PDF
          </button>
        </div>
      </div>

      {error ? (
        <p className="record-alert" role="alert">{error}</p>
      ) : !loaded ? (
        <p className="record-loading" aria-live="polite">Preparing the record…</p>
      ) : (
        <div className="record-preview">{sheet}</div>
      )}

      {/* Print copy: a direct child of <body>, so the print CSS can hide the navbar, admin menu and chat. */}
      {loaded && createPortal(<div className="record-print-root" aria-hidden="true">{sheet}</div>, document.body)}
    </section>
  );
}
