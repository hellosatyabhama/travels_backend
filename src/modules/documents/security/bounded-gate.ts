import { ServiceUnavailableException } from '@nestjs/common';

/** Bounded concurrency with a bounded wait queue; excess load is refused (503) instead of exhausting memory. */
export class BoundedGate {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  constructor(private readonly code: string) {}

  async acquire(maxConcurrent: number, maxQueued: number): Promise<() => void> {
    if (this.active >= maxConcurrent) {
      if (this.waiting.length >= maxQueued) throw new ServiceUnavailableException({ message: 'The server is busy processing files. Try again shortly.', code: this.code });
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active++;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) next(); else this.active--;
    };
  }

  stats(): { active: number; queued: number } { return { active: this.active, queued: this.waiting.length }; }
}
