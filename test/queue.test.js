import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, waiting, STATUS } from '../server/jobs/queue.js';

function createHarness(options = {}) {
  const jobs = options.jobs ?? [];
  let project = options.project ?? 'proj-1';
  const supported = new Set(options.modes ?? ['build', 'test']);
  const launched = [];
  let saves = 0;
  let persisted = JSON.stringify(jobs);

  const queue = createQueue({
    jobs,
    currentId: () => project,
    active: () => options.locked ?? false,
    launch: (job) => {
      job.status = STATUS.RUNNING;
      launched.push(job.id);
    },
    save: () => {
      saves++;
      persisted = JSON.stringify(jobs);
    },
    supports: (mode) => supported.has(mode),
  });

  return {
    jobs,
    queue,
    launched,
    getSaves: () => saves,
    getPersisted: () => persisted,
    setProject: (id) => {
      project = id;
    },
    finishRunning: () => {
      for (const job of jobs) {
        if (job.status === STATUS.RUNNING) {
          job.status = '완료';
        }
      }
    },
    setModes: (modes) => {
      supported.clear();
      for (const m of modes) supported.add(m);
    },
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('enqueue inserts job itself newest-first with status 대기열 and persists via save', (t) => {
  const h = createHarness();
  t.after(() => h.queue.close());

  const job1 = { id: 'j1', mode: 'build' };
  const job2 = { id: 'j2', mode: 'test' };

  assert.equal(h.queue.enqueue(job1, 0), true);
  assert.equal(h.queue.enqueue(job2, Date.now() + 10_000), true);

  assert.equal(h.jobs[0], job2);
  assert.equal(h.jobs[1], job1);
  assert.equal(job1.status, '대기열');
  assert.equal(job2.status, '대기열');
  assert.equal(h.getSaves(), 2);
});

test('enqueue validates when, local authorized only, duplicate id, and max 20', (t) => {
  const h = createHarness();
  t.after(() => h.queue.close());

  assert.equal(h.queue.enqueue({ id: 'bad-neg', mode: 'build' }, -1), false);
  assert.equal(h.queue.enqueue({ id: 'bad-nan', mode: 'build' }, Number.NaN), false);
  assert.equal(h.queue.enqueue({ id: 'bad-inf', mode: 'build' }, Number.POSITIVE_INFINITY), false);
  assert.equal(h.queue.enqueue({ id: 'bad-float', mode: 'build' }, 12.5), false);
  assert.equal(h.queue.enqueue({ id: 'bad-str', mode: 'build' }, '0'), false);
  assert.equal(h.queue.enqueue({ id: 'bad-null', mode: 'build' }, null), false);

  assert.equal(h.queue.enqueue({ id: 'remote-1', mode: 'build', local: false }, 0), false);
  assert.equal(h.queue.enqueue({ id: 'remote-2', mode: 'build', remote: true }, 0), false);
  assert.equal(h.queue.enqueue({ id: 'unauth', mode: 'build', authorized: false }, 0), false);

  const future = Date.now() + 60_000;
  for (let i = 1; i <= 20; i++) {
    assert.equal(h.queue.enqueue({ id: `j${i}`, mode: 'build' }, future), true);
  }
  assert.equal(h.queue.enqueue({ id: 'j1', mode: 'build' }, future), false);
  assert.equal(h.queue.enqueue({ id: 'j21', mode: 'build' }, future), false);

  assert.equal(h.queue.cancel('j1'), true);
  assert.equal(h.queue.enqueue({ id: 'j21', mode: 'build' }, future), true);
});

test('pump keeps FIFO order within one session', (t) => {
  const h = createHarness();
  t.after(() => h.queue.close());

  h.queue.enqueue({ id: 'first', mode: 'build' }, 0);
  h.queue.enqueue({ id: 'second', mode: 'build' }, 0);

  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['first']);
  assert.equal(h.jobs[1].status, '실행 중');
  assert.equal(h.jobs[0].status, '대기열');

  assert.equal(h.queue.pump(), false);
  assert.deepEqual(h.launched, ['first']);

  h.finishRunning();
  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['first', 'second']);
  assert.equal(h.jobs[0].status, '실행 중');
});

test('pump checks supports(mode) and does not launch unsupported modes', (t) => {
  const h = createHarness({ modes: ['build'] });
  t.after(() => h.queue.close());

  h.queue.enqueue({ id: 'deploy-1', session: 'deploy', mode: 'deploy' }, 0);
  h.queue.enqueue({ id: 'build-1', mode: 'build' }, 0);

  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['build-1']);

  h.finishRunning();
  assert.equal(h.queue.pump(), false);
  assert.deepEqual(h.launched, ['build-1']);

  h.setModes(['build', 'deploy']);
  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['build-1', 'deploy-1']);
});

test('no launch for inactive projects until project becomes active', (t) => {
  const h = createHarness({ project: 'proj-a' });
  t.after(() => h.queue.close());

  h.queue.enqueue({ id: 'a1', mode: 'build' }, 0);
  h.setProject('proj-b');

  assert.equal(h.queue.pump(), false);
  assert.deepEqual(h.launched, []);

  h.queue.enqueue({ id: 'b1', mode: 'build' }, 0);
  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['b1']);

  h.finishRunning();
  h.setProject('proj-a');
  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['b1', 'a1']);
});

test('cancel marks queued job 취소됨, persists, and prevents launch', (t) => {
  const h = createHarness();
  t.after(() => h.queue.close());

  const job = { id: 'c1', mode: 'build' };
  h.queue.enqueue(job, 0);
  const savesBefore = h.getSaves();

  assert.equal(h.queue.cancel('c1'), true);
  assert.equal(job.status, '취소됨');
  assert.equal(h.getSaves(), savesBefore + 1);
  assert.equal(h.queue.cancel('c1'), false);
  assert.equal(h.queue.cancel('missing'), false);

  assert.equal(h.queue.pump(), false);
  assert.deepEqual(h.launched, []);
});

test('auto timer launches scheduled task when due and close stops pending timer', async (t) => {
  const h = createHarness();
  t.after(() => h.queue.close());

  const due = Date.now() + 40;
  h.queue.enqueue({ id: 'sched-1', mode: 'build' }, due);

  assert.equal(h.queue.pump(), false);
  assert.deepEqual(h.launched, []);

  await wait(80);
  assert.deepEqual(h.launched, ['sched-1']);

  h.finishRunning();
  h.queue.enqueue({ id: 'sched-2', mode: 'build' }, Date.now() + 30);
  h.queue.close();

  await wait(60);
  assert.deepEqual(h.launched, ['sched-1']);
});

test('persisted queue runs scheduled and due tasks after restart', async (t) => {
  const h1 = createHarness({ project: 'proj-r' });
  const due = Date.now() + 40;
  h1.queue.enqueue({ id: 'after-restart', mode: 'test' }, due);
  const snapshot = h1.getPersisted();
  h1.queue.close();

  const restoredJobs = JSON.parse(snapshot);
  const h2 = createHarness({ jobs: restoredJobs, project: 'proj-r' });
  t.after(() => h2.queue.close());

  assert.deepEqual(h2.launched, []);
  await wait(80);
  assert.deepEqual(h2.launched, ['after-restart']);
  assert.equal(restoredJobs[0].status, '실행 중');
});

test('다른 대화는 한 번에 시작하고 예약된 대화의 순서를 지킨다',t=>{
  const options={locked:true}
  const h=createHarness(options)
  t.after(()=>h.queue.close())
  const add=(id,session,when=0,chat=false)=>h.queue.enqueue({id,session,mode:'build',chat},when)
  add('future','A',Date.now()+60000)
  add('later','A')
  add('first','B')
  add('second','B')
  add('next','C')
  add('third','F')
  add('full','D')
  add('chat','E',0,true)
  add('extra','G',0,true)
  assert.equal(h.queue.pump(),false)
  options.locked=false
  assert.equal(h.queue.pump(),true)
  assert.deepEqual(h.launched,['first','next','third','chat'])
  const reason=id=>waiting(h.jobs,h.jobs.find(job=>job.id===id))
  assert.equal(reason('second'),'session')
  assert.equal(reason('full'),'project')
  assert.equal(reason('extra'),'server')
  h.finishRunning()
  h.queue.cancel('future')
  h.queue.pump()
  assert.deepEqual(h.launched,['first','next','third','chat','later','second','full','extra'])
})

// Quota waits use their own clock, so five-minute checks need no real waiting.
const MINUTE = 60_000;
function limitHarness(t, { jobs = [], at = Date.UTC(2030, 0, 1) } = {}) {
  const clock = { at };
  const usable = new Set();
  const launched = [];
  const saved = { text: JSON.stringify(jobs), count: 0 };
  let answer = {};
  const queue = createQueue({
    jobs,
    currentId: () => 'p',
    active: () => false,
    launch: (job) => {
      job.status = STATUS.RUNNING;
      launched.push(job.id);
    },
    save: () => {
      saved.text = JSON.stringify(jobs);
      saved.count++;
    },
    supports: () => true,
    check: (job) => (usable.has(job.mode) ? { usable: true } : { usable: false, ...answer }),
    now: () => clock.at,
  });
  t.after(() => queue.close());
  return { jobs, queue, clock, usable, launched, saved, report: (value) => (answer = value) };
}
const limited = (id, session = id, mode = 'Codex') => ({ id, session, mode });
const fiveLimit = (resetAt) => ({ agent: 'Codex', reason: 'exhausted', windows: [{ window: 'five', resetAt }], resetAt });

test('한도 대기는 리셋 시각에 확인하고 쓸 수 없으면 5분씩 계속 미룬 뒤 가능해지면 실행한다', (t) => {
  const h = limitHarness(t);
  const resetAt = h.clock.at + 60 * MINUTE;
  const job = limited('a');
  assert.equal(h.queue.reserve(job, fiveLimit(resetAt)), true);
  assert.equal(job.status, STATUS.QUEUED);
  assert.equal(job.when, resetAt);
  assert.equal(job.waiting, 'limit');
  assert.deepEqual(job.limitWait, { ...fiveLimit(resetAt), nextCheckAt: resetAt, attempts: 0 });
  assert.equal(waiting(h.jobs, job, h.clock.at), 'limit');

  h.clock.at = resetAt - 1;
  h.queue.pump();
  assert.equal(job.limitWait.attempts, 0);

  h.clock.at = resetAt;
  for (let attempt = 1; attempt <= 30; attempt++) {
    assert.equal(h.queue.pump(), false);
    assert.equal(job.limitWait.attempts, attempt);
    assert.equal(job.when, h.clock.at + 5 * MINUTE);
    assert.equal(job.limitWait.nextCheckAt, job.when);
    assert.equal(job.status, STATUS.QUEUED);
    // An early wake-up neither checks again nor moves the time.
    h.queue.pump();
    assert.equal(job.limitWait.attempts, attempt);
    h.clock.at = job.when;
  }

  h.usable.add('Codex');
  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['a']);
  assert.equal('waiting' in job, false);
  assert.equal(job.limitWait.attempts, 30);
  assert.equal(job.limitWait.nextCheckAt, null);
});

test('리셋 시각을 모르거나 이미 지났으면 5분 뒤 확인으로 시작한다', (t) => {
  const h = limitHarness(t);
  const unknown = limited('unknown');
  const past = limited('past');
  h.queue.reserve(unknown, fiveLimit(null));
  h.queue.reserve(past, fiveLimit(h.clock.at));
  assert.equal(unknown.when, h.clock.at + 5 * MINUTE);
  assert.equal(past.when, h.clock.at + 5 * MINUTE);
  assert.equal(unknown.limitWait.resetAt, null);
});

test('확인할 때 바뀐 소진 사유를 대기 정보에 반영한다', (t) => {
  const h = limitHarness(t);
  const job = limited('a');
  h.queue.reserve(job, fiveLimit(h.clock.at + MINUTE));
  h.clock.at += MINUTE;
  const windows = [{ window: 'week', resetAt: null }];
  h.report({ agent: 'Codex', reason: 'reserved', windows, resetAt: null });
  h.queue.pump();
  assert.deepEqual(job.limitWait, {
    agent: 'Codex', reason: 'reserved', windows, resetAt: null, nextCheckAt: h.clock.at + 5 * MINUTE, attempts: 1,
  });
});

test('한도 대기 작업은 같은 대화와 다른 대화의 작업을 막지 않는다', (t) => {
  const h = limitHarness(t);
  h.usable.add('Claude');
  h.queue.reserve(limited('wait', 's'), fiveLimit(h.clock.at + MINUTE));
  const same = limited('same', 's', 'Claude');
  assert.equal(waiting(h.jobs, same, h.clock.at), null);
  h.queue.enqueue(same);
  h.queue.enqueue(limited('other', 'o', 'Claude'));
  assert.equal(waiting(h.jobs, same, h.clock.at), null);
  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['same', 'other']);

  // Also once its check is due and quota is still missing.
  for (const job of h.jobs) if (job.status === STATUS.RUNNING) job.status = '완료';
  h.clock.at += MINUTE;
  h.queue.enqueue(limited('later', 's', 'Claude'));
  h.queue.pump();
  assert.deepEqual(h.launched, ['same', 'other', 'later']);
});

test('한도가 풀려도 자리가 없으면 확인을 미루지 않고 실제 대기 이유를 보인다', (t) => {
  const running = { id: 'run', session: 's', projectId: 'p', mode: 'Claude', status: STATUS.RUNNING };
  const h = limitHarness(t, { jobs: [running] });
  const job = limited('a', 's');
  h.queue.reserve(job, fiveLimit(h.clock.at + MINUTE));
  assert.equal(waiting(h.jobs, job, h.clock.at), 'limit');
  h.clock.at += MINUTE;
  h.usable.add('Codex');
  assert.equal(h.queue.pump(), false);
  assert.equal(job.limitWait.attempts, 0);
  assert.equal(job.waiting, 'session');
  assert.equal(waiting(h.jobs, job, h.clock.at), 'session');
  running.status = '완료';
  assert.equal(h.queue.pump(), true);
  assert.deepEqual(h.launched, ['a']);
});

test('한도 대기 상태는 서버를 다시 시작해도 이어진다', (t) => {
  const before = limitHarness(t);
  before.queue.reserve(limited('a'), fiveLimit(before.clock.at + MINUTE));
  before.clock.at += MINUTE;
  before.queue.pump();
  before.queue.close();

  const after = limitHarness(t, { jobs: JSON.parse(before.saved.text), at: before.clock.at });
  const [job] = after.jobs;
  assert.equal(job.limitWait.attempts, 1);
  assert.equal(waiting(after.jobs, job, after.clock.at), 'limit');
  after.clock.at += 5 * MINUTE;
  after.queue.pump();
  assert.equal(job.limitWait.attempts, 2);
  after.usable.add('Codex');
  after.clock.at += 5 * MINUTE;
  after.queue.pump();
  assert.deepEqual(after.launched, ['a']);
});

test('한도 대기 작업은 기존 취소로 취소되고 다시 실행되지 않는다', (t) => {
  const h = limitHarness(t);
  const job = limited('a');
  h.queue.reserve(job, fiveLimit(h.clock.at + MINUTE));
  assert.equal(h.queue.cancel('a'), true);
  assert.equal(job.status, STATUS.CANCELLED);
  assert.equal('waiting' in job, false);
  assert.equal(JSON.parse(h.saved.text)[0].status, STATUS.CANCELLED);
  h.usable.add('Codex');
  h.clock.at += 60 * MINUTE;
  assert.equal(h.queue.pump(), false);
  assert.deepEqual(h.launched, []);
});

test('한도 예약도 원격 권한, 중복, 대기열 상한을 지키고 거절하면 작업을 바꾸지 않는다', (t) => {
  const h = limitHarness(t);
  const remote = { ...limited('r'), remote: true };
  assert.equal(h.queue.reserve(remote, fiveLimit(null)), false);
  assert.equal('limitWait' in remote, false);
  for (let i = 0; i < 20; i++) assert.equal(h.queue.reserve(limited('j' + i), fiveLimit(null)), true);
  assert.equal(h.queue.reserve(limited('j0'), fiveLimit(null)), false);
  assert.equal(h.queue.reserve(limited('full'), fiveLimit(null)), false);
});

test('한도 대기 작업은 타이머만으로 확인되고 실행된다', async (t) => {
  const launched = [];
  let checks = 0;
  const queue = createQueue({
    jobs: [], currentId: () => 'p', active: () => false, save() {}, supports: () => true,
    launch: (job) => { job.status = STATUS.RUNNING; launched.push(job.id); },
    check: () => ({ usable: ++checks > 0 }),
  });
  t.after(() => queue.close());
  queue.reserve(limited('a'), fiveLimit(Date.now() + 40));
  assert.deepEqual(launched, []);
  await wait(120);
  assert.deepEqual(launched, ['a']);
});

test('직접 정한 시작 시각이 리셋보다 늦으면 그 시각까지 미루고 잘못된 시각은 거절한다', (t) => {
  const h = limitHarness(t);
  const resetAt = h.clock.at + 60 * MINUTE;
  const job = limited('late');
  assert.equal(h.queue.reserve(job, fiveLimit(resetAt), -1), false);
  assert.equal(h.queue.reserve(job, fiveLimit(resetAt), resetAt + 30 * MINUTE), true);
  assert.equal(job.when, resetAt + 30 * MINUTE);
  assert.equal(job.limitWait.nextCheckAt, job.when);
  const early = limited('early');
  h.queue.reserve(early, fiveLimit(resetAt), h.clock.at + MINUTE);
  assert.equal(early.when, resetAt);
});
