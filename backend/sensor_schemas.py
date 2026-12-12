"""Pydantic v2 schemas for the Sensor modality (/api/v1/sensor/*)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

SourceMode = Literal["simulated", "public_dataset", "live"]
Quality = Literal["good", "suspect", "missing"]
TriageLevel = Literal["RED", "YELLOW", "GREEN"]

_ID = r"^[A-Za-z0-9_\-]+$"
_NAME = r"^[a-z][a-z0-9_]*$"


class AssetIn(BaseModel):
    asset_id: str = Field(min_length=1, max_length=64, pattern=_ID)
    asset_type: str = Field(min_length=1, max_length=48, pattern=_NAME,
                            description="Free-form, e.g. vaccine_fridge, freezer, hvac_ahu, cleanroom")
    name: str = Field(min_length=1, max_length=120)
    location: str = Field(default="", max_length=120)


class AssetOut(AssetIn):
    created_at: str


class AssetLatestReading(BaseModel):
    metric: str
    value: float
    ts: str
    unit: str | None = None
    quality: Quality


class AssetStatusOut(BaseModel):
    asset_id: str
    asset_type: str
    name: str
    location: str
    status: Literal["OK", "WARNING", "CRITICAL", "NO_DATA"]
    open_alerts: int
    latest_reading: AssetLatestReading | None = None
    latest_readings: dict[str, AssetLatestReading] = Field(default_factory=dict)


class MetricIn(BaseModel):
    name: str = Field(min_length=1, max_length=48, pattern=_NAME)
    unit: str = Field(min_length=1, max_length=16)
    description: str = Field(default="", max_length=200)


class MetricOut(MetricIn):
    pass


class ReadingIn(BaseModel):
    asset_id: str = Field(min_length=1, max_length=64, pattern=_ID)
    metric: str = Field(min_length=1, max_length=48, pattern=_NAME,
                        description="Must be a registered metric (GET /metrics)")
    value: float = Field(allow_inf_nan=False)
    ts: datetime | None = Field(default=None, description="UTC time; server time if omitted")
    unit: str | None = Field(default=None, max_length=16, description="Defaults to the metric's unit")
    device_id: str | None = Field(default=None, max_length=64, pattern=_ID,
                                  description="Physical device that sent it (sensor, gateway, camera)")
    quality: Quality = "good"
    source_mode: SourceMode = "simulated"


class ReadingBatchIn(BaseModel):
    readings: list[ReadingIn] = Field(min_length=1, max_length=500)


class ReadingOut(BaseModel):
    asset_id: str
    metric: str
    value: float
    ts: str
    unit: str | None = None
    device_id: str | None = None
    quality: Quality
    source_mode: SourceMode


class IngestResponse(BaseModel):
    inserted: int
    duplicates: int = 0


class ReadingsResponse(BaseModel):
    asset_id: str
    count: int
    readings: list[ReadingOut]


class SensorHealthResponse(BaseModel):
    status: Literal["ok", "error"]
    auth: Literal["enabled", "disabled"]
    assets: int
    readings: int


class EvidencePoint(BaseModel):
    ts: str
    value: float


class AlertOut(BaseModel):
    id: int
    asset_id: str
    metric: str
    rule: str
    severity: Literal["CRITICAL", "WARNING", "INFO"]
    triage_level: TriageLevel
    status: Literal["open", "approved", "dismissed"]
    start_ts: str
    end_ts: str | None = None
    detected_ts: str
    peak_value: float | None = None
    message: str
    evidence: list[EvidencePoint]
    verified_by: str | None = None
    verified_at: str | None = None
    notes: str | None = None
    created_at: str


class AlertVerifyIn(BaseModel):
    action: Literal["approve", "dismiss"]
    staff_name: str = Field(min_length=1, max_length=80)
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("staff_name", mode="before")
    @classmethod
    def _strip_staff_name(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("notes", mode="before")
    @classmethod
    def _strip_notes(cls, v):
        if isinstance(v, str):
            v = v.strip()
            return v or None
        return v


class DetectRunResponse(BaseModel):
    series_checked: int
    readings_examined: int
    alerts_found: int
    new: int
    updated: int


class DigestPeriod(BaseModel):
    start: str
    end: str


class DigestTotals(BaseModel):
    readings_received: int
    alerts_raised: int
    by_severity: dict[str, int]
    by_check_type: dict[str, int]


class AssetDigestSummary(BaseModel):
    asset_id: str
    asset_type: str
    name: str
    location: str
    alert_count: int
    minutes_out_of_range: float
    last_reading_time: str | None = None
    status: Literal["OK", "WARNING", "CRITICAL", "NO_DATA"]


class DigestDecisionItem(BaseModel):
    alert_id: int
    asset_id: str
    metric: str
    rule: str
    action: Literal["approved", "dismissed"]
    staff_name: str
    verified_at: str
    notes: str | None = None


class DigestDecisions(BaseModel):
    approved: int
    dismissed: int
    items: list[DigestDecisionItem]


class StillOpenAlertItem(BaseModel):
    id: int
    asset_id: str
    metric: str
    rule: str
    severity: Literal["CRITICAL", "WARNING", "INFO"]
    triage_level: TriageLevel
    detected_ts: str
    older_than_1h: bool
    message: str


class DataGapItem(BaseModel):
    metric: str
    start_ts: str
    end_ts: str | None = None
    duration_minutes: float
    message: str


class SensorDigestResponse(BaseModel):
    period: DigestPeriod
    totals: DigestTotals
    per_asset: list[AssetDigestSummary]
    decisions: DigestDecisions
    still_open: list[StillOpenAlertItem]
    data_gaps: dict[str, list[DataGapItem]]
    headline: str
