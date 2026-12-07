SELECT count(*) AS earthquakes,
       round(avg(magnitude), 2) AS mean_magnitude,
       max(magnitude) AS max_magnitude,
       round(max(depth_km), 2) AS deepest_km,
       count(*) FILTER (WHERE depth_km < 70) AS shallow,
       count(*) FILTER (WHERE depth_km >= 70 AND depth_km < 300) AS intermediate,
       count(*) FILTER (WHERE depth_km >= 300) AS deep
FROM earthquake_events
WHERE occurred_ms >= ? AND occurred_ms < ?;
