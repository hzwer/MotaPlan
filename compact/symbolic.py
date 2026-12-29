"""Search for a small rule under a specific action predicate. Never fit on the sixth run."""
import sys
from pathlib import Path
import numpy as np
from pysr import PySRRegressor

source = sys.argv[1]
predicate = 'use.bomb'
features = ['belowFrontier', 'near.reachable', 'outer.reachable', 'near.breakable',
            'outer.breakable', 'travel', 'floorGap', 'fromFrontier']
with Path(source).open() as f:
    names = f.readline().strip().split(',')
    rows = np.loadtxt(f, delimiter=',', dtype=np.float32)
rows = rows[rows[:, names.index(predicate)] == 1]
x = rows[:, [names.index(k) for k in features]]
y = 2 * rows[:, 1] - 1
fit = rows[:, 0] < 5
print(predicate, len(x), int(fit.sum()), int((y>0).sum()), features, flush=True)
model = PySRRegressor(
    binary_operators=['+', '-', '*', 'max', 'min'],
    unary_operators=['abs', 'square'],
    elementwise_loss='margin(a,b) = max(0.0f0, 1.0f0-a*b)',
    niterations=100, maxsize=19, populations=12, population_size=40,
    ncycles_per_iteration=75, precision=32, random_state=42,
    deterministic=True, parallelism='serial', batching=False,
    verbosity=0, progress=False, output_directory='runs/symbolic',
)
model.fit(x[fit], y[fit], variable_names=['v'+str(i) for i in range(len(features))])
for i, row in model.equations_.iterrows():
    scores = model.predict(x, index=i)
    wrong = (scores > 0) != (y > 0)
    print(row.complexity, int(wrong[fit].sum()), int(wrong[~fit].sum()),
          round(float((scores*y).min()), 4), row.equation, flush=True)
print(model.run_id_, flush=True)

# On integer features the fitted band reduces to two values.
z = x[:, 0] + x[:, 1]
if not np.array_equal((z - 4) * (z - 5) <= 0, y > 0):
    raise ValueError('The simplified bomb rule disagrees with the teacher')
