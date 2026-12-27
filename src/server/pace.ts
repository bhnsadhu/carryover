import { pause } from "./http.ts";

/** More than most calendars need for their first copy, so those go through at full speed. */
const AT_ONCE = 300;
const PER_SECOND = 4;

/**
 * Google allows one person 600 requests in any 60 seconds. A sync stays under that with room to
 * spare for repeats: 300 at once and 4 a second make 540.
 */
export class Pace {
  #left = AT_ONCE;
  #since = Date.now();

  async wait(): Promise<void> {
    const now = Date.now();
    this.#left = Math.min(AT_ONCE, this.#left + ((now - this.#since) / 1000) * PER_SECOND) - 1;
    this.#since = now;
    if (this.#left < 0) await pause((-this.#left / PER_SECOND) * 1000);
  }

  /** Google can want less than that, when one calendar gets many events in a row. */
  slowDown(): void {
    this.#left = Math.min(this.#left, 0);
  }
}
