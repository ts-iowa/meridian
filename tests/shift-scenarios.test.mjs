// Run with: node tests/shift-scenarios.test.mjs
// 50 rosters through the shift engine and calendar export, each checked against the invariants in
// tests/shift-scenarios.mjs, plus bad input that must be refused with a clear message.
import { SCENARIOS, BAD_INPUTS, runScenario, inputFor } from './shift-scenarios.mjs';
import { buildShiftPlan } from '../js/shift-engine.js';

let passed = 0;
let total = 0;
for (const [name, over] of SCENARIOS) {
  total++;
  try {
    const { problems } = runScenario(over);
    if (problems.length) throw new Error(problems.join('\n    '));
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.log(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}
for (const [name, over, re] of BAD_INPUTS) {
  total++;
  try {
    let msg = null;
    try { buildShiftPlan(inputFor(over)); } catch (e) { msg = e.message; }
    if (msg == null) throw new Error('was accepted');
    if (!re.test(msg)) throw new Error(`unexpected message: ${msg}`);
    passed++;
    console.log(`  ✓ refuses: ${name}`);
  } catch (e) {
    console.log(`  ✗ refuses: ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}
console.log(`\n${passed}/${total} passed (${SCENARIOS.length} scenarios, ${BAD_INPUTS.length} bad inputs)`);
