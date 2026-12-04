import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getGradingPanel } from "../../../js/services/instructorService.js";
import { formatTime } from "../../../js/utils/formatters.js";
import useAutoRefresh from "../../../js/hooks/useAutoRefresh.js";
import InstructorNavbar from "../../components/InstructorNavbar.jsx";
import BackButton from "../../components/BackButton.jsx";
import GradingPanelOverview from "../../components/GradingPanelOverview.jsx";
import { gradingDay } from "./InstructorGrading.jsx";
import "../../../css/auth.css";
import "../../../css/instructor.css";

export default function InstructorGradingPanel() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(() => getGradingPanel(id).then(setData), [id]);

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);

  useAutoRefresh(() => {
    load().catch(() => {});
  });

  const session = data?.session;

  return (
    <div className="instructor-portal">
      <InstructorNavbar />
      <section className="section instructor-kanji-section">
        <div className="container analytics-page">
          <BackButton />
          {error && <p className="form-error" role="alert">{error}</p>}
          {session && (
            <>
              <p className="eyebrow">{data.isChief ? "You're the chief examiner" : "You're on the panel"} · Panel overview</p>
              <h1 className="roster-title">{gradingDay(session.gradingDate)}</h1>
              <p className="lead">
                {session.centre.name}, {formatTime(session.startTime)}
                {data.canAssess ? "" : " · Assessments open on the grading day"}
              </p>
              {data.canAssess && (
                <p>
                  <Link to={`/instructor/gradings/${session.id}/assess`} className="btn btn-primary btn-small">Open Grading Sheet</Link>
                </p>
              )}
              <GradingPanelOverview data={data} role="instructor" canAssess={data.canAssess} />
            </>
          )}
          {!data && !error && <p>Loading...</p>}
        </div>
      </section>
    </div>
  );
}
