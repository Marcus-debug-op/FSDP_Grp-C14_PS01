import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getBelts, getCentres } from "../../../js/services/adminService.js";
import {
  createExistingMember, getExistingMemberOptions, getPendingSetup, resendSetupLink,
} from "../../../js/services/existingMemberService.js";
import { formatShortDate } from "../../../js/utils/formatters.js";
import PageHeader from "../../components/admin/PageHeader.jsx";
import BeltOptions from "../../components/admin/BeltOptions.jsx";
import "../../../css/auth.css";
import "../../../css/admin.css";

// FSDP-87: admin creates an account for someone who was already an ASK member
// before the website. No payment or application. The member is emailed a link
// to choose their password (FSDP-88).
const EMPTY = {
  fullName: "", email: "", dateOfBirth: "", gender: "prefer_not_to_say",
  centreId: "", beltId: "", beltAwardedOn: "", planId: "", endDate: "",
};

export default function AdminAddMember() {
  const [form, setForm] = useState(EMPTY);
  const [centres, setCentres] = useState([]);
  const [belts, setBelts] = useState([]);
  const [plans, setPlans] = useState([]);
  const [today, setToday] = useState("");
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [rowMessage, setRowMessage] = useState({}); // { [memberId]: { text, error } }

  const loadPending = useCallback(() => {
    getPendingSetup().then((d) => setPending(d.members)).catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    Promise.all([getCentres(), getBelts(), getExistingMemberOptions()])
      .then(([c, b, o]) => {
        setCentres(c.filter((x) => x.isActive !== false));
        setBelts(b);
        setPlans(o.plans);
        setToday(o.today);
        // ASK memberships run until 31 December of the year.
        setForm((f) => ({ ...f, endDate: f.endDate || `${o.today.slice(0, 4)}-12-31` }));
      })
      .catch((err) => setError(err.message));
    loadPending();
  }, [loadPending]);

  const update = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSaved("");
    setSaving(true);
    try {
      const result = await createExistingMember({
        ...form,
        centreId: Number(form.centreId),
        beltId: Number(form.beltId),
        planId: Number(form.planId),
        beltAwardedOn: form.beltAwardedOn || null,
      });
      setSaved(result.message);
      setForm({ ...EMPTY, endDate: form.endDate });
      loadPending();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function resend(member) {
    setRowMessage((m) => ({ ...m, [member.id]: { text: "Sending..." } }));
    try {
      const result = await resendSetupLink(member.id);
      setRowMessage((m) => ({ ...m, [member.id]: { text: result.message } }));
      loadPending();
    } catch (err) {
      setRowMessage((m) => ({ ...m, [member.id]: { text: err.message, error: true } }));
    }
  }

  return (
    <section className="section">
      <div className="container">
        <PageHeader
          eyebrow="Records"
          title="Add existing member"
          lead="Create an account for someone who is already an ASK member. No sign-up or payment is needed: they'll get an email to set their password."
          actions={<Link className="btn btn-outline" to="/admin/students">Back to students</Link>}
        />

        <form className="auth-form add-member-form" onSubmit={handleSubmit}>
          {error && <p className="form-error" role="alert">{error}</p>}
          {saved && <p className="form-success" role="status">{saved}</p>}

          <fieldset>
            <legend>Member</legend>
            <label>Full name
              <input required maxLength={100} value={form.fullName} onChange={update("fullName")} autoComplete="off" />
            </label>
            <label>Email
              <input required type="email" maxLength={255} value={form.email} onChange={update("email")} autoComplete="off" />
              <span className="form-hint">The setup link is sent here.</span>
            </label>
            <label>Date of birth
              <input required type="date" max={today || undefined} value={form.dateOfBirth} onChange={update("dateOfBirth")} />
            </label>
            <label>Gender
              <select value={form.gender} onChange={update("gender")}>
                <option value="prefer_not_to_say">Prefer not to say</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="other">Other</option>
              </select>
            </label>
          </fieldset>

          <fieldset>
            <legend>Training</legend>
            <label>Home dojo
              <select required value={form.centreId} onChange={update("centreId")}>
                <option value="">Choose a dojo</option>
                {centres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label>Current belt
              <select required value={form.beltId} onChange={update("beltId")}>
                <option value="">Choose a belt</option>
                <BeltOptions belts={belts} />
              </select>
            </label>
            <label>Belt awarded on <span className="form-hint">(optional, from your records)</span>
              <input type="date" max={today || undefined} value={form.beltAwardedOn} onChange={update("beltAwardedOn")} />
            </label>
          </fieldset>

          <fieldset>
            <legend>Membership</legend>
            <label>Plan
              <select required value={form.planId} onChange={update("planId")}>
                <option value="">Choose a plan</option>
                {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label>Membership ends on
              <input required type="date" min={today || undefined} value={form.endDate} onChange={update("endDate")} />
              <span className="form-hint">Starts today. Usually 31 December.</span>
            </label>
          </fieldset>

          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Creating account..." : "Create account and send email"}
          </button>
        </form>

        <section className="add-member-pending" aria-labelledby="pending-title">
          <h2 id="pending-title">Not set up yet</h2>
          <p className="form-hint">Existing members who haven't chosen their password yet. Links last 7 days.</p>
          {pending === null && <p>Loading...</p>}
          {pending && pending.length === 0 && <p className="adm-muted">Everyone you've added has set up their account.</p>}
          {pending && pending.length > 0 && (
            <table className="att-table adm-table">
              <caption className="visually-hidden">Members who haven't set up their account</caption>
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Link sent</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {pending.map((m) => (
                  <tr key={m.id}>
                    <td data-label="Member">
                      <Link to={`/admin/students/${m.id}`} className="adm-link att-name">{m.fullName}</Link>
                      <span className="att-sub">{m.email}</span>
                    </td>
                    <td data-label="Link sent">{formatShortDate(m.lastSentAt.slice(0, 10))}</td>
                    <td data-label="Status">{m.linkExpired ? <span className="adm-muted">Link expired</span> : "Waiting"}</td>
                    <td data-label="Actions">
                      <button type="button" className="btn btn-outline btn-small" onClick={() => resend(m)}>Resend link</button>
                      {rowMessage[m.id] && (
                        <span className={rowMessage[m.id].error ? "add-member-row-error" : "att-sub"} role="status">{rowMessage[m.id].text}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </section>
  );
}
