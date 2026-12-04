const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const CHILDREN_GRADING_AGE_LIMIT = 13;

export function checkEligibility(row, session) {
  const reasons = [];
  const age = row.age_on_grading_date;
  const classes = { have: row.classes_since_belt ?? 0, need: row.min_classes_at_rank ?? 0 };
  const months = { have: row.months_at_belt ?? 0, need: row.min_months_at_rank ?? 0 };

  if (!row.current_belt_id) {
    reasons.push("No belt recorded for this student yet");
  } else if (!row.next_belt_id) {
    reasons.push(`Already at ${row.current_belt_name}, the highest belt on record`);
  } else {
    if (row.target_belt_id !== row.next_belt_id) {
      reasons.push(`Applied for ${row.target_belt_name}, but their next belt is ${row.next_belt_name}`);
    }
    if (classes.have < classes.need) {
      reasons.push(`${plural(classes.need - classes.have, "more class", "more classes")} needed (${classes.have} of ${classes.need})`);
    }
    if (months.have < months.need) {
      reasons.push(`${plural(months.need - months.have, "more month", "more months")} at ${row.current_belt_name} needed (${months.have} of ${months.need})`);
    }
  }

  const { minBelt, maxBelt } = session;
  const belowRange = minBelt && row.target_belt_rank < minBelt.rankOrder;
  const aboveRange = maxBelt && row.target_belt_rank > maxBelt.rankOrder;
  if (belowRange || aboveRange) {
    reasons.push(`This grading is for ${minBelt ? minBelt.name : "any belt"} to ${maxBelt ? maxBelt.name : "any belt"} only`);
  }
  if (row.target_ladder === "children" && age !== null && age >= CHILDREN_GRADING_AGE_LIMIT) {
    reasons.push(`Will be ${age} on the grading date. Children's grading stops at ${CHILDREN_GRADING_AGE_LIMIT}, so they need an adult belt`);
  }
  if (!row.member_on_grading_date) {
    reasons.push("No active membership on the grading date");
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    classes,
    months,
    membershipActive: row.member_on_grading_date,
    ageOnGradingDate: age,
    ladder: row.target_ladder,
  };
}


function candidateStatus(row) {
  if (row.assessment_status === "submitted") return "assessed";
  if (row.status === "rejected") return "rejected";
  if (row.approved_on) return "approved";
  return "pending";
}

export function toCandidate(row, session, { withEmail = false } = {}) {
  return {
    id: row.id,
    applicationStatus: row.status,
    status: candidateStatus(row),
    appliedOn: row.applied_on,
    student: {
      id: row.student_id,
      name: row.student_name,
      homeDojo: row.home_dojo,
      ...(withEmail ? { email: row.student_email } : {}),
    },
    currentBelt: row.current_belt_name,
    targetBelt: { id: row.target_belt_id, name: row.target_belt_name, colour: row.target_belt_colour },
    instructorApproval: row.approved_on ? { by: row.approved_by, on: row.approved_on } : null,
    assessment: row.assessment_status
      ? {
          status: row.assessment_status,
          result: row.result,
          feedback: row.feedback,
          assessedBy: row.assessed_by,
          signedAt: row.signed_at,
          released: row.result_released,
        }
      : null,
    ...checkEligibility(row, session),
  };
}

export function candidateCounts(candidates) {
  const count = (status) => candidates.filter((c) => c.status === status).length;
  const assessed = count("assessed");
  const approved = count("approved") + assessed;
  return {
    total: candidates.length,
    pending: count("pending"),
    approved,
    assessed,
    left: approved - assessed,
    eligible: candidates.filter((c) => c.eligible).length,
  };
}
