// How the device is physically held, from a deviceorientation event's beta and
// gamma (degrees). Unlike screen.orientation, this keeps tracking the device
// while the browser has locked the screen's orientation, as Chrome on Android
// does while a landscape video is fullscreen.
//
// Returns 'portrait' or 'landscape', or null when there is no clear answer: the
// device is lying near flat, held diagonally, or the sensor gave no reading.
// The thresholds follow Chromium's own media controls: flat below 24 degrees of
// elevation, and within 23 degrees of an axis to count as held that way.

const DEG = Math.PI / 180;
const FLAT_ELEVATION = 24;
const AXIS_TOLERANCE = 23;

export function physicalOrientation(beta, gamma) {
  if (typeof beta !== 'number' || typeof gamma !== 'number') return null;
  // Gravity's components along the screen's short (x) and long (y) axes.
  const x = Math.cos(beta * DEG) * Math.sin(gamma * DEG);
  const y = Math.sin(beta * DEG);
  if (Math.hypot(x, y) < Math.sin(FLAT_ELEVATION * DEG)) return null;
  // 0 degrees: upright (either way up). 90 degrees: on its side.
  const angle = Math.atan2(Math.abs(x), Math.abs(y)) / DEG;
  if (angle < AXIS_TOLERANCE) return 'portrait';
  if (angle > 90 - AXIS_TOLERANCE) return 'landscape';
  return null;
}
