import os
from fastapi import Depends, FastAPI, Header, HTTPException
from .schemas import SalesSummaryRequest, SalesSummaryResponse

app = FastAPI(title="ClientSphere Sales Intelligence", version="0.1.0")

def require_internal_token(x_internal_service_token: str | None = Header(default=None)) -> None:
    expected = os.getenv("INTELLIGENCE_SERVICE_TOKEN")
    if not expected:
        raise HTTPException(status_code=503, detail="Intelligence service is not configured")
    if x_internal_service_token is None or x_internal_service_token != expected:
        raise HTTPException(status_code=401, detail="Unauthorized service request")

@app.get("/health/live")
def live() -> dict[str, str]:
    return {"status": "ok"}

@app.post("/v1/sales/summary", response_model=SalesSummaryResponse, dependencies=[Depends(require_internal_token)])
def sales_summary(payload: SalesSummaryRequest) -> SalesSummaryResponse:
    pipeline_value = sum(item.amount for item in payload.open_opportunities)
    weighted_forecast = sum(item.amount * item.probability / 100 for item in payload.open_opportunities)
    qualification_rate = payload.leads_qualified / payload.leads_created * 100 if payload.leads_created else 0.0
    assumptions = [
        "Weighted forecast is opportunity amount multiplied by the supplied probability.",
        "Lead qualification rate uses qualified leads divided by leads created in the same reporting window.",
        "Sales velocity is the supplied average cycle duration; this endpoint does not infer missing dates.",
    ]
    return SalesSummaryResponse(
        pipeline_value=round(pipeline_value, 2),
        weighted_forecast=round(weighted_forecast, 2),
        lead_qualification_rate=round(qualification_rate, 2),
        sales_velocity_days=round(payload.average_sales_cycle_days, 2),
        opportunity_count=len(payload.open_opportunities),
        assumptions=assumptions,
    )
