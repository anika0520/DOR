import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

import domain
import events
import geo
import models
import schemas
from config import settings
from deps import FamilyContext, family_ctx, verify_module_permission
from timeline import add_timeline_event

router = APIRouter(tags=["location"])

LOCATION_READ = verify_module_permission(models.PermissionModule.LOCATION)
LOCATION_WRITE = verify_module_permission(models.PermissionModule.LOCATION, write=True)


def _pick_parent(db: Session, family_id: str, requested: Optional[str]) -> models.User:
    parents = domain.family_parents(db, family_id)
    if not parents:
        raise HTTPException(status_code=404, detail="This family has no parent to track")
    if requested:
        match = next((p for p in parents if p.id == requested), None)
        if not match:
            raise HTTPException(status_code=404, detail="Parent not found in this family")
        return match
    return parents[0]


def _profile_for(db: Session, family_id: str, parent: models.User, create: bool) -> Optional[models.ParentProfile]:
    profile = db.query(models.ParentProfile).filter(models.ParentProfile.user_id == parent.id).first()
    if profile is None and create:
        profile = models.ParentProfile(
            family_id=family_id, user_id=parent.id, radius_meters=settings.default_geofence_radius_m
        )
        db.add(profile)
        db.flush()
    return profile


def _to_response(parent: models.User, profile: Optional[models.ParentProfile]) -> schemas.LocationResponse:
    if profile is None:
        return schemas.LocationResponse(
            parent_id=parent.id,
            parent_name=parent.name,
            status="UNKNOWN",
            geofence=schemas.GeofenceInfo(configured=False, radius_meters=settings.default_geofence_radius_m),
        )
    status, distance = geo.geofence_state(
        profile.current_lat, profile.current_lng, profile.home_lat, profile.home_lng, profile.radius_meters
    )
    stale = bool(
        profile.last_location_updated
        and datetime.datetime.utcnow() - profile.last_location_updated
        > datetime.timedelta(minutes=settings.location_stale_minutes)
    )
    return schemas.LocationResponse(
        parent_id=parent.id,
        parent_name=parent.name,
        latitude=profile.current_lat,
        longitude=profile.current_lng,
        accuracy_m=profile.accuracy_m,
        last_updated=profile.last_location_updated,
        status=status,
        distance_from_home_m=int(round(distance)) if distance is not None else None,
        is_stale=stale,
        geofence=schemas.GeofenceInfo(
            configured=profile.home_lat is not None and profile.home_lng is not None,
            home_lat=profile.home_lat,
            home_lng=profile.home_lng,
            radius_meters=profile.radius_meters,
        ),
        sharing_enabled=bool(profile.share_location),
    )


@router.post("/family/{family_id}/location", response_model=schemas.LocationResponse)
def update_location(req: schemas.LocationUpdate, ctx: FamilyContext = Depends(family_ctx)):
    """Parent device reports its GPS fix. Only a parent can report their own position."""
    if ctx.user:
        if ctx.user.role != models.UserRole.PARENT.value:
            raise HTTPException(status_code=403, detail="Only the parent's own device can report location")
        parent = ctx.user
    else:
        parent = _pick_parent(ctx.db, ctx.family_id, req.parent_id)

    profile = _profile_for(ctx.db, ctx.family_id, parent, create=True)
    if profile.share_location is False:
        raise HTTPException(status_code=409, detail="Location sharing is turned off. Turn it on in Display & language to share again.")
    profile.share_location = True
    profile.current_lat = req.latitude
    profile.current_lng = req.longitude
    profile.accuracy_m = req.accuracy_m
    profile.last_location_updated = datetime.datetime.utcnow()

    state, _ = geo.geofence_state(
        req.latitude, req.longitude, profile.home_lat, profile.home_lng, profile.radius_meters
    )
    previous = profile.last_geofence_state
    if state != "UNKNOWN":
        profile.last_geofence_state = state
    ctx.db.commit()
    ctx.db.refresh(profile)

    if previous and state != "UNKNOWN" and state != previous:
        first_name = parent.name.split()[0]
        add_timeline_event(
            ctx.db,
            ctx.family_id,
            "LOCATION",
            f"{first_name} is back home" if state == "HOME" else f"{first_name} left home",
            None,
            "INFO",
            parent.id,
        )
    # Coordinates are deliberately not broadcast: clients re-fetch and the privacy matrix applies.
    events.publish(ctx.family_id, events.LOCATION_UPDATED, {"parent_id": parent.id, "status": state})
    return _to_response(parent, profile)


@router.get("/family/{family_id}/location", response_model=schemas.LocationResponse)
def get_location(parent_id: Optional[str] = Query(default=None), ctx: FamilyContext = Depends(LOCATION_READ)):
    parent = _pick_parent(ctx.db, ctx.family_id, parent_id)
    return _to_response(parent, _profile_for(ctx.db, ctx.family_id, parent, create=False))


@router.put("/family/{family_id}/location/home", response_model=schemas.LocationResponse)
def set_home_geofence(req: schemas.HomeGeofenceUpdate, ctx: FamilyContext = Depends(LOCATION_WRITE)):
    parent = _pick_parent(ctx.db, ctx.family_id, req.parent_id)
    profile = _profile_for(ctx.db, ctx.family_id, parent, create=True)

    if req.use_current_location:
        if profile.current_lat is None or profile.current_lng is None:
            raise HTTPException(status_code=409, detail="No location has been reported yet")
        profile.home_lat, profile.home_lng = profile.current_lat, profile.current_lng
    elif req.home_lat is not None and req.home_lng is not None:
        profile.home_lat, profile.home_lng = req.home_lat, req.home_lng
    else:
        raise HTTPException(status_code=422, detail="Provide home_lat and home_lng, or set use_current_location")

    profile.radius_meters = req.radius_meters
    state, _ = geo.geofence_state(
        profile.current_lat, profile.current_lng, profile.home_lat, profile.home_lng, profile.radius_meters
    )
    profile.last_geofence_state = state if state != "UNKNOWN" else None
    ctx.db.commit()
    ctx.db.refresh(profile)
    events.publish(ctx.family_id, events.LOCATION_UPDATED, {"parent_id": parent.id, "status": state})
    return _to_response(parent, profile)
