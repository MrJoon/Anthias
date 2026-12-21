import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, STATUS } from './queue.js';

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
  add('full','D')
  add('chat','E',0,true)
  assert.equal(h.queue.pump(),false)
  options.locked=false
  assert.equal(h.queue.pump(),true)
  assert.deepEqual(h.launched,['first','next','chat'])
  h.finishRunning()
  h.queue.cancel('future')
  h.queue.pump()
  assert.deepEqual(h.launched,['first','next','chat','later','second'])
})
