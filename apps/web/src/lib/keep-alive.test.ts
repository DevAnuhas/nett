import { describe, expect, it } from 'vitest';
import { keepAliveWith } from './keep-alive';
import { sleep } from './sleep';

type Task = () => Promise<void>;

/** A scheduler that records tasks instead of running them after a response. */
function recorder() {
  const tasks: Task[] = [];
  return {
    tasks,
    schedule: (task: Task) => {
      tasks.push(task);
    },
  };
}

describe('keepAliveWith', () => {
  it('hands back the same result and schedules one task', async () => {
    const { tasks, schedule } = recorder();
    const keepAlive = keepAliveWith(schedule);
    await expect(keepAlive(Promise.resolve(42))).resolves.toBe(42);
    expect(tasks).toHaveLength(1);
  });

  it('hands back the same rejection, while the scheduled task never rejects', async () => {
    const { tasks, schedule } = recorder();
    const failure = new Error('transaction failed');
    const kept = keepAliveWith(schedule)(Promise.reject(failure));
    await expect(kept).rejects.toBe(failure);
    const [task] = tasks;
    await expect(task?.()).resolves.toBeUndefined();
  });

  it('keeps the scheduled task pending until the work settles', async () => {
    const { tasks, schedule } = recorder();
    let committed = false;
    const work = (async () => {
      await sleep(30);
      committed = true;
      return 'committed';
    })();
    const kept = keepAliveWith(schedule)(work);
    let taskDone = false;
    const running = (async () => {
      await tasks[0]?.();
      taskDone = true;
    })();
    await Promise.resolve();
    expect([committed, taskDone]).toStrictEqual([false, false]);
    await running;
    expect([committed, taskDone]).toStrictEqual([true, true]);
    await expect(kept).resolves.toBe('committed');
  });

  it('schedules each piece of work separately', async () => {
    const { tasks, schedule } = recorder();
    const keepAlive = keepAliveWith(schedule);
    await Promise.all([keepAlive(Promise.resolve(1)), keepAlive(Promise.resolve(2))]);
    expect(tasks).toHaveLength(2);
  });
});
