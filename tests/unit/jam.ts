import { beforeEach, vi } from "vitest";

// The catalogue holds real posters with fixed deadlines, so results depend on the day the tests run.
// Every test starts on one frozen day (only Date is faked; timers stay real). A test that needs another
// moment sets it itself; the demo seed is checked on other days in tests/unit/prototype/contoh-hari.test.mjs.
const beku = () => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 20, 10) });

beku();
beforeEach(beku);
