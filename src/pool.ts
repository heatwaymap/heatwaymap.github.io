import HeatWorker from './worker?worker&inline';
import type { Request } from './worker';

type Body = Request extends infer R ? R extends Request ? Omit<R, 'id'> : never : never;
interface Job { body: Body; resolve: (v: any) => void; reject: (e: Error) => void; signal?: AbortSignal }
/** Every worker holds all trips, so any of them can draw any tile. */
export class Pool {
  private idle: Worker[] = [];
  private queue: Job[] = [];
  private pending = new Map<number, Job>();
  private nextId = 1;
  readonly workers: Worker[];
  constructor(size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1))) {
    this.workers = Array.from({ length: size }, () => new HeatWorker());
    for (const w of this.workers) {
      this.idle.push(w);
      w.onerror = () => { for (const j of this.pending.values()) j.reject(new Error('the background worker stopped')); this.pending.clear(); };
      w.onmessage = e => {
        const job = this.pending.get(e.data.id);
        if (!job) return;
        this.pending.delete(e.data.id);
        if (e.data.error !== undefined) job.reject(new Error(e.data.error)); else job.resolve(e.data.result);
        if (!(job as any).broadcast) { this.idle.push(w); this.pump(); }
      };
    }
  }
  run<T>(body: Body, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => { this.queue.push({ body, resolve, reject, signal }); this.pump(); });
  }
  /** Sends to every worker. Messages are handled in order, so later tiles see the change. */
  all(body: Body): Promise<unknown> {
    return Promise.all(this.workers.map(w => new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { body, resolve, reject, broadcast: true } as Job);
      w.postMessage({ ...body, id });
    })));
  }
  private pump() {
    while (this.idle.length && this.queue.length) {
      const job = this.queue.shift()!;
      if (job.signal?.aborted) { job.reject(new DOMException('Aborted', 'AbortError')); continue; }
      const w = this.idle.pop()!, id = this.nextId++;
      this.pending.set(id, job);
      w.postMessage({ ...job.body, id });
    }
  }
}
