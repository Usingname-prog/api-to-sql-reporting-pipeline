WITH RECURSIVE calendar(day) AS (
    SELECT date(? / 1000.0, 'unixepoch')
    UNION ALL
    SELECT date(day, '+1 day') FROM calendar
    WHERE date(day, '+1 day') < date(? / 1000.0, 'unixepoch')
), event_days AS (
    SELECT date(occurred_ms / 1000.0, 'unixepoch') AS day,
           count(*) AS earthquakes,
           round(avg(magnitude), 2) AS mean_magnitude,
           max(magnitude) AS max_magnitude,
           round(max(depth_km), 2) AS deepest_km
    FROM earthquake_events
    WHERE occurred_ms >= ? AND occurred_ms < ?
    GROUP BY day
)
SELECT calendar.day, coalesce(earthquakes, 0) AS earthquakes,
       mean_magnitude, max_magnitude, deepest_km
FROM calendar LEFT JOIN event_days USING (day)
ORDER BY calendar.day;
