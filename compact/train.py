"""Fit the six-run teacher trace; only export a model with positive signed margins."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn

FIELDS = """attack blue defense downFloorDistance exits floorGap fromFrontier
goal.atk goal.conservation goal.def goal.money goal.yellow_keys goldBand
healthBand localArea loss menuLength near.door near.enemy near.key near.loot
near.potion near.reachable outer.door outer.enemy outer.key outer.loot
outer.potion outer.reachable outer.space red reward safeArea travel type.atk
type.collect type.hp upFloorDistance use.bomb use.downFly yellow""".split()


class Sine(nn.Module):
    def forward(self, x):
        return x.sin()


def fit(raw, labels):
    torch.manual_seed(154)
    torch.set_num_threads(3)
    net = nn.Sequential(nn.Linear(len(FIELDS), 24), Sine(), nn.Linear(24, 24), Sine(),
                        nn.Linear(24, 16), Sine(), nn.Linear(16, 1))
    a = raw.astype(np.float32)
    mean, std = a.mean(0), a.std(0).clip(.55)
    x = torch.from_numpy((a - mean) / std)
    y = torch.tensor(labels[:, None], dtype=torch.float32)
    weights = torch.where(y > 0, 3., 1.)
    adam = torch.optim.Adam(net.parameters(), lr=.008)
    for epoch in range(160):
        if epoch in (50, 100, 130):
            adam.param_groups[0]['lr'] *= .5
        for idx in torch.randperm(len(y)).split(2048):
            loss = (nn.functional.softplus(.5 - net(x[idx]) * y[idx]) * weights[idx]).mean()
            adam.zero_grad()
            loss.backward()
            adam.step()

    # Focus L-BFGS on hard cases. Recheck the entire trace after each update.
    opt = torch.optim.LBFGS(net.parameters(), lr=.9, max_iter=40, history_size=30,
                            line_search_fn='strong_wolfe', tolerance_change=1e-11, tolerance_grad=1e-9)
    for _ in range(100):
        margin = net(x).detach() * y
        if margin.min() > .2:
            break
        hard = margin.flatten() < 3
        xx, yy = x[hard], y[hard]

        def step():
            opt.zero_grad()
            loss = torch.relu(1 - net(xx) * yy).square().sum()
            loss.backward()
            return loss
        opt.step(step)

    layers = [np.c_[m.weight.detach().numpy(), m.bias.detach().numpy()].astype(float) for m in net[::2]]
    layers[0][:, :-1] /= std
    layers[0][:, -1] -= layers[0][:, :-1] @ mean
    return layers


def quantize(raw, labels, layers):
    torch.set_num_threads(1)
    limits = [31, 63, 127, 127]
    # sin(t + kπ) = (-1)^k sin(t). Fold the sign into the next matrix.
    for i, w in enumerate(layers[:-1]):
        k = np.rint(w[:, -1] / np.pi)
        w[:, -1] -= k * np.pi
        layers[i + 1][:, :-1] *= 1 - 2 * (k % 2)
    first = layers[0]
    units = 2. ** np.floor(np.log2(max(abs(first[:, -1]).max(), 1) / abs(first[:, :-1]).max(0)))
    first[:, :-1] *= units
    scales = [round(abs(w).max() / limit * 1.001, 7) for w, limit in zip(layers, limits)]
    x = torch.tensor(raw / units, dtype=torch.float32)
    y = torch.tensor(labels, dtype=torch.float32)
    params = [torch.tensor(w / s, dtype=torch.float32, requires_grad=True) for w, s in zip(layers, scales)]

    def score(h):
        for i, (w, scale) in enumerate(zip(params, scales)):
            h = (h @ w[:, :-1].T + w[:, -1]) * scale
            if i < len(params) - 1:
                h = h.sin()
        return h.flatten()

    # Freeze one block of columns at a time. Compensate first-layer bias for the
    # mean rounding error, then refit the remaining coefficients under box constraints.
    for i, w in enumerate(params):
        if i == 0:
            delta = (w[:, :-1] - w[:, :-1].round()).abs()
            order = (x.std(0) * delta.mean(0)).argsort(descending=True)
            blocks = [*order.chunk(16), [-1]]
        else:
            blocks = torch.arange(w.shape[1]).chunk([0, 8, 6, 1][i])
        free = torch.ones_like(w)
        for cols in blocks:
            with torch.no_grad():
                shift = w[:, cols].round() - w[:, cols]
                w[:, cols] = w[:, cols].round()
                if i == 0 and cols is not blocks[-1]:
                    w[:, -1] -= shift @ x[:, cols].mean(0)
                free[:, cols] = 0
            if i == len(params) - 1:
                break
            for _ in range(5):
                margin = score(x).detach() * y
                if margin.min() > .175:
                    break
                xx, yy = x[margin < 2], y[margin < 2]
                opt = torch.optim.LBFGS(params[i:], max_iter=48, line_search_fn='strong_wolfe',
                                        tolerance_grad=1e-8, tolerance_change=1e-10)

                def step():
                    opt.zero_grad()
                    loss = torch.relu(.7 - score(xx) * yy).square().sum()
                    loss += sum(torch.relu(p.abs() - lim).square().sum()
                                for p, lim in zip(params[i:], limits[i:]))
                    loss.backward()
                    w.grad.mul_(free)
                    return loss
                opt.step(step)
                with torch.no_grad():
                    for p, lim in zip(params[i:], limits[i:]):
                        p.clamp_(-lim, lim)
        w.requires_grad_(False)
    return units, scales, [w.numpy().astype(float) for w in params]


def polish(x, labels, scales, layers):
    # Coordinate descent on the last sine layer and output, with integer steps.
    rng = np.random.default_rng(123)
    for w, s in zip(layers[:2], scales[:2]):
        x = np.sin((x @ w[:, :-1].T + w[:, -1]) * s)
    x = np.c_[x, np.ones(len(x))]
    hidden, out = layers[2], layers[3][0]
    for iteration in range(120):
        z = (x @ hidden.T) * scales[2]
        margin = (np.sin(z) @ out[:-1] + out[-1]) * scales[3] * labels
        if margin.min() > .01:
            return float(margin.min())
        mask = margin < min(.65, max(.25, -margin.min() * 1.75))
        y, a, b, m = labels[mask], x[mask], z[mask], margin[mask]
        goal = max(.04, .24 / (1 + .04 * iteration))

        def choose(options):
            return (np.maximum(goal - options, 0.) ** 2).sum(0).argmin()

        for j in rng.permutation(len(hidden)):
            c = out[j] * scales[3] * y
            for k in rng.permutation(a.shape[1]):
                base = m - c * np.sin(b[:, j])
                delta = np.clip(hidden[j, k] + np.array([0, -1, 1, -2, 2]), -127, 127) - hidden[j, k]
                candidate = b[:, j, None] + a[:, k, None] * (scales[2] * delta)
                options = base[:, None] + c[:, None] * np.sin(candidate)
                idx = choose(options)
                if idx:
                    m, b[:, j] = options[:, idx], candidate[:, idx]
                    hidden[j, k] += delta[idx]
        for k in rng.permutation(out.size):
            value = np.sin(b[:, k]) if k < b.shape[1] else 1.
            delta = np.clip(out[k] + np.array([0, -1, 1]), -127, 127) - out[k]
            options = m[:, None] + (value * scales[3] * y)[:, None] * delta
            idx = choose(options)
            m = options[:, idx]
            out[k] += delta[idx]
    raise ValueError('Could not reproduce the trace with a safe margin')


def train(source, dest):
    with Path(source).open() as f:
        header = f.readline().strip().split(',')
        data = np.loadtxt(f, delimiter=',', dtype=np.int32)
    labels = data[:, header.index('accept')].astype(float) * 2 - 1
    raw = data[:, [header.index(k) for k in FIELDS]].astype(float)
    if len(raw) != 76509 or sum(labels > 0) != 6607:
        raise ValueError('Expected the complete six-run trace')
    layers = fit(raw, labels)
    print('Fitted float model', flush=True)
    units, scales, layers = quantize(raw, labels, layers)
    margin = polish(raw / units, labels, scales, layers)
    meta = [FIELDS, [int(v) if v >= 1 else v for v in units], scales, list(map(len, layers))]
    blob = json.dumps(meta, separators=(',', ':')).encode() + b'\n'
    for w in layers:
        if not np.array_equal(w, w.astype(np.int8)):
            raise ValueError('Non-integer or out-of-range coefficient')
        blob += w.astype(np.int8).tobytes()
    pack = "process.stdout.write(require('node:zlib').brotliCompressSync(require('node:fs').readFileSync(0)))"
    result = subprocess.run(['node', '-e', pack], input=blob, stdout=subprocess.PIPE, check=True)
    with Path(dest).open('xb') as f:
        f.write(result.stdout)
    print(f'{len(labels)} labels, min margin {margin:.6g}, {len(result.stdout)} bytes')


if __name__ == '__main__':
    train(*sys.argv[1:])
