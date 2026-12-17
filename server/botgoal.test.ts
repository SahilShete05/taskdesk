import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeGoal, goalRun, reached, trackingJob } from './botgoal.ts';

const proposal = { action: 'propose', metric: 'Duration', target: 5, direction: 'down', source: 'CI · 24 h', unit: 'min', value: 13 };
const ok = (result: ReturnType<typeof changeGoal>) => {
  assert.ok(!('error' in result));
  return result;
};
test('goal proposal, owner approval, bounded runs, missing data and stop preserve unrelated jobs', () => {
  const jobs = [{ id: 'old', cron: '0 9 * * *', nextRunAt: 1, prompt: 'Other work' }];
  const g = ok(changeGoal(undefined, jobs, proposal, false, 'UTC')).goal!;
  const id = g.id;
  assert.ok('error' in changeGoal(g, jobs, { action: 'track', id }, false, 'UTC'));
  const tracked = ok(changeGoal(g, jobs, { action: 'track', id }, true, 'UTC'));
  assert.equal(tracked.jobs[1].cron, '1 9 * * *');
  assert.match(goalRun(tracked.goal!, 'bot').prompt, /Measurement only/);
  const change = (action: string, owner = true, goal = tracked.goal!, fields = {}) =>
    changeGoal(goal, tracked.jobs, { action, id, ...fields }, owner, 'UTC');
  assert.ok('error' in change('approve', false));
  assert.ok('error' in change('approve', true, g));
  assert.ok('error' in change('approve', true, tracked.goal!, { id: 'stale' }));
  let active = ok(change('approve')).goal!;
  const paused = ok(change('pause', true, active)).goal!;
  assert.equal(goalRun(paused, 'bot').goal.remaining, 3);
  active = ok(change('resume', true, paused)).goal!;
  for (let i = 2; i >= 0; i--) {
    active = goalRun(active, 'bot').goal;
    assert.equal(active.remaining, i);
  }
  assert.match(goalRun(active, 'bot').prompt, /Measurement only/);
  const missing = ok(change('read', false, active, { value: null, note: 'offline' })).goal!;
  assert.equal(missing.readings.at(-1)?.value, null);
  assert.equal(reached(missing), false);
  const met = ok(change('read', false, ok(change('approve')).goal!, { value: 5 })).goal!;
  assert.equal(met.remaining, 0);
  assert.equal(reached(met), true);
  assert.deepEqual(ok(change('stop')).jobs, jobs);
});
test('reject invalid baselines, keep zero, bound history and preserve first sample', () => {
  assert.ok('error' in changeGoal(undefined, [], { ...proposal, value: NaN }, false, 'UTC'));
  let g = ok(changeGoal(undefined, [], { ...proposal, direction: 'up', value: 0 }, false, 'UTC')).goal!;
  assert.equal(reached(g), false);
  for (let n = 0; n < 100; n++) g = ok(changeGoal({ ...g, tracking: true }, [], { action: 'read', id: g.id, value: n }, false, 'UTC')).goal!;
  assert.equal(g.readings.length, 90);
  assert.equal(g.readings[0].value, 0);
  assert.equal(reached(g), true);
});

test('the Bot can restyle a metric without touching measurements, schedules or permissions', () => {
  const g = { ...ok(changeGoal(undefined, [], proposal, false, 'UTC')).goal!, tracking: true, remaining: 2 };
  const id = g.id;
  const present = { action: 'present', id, chart: 'lollipop', color: 'purple', markers: false };
  const jobs = [{ id, cron: '1 9 * * *', prompt: 'Check', nextRunAt: 1 }];
  const styled = ok(changeGoal(g, jobs, present, false, 'UTC'));
  assert.deepEqual(styled.jobs, jobs);
  assert.deepEqual(styled.goal, { ...g, chart: 'lollipop', color: 'purple', markers: false });
  for (const fields of [{ id: 'stale' }, { remaining: 5 }, { target: 7 }, { markers: 'no' }, { chart: 'html' }, { color: 'red' }])
    assert.ok('error' in changeGoal(g, jobs, { ...present, ...fields }, false, 'UTC'));
  const read = ok(changeGoal(styled.goal, jobs, { action: 'read', id, value: 9, chart: 'line' }, false, 'UTC'));
  assert.equal(read.goal!.chart, 'line');
  assert.equal(read.goal!.remaining, 2);
  assert.equal(read.goal!.color, 'purple');
  const owner = ok(changeGoal(read.goal, jobs, { action: 'configure', id, target: 4, direction: 'down' }, true, 'UTC'));
  assert.equal(owner.goal!.remaining, 0);
  assert.equal(owner.goal!.chart, 'line');
});

test('empty source leaves a visible draft, never schedules until measured and approved', () => {
  const empty = { ...proposal, value: null };
  assert.ok('error' in changeGoal(undefined, [], empty, false, 'UTC'));
  const pending = ok(changeGoal(undefined, [], { ...empty, note: 'No rows' }, false, 'UTC')).goal!;
  const id = pending.id;
  assert.ok('error' in changeGoal(pending, [], { action: 'track', id }, true, 'UTC'));
  assert.ok('error' in changeGoal(pending, [], { action: 'baseline', id, value: null }, false, 'UTC'));
  const measure = { action: 'baseline', id, value: 0 };
  const draft = ok(changeGoal(pending, [], measure, false, 'UTC'));
  assert.equal(draft.goal!.readings[0].value, 0);
  assert.equal(draft.goal!.tracking, false);
  assert.equal(draft.jobs.length, 0);
  assert.ok('error' in changeGoal(draft.goal, [], measure, false, 'UTC'));
  assert.equal(ok(changeGoal(draft.goal, [], { action: 'track', id }, true, 'UTC')).jobs.length, 1);
});

test('owner description and chart pin survive readings while Auto follows the Bot', () => {
  const draft = ok(changeGoal(undefined, [], { ...proposal, description: '  Successful  builds on main  ' }, false, 'UTC')).goal!;
  assert.equal(draft.description, 'Successful builds on main');
  const track = ok(changeGoal(draft, [], { action: 'track', id: draft.id }, true, 'UTC'));
  const g = { ...track.goal!, remaining: 2 };
  const configure = { action: 'configure', id: g.id, description: 'Check the main build log, keep under 5 min', chartOverride: 'bars' };
  assert.ok('error' in changeGoal(g, track.jobs, configure, false, 'UTC'));
  const edited = ok(changeGoal(g, track.jobs, configure, true, 'UTC'));
  assert.equal(edited.goal!.remaining, 2);
  assert.equal(edited.goal!.target, g.target);
  assert.equal(edited.goal!.direction, g.direction);
  assert.deepEqual(edited.jobs, track.jobs);
  assert.match(goalRun(edited.goal!, 'task-1').prompt, /Check the main build log, keep under 5 min/);
  const read = ok(changeGoal(edited.goal, track.jobs, { action: 'read', id: g.id, chart: 'dots', value: 9 }, false, 'UTC')).goal!;
  assert.equal(read.description, configure.description);
  assert.equal(read.chartOverride, 'bars');
  const auto = ok(changeGoal(read, track.jobs, { ...configure, chartOverride: null, target: 4 }, true, 'UTC')).goal!;
  assert.equal(auto.chartOverride, undefined);
  assert.equal(auto.chart, 'dots');
  assert.equal(auto.source, draft.source);
  assert.deepEqual(auto.readings, read.readings);
  assert.equal(auto.remaining, 0);
});

test('tracking confirms the exact previewed first check and detects a newly occupied slot', () => {
  const now = Date.parse('2026-12-15T07:59:00Z');
  const tz = 'Europe/Berlin';
  const g = ok(changeGoal(undefined, [], proposal, false, tz, now)).goal!;
  const preview = trackingJob(g, [], true, tz, now);
  assert.ok(!('error' in preview));
  assert.equal(preview.nextRunAt, Date.parse('2026-12-15T08:00:00Z'));
  assert.equal(g.tracking, false);
  const confirmation = { action: 'track', id: g.id, firstCheck: preview.nextRunAt };
  assert.ok('error' in trackingJob(g, [], false, tz, now));
  assert.ok('error' in changeGoal(g, [{ ...preview, id: 'another-goal' }], confirmation, true, tz, now));
  assert.ok('error' in changeGoal(g, [], confirmation, true, tz, preview.nextRunAt));
  const tracked = ok(changeGoal(g, [], confirmation, true, tz, now));
  assert.deepEqual(tracked.jobs, [preview]);
  assert.equal(tracked.goal!.remaining, 0);
});

test('propose and history accept chronological historical readings, validate timestamps and protect live tracking', () => {
  const now = Date.parse('2026-12-16T20:00:00Z');
  const d1 = Date.parse('2026-12-14T09:00:00Z');
  const d2 = Date.parse('2026-12-15T09:00:00Z');
  const d3 = Date.parse('2026-12-16T09:00:00Z');
  const future = now + 60_000;

  // Propose with historical readings (unsorted ISO + ms) and current value.
  const proposed = ok(
    changeGoal(
      undefined,
      [],
      {
        ...proposal,
        value: 6,
        readings: [
          { at: '2026-12-15T09:00:00Z', value: 7.2, note: 'n=40' },
          { at: d1, value: 8.5 },
        ],
      },
      false,
      'UTC',
      now,
    ),
  ).goal!;
  assert.deepEqual(
    proposed.readings.map((r) => [r.at, r.value]),
    [
      [d1, 8.5],
      [d2, 7.2],
      [now, 6],
    ],
  );
  assert.equal(proposed.readings[1].note, 'n=40');

  // Propose with only readings (no separate value).
  const onlyHistory = ok(
    changeGoal(
      undefined,
      [],
      {
        action: 'propose',
        metric: 'Queue time',
        target: 4,
        direction: 'down',
        source: 'CI',
        unit: 'min',
        readings: [
          { at: d1, value: 7 },
          { at: d2, value: 6.5 },
        ],
      },
      false,
      'UTC',
      now,
    ),
  ).goal!;
  assert.equal(onlyHistory.readings.length, 2);
  assert.equal(onlyHistory.readings.at(-1)!.value, 6.5);

  // Reject future timestamps, empty arrays, and null without note.
  assert.ok('error' in changeGoal(undefined, [], { ...proposal, readings: [] }, false, 'UTC', now));
  assert.ok('error' in changeGoal(undefined, [], { ...proposal, readings: [{ at: future, value: 5 }] }, false, 'UTC', now));
  assert.ok('error' in changeGoal(undefined, [], { ...proposal, readings: [{ at: d1, value: null }] }, false, 'UTC', now));

  // Backfill history on an existing draft goal without starting tracking or changing permissions.
  const draft = ok(changeGoal(undefined, [], proposal, false, 'UTC', now)).goal!;
  const backfilled = ok(
    changeGoal(
      draft,
      [],
      {
        action: 'history',
        id: draft.id,
        readings: [
          { at: d2, value: 14 },
          { at: d1, value: 16 },
        ],
        chart: 'line',
      },
      false,
      'UTC',
      now,
    ),
  );
  assert.equal(backfilled.goal!.tracking, false);
  assert.equal(backfilled.goal!.chart, 'line');
  assert.deepEqual(
    backfilled.goal!.readings.map((r) => [r.at, r.value]),
    [
      [d1, 16],
      [d2, 14],
      [now, 13],
    ],
  );

  // Reject unrelated fields in history updates.
  assert.ok('error' in changeGoal(draft, [], { action: 'history', id: draft.id, readings: [{ at: d1, value: 16 }], remaining: 3 }, false, 'UTC', now));

  // Tracked goal allows backfilling earlier timestamps, but rejects timestamps >= latest live reading.
  const tracked = ok(changeGoal(draft, [], { action: 'track', id: draft.id }, true, 'UTC', now));
  const trackedBackfill = ok(
    changeGoal(tracked.goal, tracked.jobs, { action: 'history', id: draft.id, readings: [{ at: d3, value: 15 }] }, false, 'UTC', now),
  );
  assert.deepEqual(
    trackedBackfill.goal!.readings.map((r) => [r.at, r.value]),
    [
      [d3, 15],
      [now, 13],
    ],
  );
  assert.ok('error' in changeGoal(tracked.goal, tracked.jobs, { action: 'history', id: draft.id, readings: [{ at: now, value: 1 }] }, false, 'UTC', now));
  assert.ok('error' in changeGoal(tracked.goal, tracked.jobs, { action: 'history', id: draft.id, readings: [{ at: now + 1, value: 1 }] }, false, 'UTC', now + 10));

  // Pending null baseline rejects history until measured.
  const pending = ok(changeGoal(undefined, [], { ...proposal, value: null, note: 'No runs yet' }, false, 'UTC', now)).goal!;
  assert.ok('error' in changeGoal(pending, [], { action: 'history', id: pending.id, readings: [{ at: d1, value: 10 }] }, false, 'UTC', now));
});
