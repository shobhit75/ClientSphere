from .schemas import LeadScoringInput, LeadScoreFactor, LeadScoreResult

SCORING_VERSION = "rules-v1"

SOURCE_POINTS = {
    "referral": 30,
    "partner": 28,
    "website": 25,
    "web_form": 25,
    "inbound": 25,
    "event": 20,
    "trade_show": 20,
    "outbound": 12,
    "cold_outreach": 8,
    "manual": 10,
    "imported": 8,
}

STATUS_POINTS = {
    "new": 5,
    "contacted": 10,
    "qualified": 20,
    "unqualified": 0,
    "converted": 0,
}


def _source_key(value: str) -> str:
    return "_".join(value.strip().casefold().replace("-", " ").split())


def score_lead(lead: LeadScoringInput) -> LeadScoreResult:
    """Score only explicit, bounded CRM signals; every point has a visible reason."""
    source_key = _source_key(lead.source)
    source_points = SOURCE_POINTS.get(source_key, 5)
    source_reason = (
        f"Recognized source '{source_key}' receives {source_points} of 30 points."
        if source_key in SOURCE_POINTS
        else f"Unmapped source '{source_key}' receives the conservative 5-point baseline."
    )

    factors = [
        LeadScoreFactor(
            key="source",
            label="Acquisition source",
            points=source_points,
            maximum_points=30,
            reason=source_reason,
        ),
        LeadScoreFactor(
            key="email",
            label="Contactability",
            points=10 if lead.has_valid_email else 0,
            maximum_points=10,
            reason="A valid email address is on file." if lead.has_valid_email else "No valid email address is on file.",
        ),
        LeadScoreFactor(
            key="company",
            label="Company context",
            points=10 if lead.has_company else 0,
            maximum_points=10,
            reason="A company is associated with the lead." if lead.has_company else "No company is associated with the lead.",
        ),
        LeadScoreFactor(
            key="job_title",
            label="Role context",
            points=5 if lead.has_job_title else 0,
            maximum_points=5,
            reason="A job title is available." if lead.has_job_title else "No job title is available.",
        ),
        LeadScoreFactor(
            key="status",
            label="CRM qualification status",
            points=STATUS_POINTS[lead.status],
            maximum_points=20,
            reason=f"Current CRM status '{lead.status}' contributes {STATUS_POINTS[lead.status]} of 20 points.",
        ),
        LeadScoreFactor(
            key="activity",
            label="Recent activity",
            points=min(lead.activity_count_30d, 3) * 5,
            maximum_points=15,
            reason=(
                f"{lead.activity_count_30d} timeline activities in the last 30 days; up to three contribute 5 points each."
            ),
        ),
        LeadScoreFactor(
            key="recency",
            label="Lead recency",
            points=10 if lead.age_days <= 7 else 7 if lead.age_days <= 30 else 4 if lead.age_days <= 90 else 1,
            maximum_points=10,
            reason=(
                f"Lead age is {lead.age_days} days; the recency band contributes "
                f"{10 if lead.age_days <= 7 else 7 if lead.age_days <= 30 else 4 if lead.age_days <= 90 else 1} of 10 points."
            ),
        ),
    ]

    total = sum(factor.points for factor in factors)
    actionable = lead.status not in {"converted", "unqualified"}
    band = (
        "not_actionable" if not actionable
        else "high" if total >= 70
        else "medium" if total >= 40
        else "low"
    )
    return LeadScoreResult(
        lead_id=lead.lead_id,
        score=total,
        band=band,
        actionable=actionable,
        scoring_version=SCORING_VERSION,
        factors=factors,
    )
