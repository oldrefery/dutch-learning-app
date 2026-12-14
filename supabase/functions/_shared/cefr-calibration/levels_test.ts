import { assertEquals, assertRejects } from '@std/assert'
import { buildCalibrationReport } from './report.ts'
import { qualificationBlockers } from './policy.ts'
import { rebindSyntheticInputs, syntheticInputs } from './synthetic-fixtures.ts'

Deno.test(
  'a hidden B2 to B1 error fails each affected level separately',
  async () => {
    const input = await syntheticInputs(true)
    // Two held-out B2 references. One is confidently mislabeled B1.
    const second = input.fixture.items[11]
    second.expectation.levels = ['B2']
    input.fixture.items[12].slices.push('sense-pairs')
    input.responses.responses[11].candidate = { level: 'B1', confidence: 1 }
    await rebindSyntheticInputs(input)
    const policy = {
      ...input.policy,
      minimum_exact: 0.5,
      minimum_accepted_accuracy: 0.5,
    }
    const report = await buildCalibrationReport({ ...input, policy })
    const { B1, B2 } = report.splits.held_out.levels
    assertEquals(B2.underestimated.value, 0.5)
    assertEquals(B2.prediction_precision.value, 1)
    assertEquals(B1.prediction_precision.value, 0.5)
    assertEquals(B1.accepted_accuracy.value, 1)
    assertEquals(report.splits.held_out.accepted_accuracy.value, 8 / 9)
    assertEquals(qualificationBlockers(report), [
      'held_out_B1_acceptance_failed',
      'held_out_B2_acceptance_failed',
    ])
    const relaxed = await buildCalibrationReport({
      ...input,
      policy: {
        ...policy,
        minimum_precision_per_level: 0.5,
        maximum_underestimate_rate_per_level: 0.5,
      },
    })
    assertEquals(qualificationBlockers(relaxed), [])
  }
)

Deno.test(
  'no singleton reference or no accepted prediction cannot pass on overall accuracy',
  async () => {
    const input = await syntheticInputs(true)
    const c2 = input.fixture.items.findIndex(
      x => x.split === 'held_out' && x.expectation.levels[0] === 'C2'
    )
    input.responses.responses[c2].candidate.confidence = 0.79
    const report = await buildCalibrationReport(input)
    const m = report.splits.held_out.levels.C2
    assertEquals(m.accepted_coverage.value, 0)
    assertEquals(m.prediction_precision.value, null)
    assertEquals(m.accepted_accuracy.value, null)
    assertEquals(
      qualificationBlockers(report).includes('held_out_C2_acceptance_failed'),
      true
    )
    input.responses.responses[c2].candidate.confidence = 0.99
    input.fixture.items[c2].expectation.levels = ['C1', 'C2']
    await rebindSyntheticInputs(input)
    const sets = await buildCalibrationReport(input)
    assertEquals(sets.splits.held_out.levels.C2.accepted_coverage.value, null)
    assertEquals(sets.splits.held_out.levels.C2.prediction_precision.value, 1)
    assertEquals(qualificationBlockers(sets), ['held_out_C2_acceptance_failed'])
  }
)

Deno.test(
  'repeated meanings in one family cannot pad level evidence',
  async () => {
    const input = await syntheticInputs(true)
    input.fixture.items[0].family = input.fixture.items[1].family
    await rebindSyntheticInputs(input)
    input.policy.minimum_accepted_families_per_level = 4
    const report = await buildCalibrationReport(input)
    assertEquals(report.splits.calibration.levels.A2.accepted_families, 3)
    assertEquals(report.splits.held_out.levels.A2.accepted_families, 4)
    assertEquals(
      qualificationBlockers(report).includes(
        'calibration_A2_acceptance_failed'
      ),
      true
    )
    assertEquals(
      qualificationBlockers(report).includes('held_out_A2_acceptance_failed'),
      false
    )
  }
)

Deno.test(
  'accepting only easy examples cannot hide low coverage for a level',
  async () => {
    const input = await syntheticInputs(true)
    input.responses.responses[0].candidate.confidence = 0.7
    input.fixture.items[1].slices.push('sense-pairs')
    await rebindSyntheticInputs(input)
    const report = await buildCalibrationReport(input)
    assertEquals(
      report.splits.calibration.levels.A2.accepted_coverage.value,
      0.75
    )
    assertEquals(report.splits.calibration.levels.A2.accepted_accuracy.value, 1)
    assertEquals(qualificationBlockers(report), [
      'calibration_A2_acceptance_failed',
    ])
  }
)

Deno.test(
  'no implicit thresholds or zero family minimum for legacy policies',
  async () => {
    const input = await syntheticInputs(true)
    for (const field of [
      'minimum_accepted_families_per_level',
      'minimum_accepted_coverage_per_level',
      'maximum_underestimate_rate_per_level',
      'minimum_precision_per_level',
    ]) {
      const policy = { ...input.policy }
      Reflect.deleteProperty(policy, field)
      await assertRejects(() => buildCalibrationReport({ ...input, policy }))
    }
    input.policy.minimum_accepted_families_per_level = 0
    await assertRejects(() => buildCalibrationReport(input))
  }
)

Deno.test(
  'a forced level on an expected refusal hurts precision, including a severe overestimate in its own reference group',
  async () => {
    const input = await syntheticInputs(true)
    input.fixture.items[9].ambiguous = false
    input.responses.responses[9].candidate = { level: 'C2', confidence: 0.99 }
    input.responses.responses[4].candidate.level = 'C2'
    await rebindSyntheticInputs(input)
    const report = await buildCalibrationReport(input)
    const { C2, A1 } = report.splits.calibration.levels
    assertEquals(C2.prediction_precision.value, 1 / 3)
    assertEquals(A1.overestimated.value, 1)
    assertEquals(A1.severe_errors.value, 1)
    assertEquals(A1.underestimated.value, 0)
  }
)
