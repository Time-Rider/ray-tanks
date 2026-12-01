export class MatchClock {
  elapsed = 0;
  readonly duration: number;

  constructor(duration: number) {
    if (!Number.isFinite(duration) || duration < 0) {
      throw new RangeError("Match duration must be a finite nonnegative number.");
    }

    this.duration = duration;
  }

  get remaining(): number | null {
    if (this.duration === 0) {
      return null;
    }

    return Math.max(0, this.duration - this.elapsed);
  }

  get finished(): boolean {
    return this.remaining === 0;
  }

  advance(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new RangeError("Clock increment must be a finite nonnegative number.");
    }

    if (seconds === 0 || this.finished) {
      return;
    }

    this.elapsed = this.duration === 0
      ? this.elapsed + seconds
      : Math.min(this.duration, this.elapsed + seconds);
  }
}

export function formatRemainingTime(remaining: number | null): string {
  if (remaining === null) {
    return "UNLIMITED";
  }

  const seconds = Math.ceil(Math.max(0, remaining));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
