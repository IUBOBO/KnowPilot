import { runTwoMeetingCycles } from './two-meeting-cycles.mjs';
import { submitCycleProgress } from './submit-cycle-progress.mjs';
await runTwoMeetingCycles(submitCycleProgress);
console.log('PASS two consecutive cycles, text-only and parsed file submission, draft privacy, authorized mentor reads, unrelated viewers denied and public index empty');
