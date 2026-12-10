from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OpportunityInput(StrictModel):
    amount: float = Field(ge=0)
    probability: float = Field(ge=0, le=100)
    expected_close_date: date | None = None


class SalesSummaryRequest(StrictModel):
    open_opportunities: list[OpportunityInput] = Field(default_factory=list)
    leads_created: int = Field(ge=0)
    leads_qualified: int = Field(ge=0)
    won_opportunities: int = Field(ge=0)
    average_sales_cycle_days: float = Field(ge=0)


class SalesSummaryResponse(StrictModel):
    pipeline_value: float
    weighted_forecast: float
    lead_qualification_rate: float
    sales_velocity_days: float
    opportunity_count: int
    assumptions: list[str]


LeadStatus = Literal["new", "contacted", "qualified", "unqualified", "converted"]
LeadScoreBand = Literal["high", "medium", "low", "not_actionable"]


class LeadScoringInput(StrictModel):
    """Non-identifying facts prepared by the authenticated CRM API."""

    lead_id: UUID
    source: str = Field(min_length=1, max_length=80)
    status: LeadStatus
    has_valid_email: bool
    has_company: bool
    has_job_title: bool
    activity_count_30d: int = Field(ge=0, le=1000)
    age_days: int = Field(ge=0, le=36500)


class LeadScoringRequest(StrictModel):
    leads: list[LeadScoringInput] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique_lead_ids(self):
        ids = [lead.lead_id for lead in self.leads]
        if len(ids) != len(set(ids)):
            raise ValueError("A scoring batch cannot contain duplicate lead IDs.")
        return self


class LeadScoreFactor(StrictModel):
    key: str
    label: str
    points: int = Field(ge=0)
    maximum_points: int = Field(ge=0)
    reason: str


class LeadScoreResult(StrictModel):
    lead_id: UUID
    score: int = Field(ge=0, le=100)
    band: LeadScoreBand
    actionable: bool
    scoring_version: str
    factors: list[LeadScoreFactor]


class LeadScoringResponse(StrictModel):
    method: Literal["deterministic_rules"]
    scoring_version: str
    limitations: list[str]
    results: list[LeadScoreResult]
