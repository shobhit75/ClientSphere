from datetime import date
from pydantic import BaseModel, Field

class OpportunityInput(BaseModel):
    amount: float = Field(ge=0)
    probability: float = Field(ge=0, le=100)
    expected_close_date: date | None = None

class SalesSummaryRequest(BaseModel):
    open_opportunities: list[OpportunityInput] = Field(default_factory=list)
    leads_created: int = Field(ge=0)
    leads_qualified: int = Field(ge=0)
    won_opportunities: int = Field(ge=0)
    average_sales_cycle_days: float = Field(ge=0)

class SalesSummaryResponse(BaseModel):
    pipeline_value: float
    weighted_forecast: float
    lead_qualification_rate: float
    sales_velocity_days: float
    opportunity_count: int
    assumptions: list[str]
