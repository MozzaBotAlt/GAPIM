CREATE TABLE IF NOT EXISTS grade_thresholds (
  id text PRIMARY KEY CHECK (id = 'default'),
  grades jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO grade_thresholds (id, grades)
VALUES (
  'default',
  '[{"grade":"A+","minMark":90,"point":0},{"grade":"A","minMark":80,"point":1},{"grade":"A-","minMark":75,"point":2},{"grade":"B+","minMark":70,"point":3},{"grade":"B","minMark":65,"point":4},{"grade":"C+","minMark":60,"point":5},{"grade":"C","minMark":50,"point":6},{"grade":"D","minMark":45,"point":7},{"grade":"E","minMark":40,"point":8},{"grade":"G","minMark":0,"point":9}]'::jsonb
)
ON CONFLICT (id) DO NOTHING;
