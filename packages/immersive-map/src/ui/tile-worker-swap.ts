interface StartingPool {
  readonly ready: Promise<void>;
  destroy(): void;
}

/** Keep the installed workers serving the map until the latest replacement is ready. */
export class TileWorkerSwap<T extends StartingPool> {
  private flight: Promise<void> | undefined;
  private interrupt: (() => void) | undefined;
  private stopped = false;
  private failed = false;

  constructor(
    private readonly create: () => T,
    private readonly install: (pool: T) => void,
  ) {}

  get pending(): Promise<void> | undefined {
    return this.flight;
  }

  get needsRetry(): boolean {
    return this.failed;
  }

  request(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.failed = false;
    this.interrupt?.();
    // Same-turn edits share a single worker startup and read the latest settings.
    this.flight ??= Promise.resolve().then(() => this.run());
    return this.flight;
  }

  destroy(): void {
    this.stopped = true;
    this.interrupt?.();
  }

  private async run(): Promise<void> {
    try {
      while (!this.stopped) {
        const pool = this.create();
        try {
          await Promise.race([pool.ready, this.cancellation()]);
        } catch (error) {
          pool.destroy();
          if (this.interrupt) throw error;
          continue;
        }
        if (!this.interrupt) {
          pool.destroy();
          continue;
        }
        this.install(pool);
        return;
      }
    } catch (error) {
      this.failed = true;
      throw error;
    } finally {
      this.interrupt = undefined;
      this.flight = undefined;
    }
  }

  // Terminated workers may never dispatch a ready event. Wake the wait explicitly.
  private cancellation(): Promise<void> {
    return new Promise((resolve) => {
      this.interrupt = () => {
        this.interrupt = undefined;
        resolve();
      };
    });
  }
}
