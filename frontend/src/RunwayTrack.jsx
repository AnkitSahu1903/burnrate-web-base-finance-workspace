export function RunwayTrack({ months, threshold }) {
  const scale = Math.max(months, threshold ?? 12) * 1.15;

  return <figure className="threshold-rail" aria-hidden="true">
    <i className="threshold-fill" style={{ width: `${months / scale * 100}%` }} />
    {threshold != null && <i className="threshold-marker" style={{ left: `${threshold / scale * 100}%` }} />}
  </figure>;
}
