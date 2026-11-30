import math
from typing import Optional, Tuple


EARTH_RADIUS_METERS = 6371000.0


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate the great-circle distance between two GPS coordinates in meters."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lng2 - lng1)

    a = (
        math.sin(delta_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return EARTH_RADIUS_METERS * c


def geofence_state(
    current_lat: Optional[float],
    current_lng: Optional[float],
    home_lat: Optional[float],
    home_lng: Optional[float],
    radius_meters: Optional[float] = 200.0,
) -> Tuple[str, Optional[float]]:
    """Determine whether coordinates fall inside or outside a home geofence.

    Returns:
        (status, distance_meters) where status is 'HOME', 'AWAY', or 'UNKNOWN'.
    """
    if (
        current_lat is None
        or current_lng is None
        or home_lat is None
        or home_lng is None
    ):
        return ("UNKNOWN", None)

    distance = haversine_m(current_lat, current_lng, home_lat, home_lng)
    threshold = radius_meters if radius_meters and radius_meters > 0 else 200.0

    if distance <= threshold:
        return ("HOME", distance)
    return ("AWAY", distance)
