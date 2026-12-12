"""Weekly vitals: readings, simple trends and gentle, non-diagnostic alerts for the family."""
import datetime
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

import models
from timeutil import utcnow

# Thresholds are deliberately conservative "worth a look" markers, not diagnoses.
BP_HIGH = (140, 90)
BP_LOW = (90, 60)
SUGAR_FASTING_HIGH = 130
SUGAR_AFTER_MEAL_HIGH = 180
SUGAR_LOW = 70
WEIGHT_CHANGE_KG = 2.0


def is_out_of_range(r: models.VitalReading) -> Optional[str]:
    if r.kind == "BLOOD_PRESSURE" and r.systolic and r.diastolic:
        if r.systolic >= BP_HIGH[0] or r.diastolic >= BP_HIGH[1]:
            return "HIGH"
        if r.systolic <= BP_LOW[0] or r.diastolic <= BP_LOW[1]:
            return "LOW"
    if r.kind == "BLOOD_SUGAR" and r.value is not None:
        if r.value < SUGAR_LOW:
            return "LOW"
        limit = SUGAR_FASTING_HIGH if r.context == "FASTING" else SUGAR_AFTER_MEAL_HIGH
        if r.value >= limit:
            return "HIGH"
    return None


def label(r: models.VitalReading) -> str:
    if r.kind == "BLOOD_PRESSURE":
        return f"BP {r.systolic}/{r.diastolic}"
    if r.kind == "BLOOD_SUGAR":
        ctx = {"FASTING": " fasting", "AFTER_MEAL": " after meal"}.get(r.context or "", "")
        return f"Sugar {r.value:g} mg/dL{ctx}"
    return f"Weight {r.value:g} kg"


def summarise(db: Session, family_id: str, now: Optional[datetime.datetime] = None) -> Dict:
    now = now or utcnow()
    week_ago = now - datetime.timedelta(days=7)
    month_ago = now - datetime.timedelta(days=30)
    rows: List[models.VitalReading] = (
        db.query(models.VitalReading)
        .filter(models.VitalReading.family_id == family_id, models.VitalReading.measured_at >= month_ago)
        .order_by(models.VitalReading.measured_at.asc())
        .all()
    )
    alerts: List[Dict] = []
    kinds: Dict[str, Dict] = {}
    for kind in ("BLOOD_PRESSURE", "BLOOD_SUGAR", "WEIGHT"):
        series = [r for r in rows if r.kind == kind]
        week = [r for r in series if r.measured_at >= week_ago]
        latest = series[-1] if series else None
        kinds[kind] = {
            "count_week": len(week),
            "latest": {"label": label(latest), "measured_at": latest.measured_at.isoformat() + "Z", "flag": is_out_of_range(latest)} if latest else None,
        }
        high = [r for r in week if is_out_of_range(r) == "HIGH"]
        low = [r for r in week if is_out_of_range(r) == "LOW"]
        name = {"BLOOD_PRESSURE": "BP", "BLOOD_SUGAR": "Sugar"}.get(kind)
        if name and len(high) >= 2:
            alerts.append({"kind": kind, "severity": "IMPORTANT", "text": f"{name} logged high {len(high)} times this week"})
        if name and low:
            alerts.append({"kind": kind, "severity": "IMPORTANT", "text": f"{name} logged low {len(low)} time{'s' if len(low) > 1 else ''} this week"})
        if kind == "WEIGHT" and len(series) >= 2:
            change = (series[-1].value or 0) - (series[0].value or 0)
            if abs(change) >= WEIGHT_CHANGE_KG:
                alerts.append({"kind": kind, "severity": "INFO", "text": f"Weight {'up' if change > 0 else 'down'} {abs(change):.1f} kg this month"})
        # BP average trend week vs previous fortnight
        if kind == "BLOOD_PRESSURE" and len(week) >= 2:
            prev = [r for r in series if r.measured_at < week_ago]
            if len(prev) >= 2:
                avg_now = sum(r.systolic for r in week) / len(week)
                avg_prev = sum(r.systolic for r in prev) / len(prev)
                if avg_now - avg_prev >= 10:
                    alerts.append({"kind": kind, "severity": "INFO", "text": f"BP running higher than earlier this month (avg {avg_now:.0f} vs {avg_prev:.0f})"})
    if not any(k["count_week"] for k in kinds.values()):
        alerts.append({"kind": "NONE", "severity": "INFO", "text": "No readings logged this week"})
    return {"kinds": kinds, "alerts": alerts, "disclaimer": "Simple home readings, not a diagnosis. Talk to the doctor about anything worrying."}
