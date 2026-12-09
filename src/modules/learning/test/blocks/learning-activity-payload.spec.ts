import { describe, expect, it } from 'vitest';
import { activityPayloadSchema } from '../../blocks/learning-activity-payload.js';

describe('activityPayloadSchema', () => {
  it('preserves instructions, outcome and time in a bounded payload', () => {
    const payload = { title: 'Build a driver', instructions: '1. Read a register.\n2. Check the value.', expectedOutcome: 'A passing readback.', estimatedMinutes: 35 };
    expect(activityPayloadSchema.parse(payload)).toEqual(payload);
  });
  it('rejects blank titles and instructions, excessive time and arbitrary markup fields', () => {
    const valid = { title: 'Practice', instructions: 'Complete a safe task' };
    for (const invalid of [
      { ...valid, title: '   ' },
      { ...valid, instructions: '  ' },
      { ...valid, estimatedMinutes: 0 },
      { ...valid, estimatedMinutes: 481 },
      { ...valid, estimatedMinutes: 1.2 },
      { ...valid, html: '<iframe src="evil"></iframe>' },
      { ...valid, instructions: 'x'.repeat(16001) },
    ]) expect(activityPayloadSchema.safeParse(invalid).success).toBe(false);
  });
});
