const MAX_QUEUE_SIZE = 20;
const MAX_TIMEOUT_MS = 2_147_483_647;

export const STATUS = Object.freeze({
  QUEUED: '대기열',
  RUNNING: '실행 중',
  CANCELLED: '취소됨',
});

function isLocalAuthorized(job) {
  if (!job || typeof job !== 'object') return false;
  if (job.local === false || job.remote === true) return false;
  if (job.authorized === false) return false;
  return true;
}

function isValidWhen(when) {
  return typeof when === 'number' && Number.isSafeInteger(when) && when >= 0;
}

export function createQueue({ jobs, currentId, active, launch, save, supports }) {
  let timer = null;
  let closed = false;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function armTimer(allowImmediate) {
    clearTimer();
    if (closed) return;

    const now = Date.now();
    const projectId = currentId();
    const isBusy = Boolean(active());
    let nextDelay = null;

    for (let i = jobs.length - 1; i >= 0; i--) {
      const job = jobs[i];
      if (!job || job.status !== STATUS.QUEUED) continue;
      if (!isLocalAuthorized(job)) continue;

      const dueAt = isValidWhen(job.when) ? job.when : 0;
      if (dueAt <= now) {
        if (
          allowImmediate &&
          !isBusy &&
          projectId != null &&
          job.projectId === projectId &&
          supports(job.mode,job)
        ) {
          nextDelay = 0;
          break;
        }
        continue;
      }

      const delay = dueAt - now;
      if (nextDelay === null || delay < nextDelay) {
        nextDelay = delay;
      }
    }

    if (nextDelay !== null) {
      timer = setTimeout(() => {
        timer = null;
        pump();
      }, Math.min(nextDelay, MAX_TIMEOUT_MS));
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    }
  }

  function enqueue(job, when = 0) {
    if (closed) return false;
    if (!isLocalAuthorized(job)) return false;
    if (job.id == null || job.id === '') return false;
    if (!isValidWhen(when)) return false;

    const projectId = job.projectId ?? currentId();
    if (projectId == null || projectId === '') return false;

    let queuedCount = 0;
    for (let i = 0; i < jobs.length; i++) {
      const existing = jobs[i];
      if (!existing || existing.status !== STATUS.QUEUED) continue;
      if (existing.id === job.id) return false;
      queuedCount++;
    }
    if (queuedCount >= MAX_QUEUE_SIZE) return false;

    job.status = STATUS.QUEUED;
    job.when = when;
    if (job.projectId == null) {
      job.projectId = projectId;
    }

    jobs.unshift(job);
    save();
    armTimer(true);
    return true;
  }

  function cancel(id) {
    if (closed) return false;
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      if (job && job.id === id && job.status === STATUS.QUEUED) {
        job.status = STATUS.CANCELLED;
        save();
        armTimer(false);
        return true;
      }
    }
    return false;
  }

  function pump() {
    clearTimer();
    if (closed) return false;

    if (active()) {
      armTimer(false);
      return false;
    }

    const projectId = currentId();
    if (projectId == null || projectId === '') {
      armTimer(false);
      return false;
    }

    const now = Date.now();
    for (let i = jobs.length - 1; i >= 0; i--) {
      const job = jobs[i];
      if (!job || job.status !== STATUS.QUEUED) continue;
      if (!isLocalAuthorized(job)) continue;
      if (job.projectId !== projectId) continue;

      const dueAt = isValidWhen(job.when) ? job.when : 0;
      if (dueAt > now) continue;
      if (!supports(job.mode,job)) continue;

      launch(job);
      save();
      armTimer(false);
      return true;
    }

    armTimer(false);
    return false;
  }

  function close() {
    closed = true;
    clearTimer();
  }

  armTimer(true);

  return { enqueue, cancel, pump, close };
}
