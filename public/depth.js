import {efforts} from './planner.js'

export const DEPTHS = Object.freeze(['lean', 'standard', 'thorough'])
export const PRESERVED_STRATEGIES = Object.freeze(['quota', 'custom'])

export const DEPTH_PRESETS = Object.freeze({
  lean: Object.freeze({
    crossReview: false,
    effort: 'low',
    strategy: 'economy',
    fixPasses: 'risky',
    discussMax: 2
  }),
  standard: Object.freeze({
    crossReview: false,
    effort: 'auto',
    strategy: 'balanced',
    fixPasses: 1,
    discussMax: 3
  }),
  thorough: Object.freeze({
    crossReview: true,
    effort: 'high',
    strategy: 'quality',
    fixPasses: 2,
    discussMax: 3
  })
})

export const DEPTH_LABELS = Object.freeze({
  lean: Object.freeze({
    ko: '절약',
    en: 'Lean',
    descKo: '단가가 낮은 AI를 먼저 고르고, 위험한 작업만 다른 AI가 검토합니다',
    descEn: 'Picks lower-cost AIs first; only risky tasks get a second AI review'
  }),
  standard: Object.freeze({
    ko: '표준',
    en: 'Standard',
    descKo: '지금 기본값',
    descEn: 'Current default'
  }),
  thorough: Object.freeze({
    ko: '꼼꼼',
    en: 'Thorough',
    descKo: '모든 개발 작업을 다른 AI가 검토하고 두 번까지 고칩니다',
    descEn: 'Another AI reviews every dev task and fixes up to twice'
  }),
  custom: Object.freeze({
    ko: '사용자 정의',
    en: 'Custom'
  })
})

export function depthLabel(depth, en = false) {
  const entry = DEPTH_LABELS[depth]
  return entry ? (en ? entry.en : entry.ko) : ''
}

export function normalizeEffort(value) {
  return efforts.includes(value) ? value : 'auto'
}

export function matchesPreset(preset, {crossReview = false, strategy = 'balanced', effort = 'auto'} = {}, {allowPreservedStrategy = true} = {}) {
  const spec = DEPTH_PRESETS[preset]
  if (!spec) return false
  if (Boolean(crossReview) !== spec.crossReview) return false
  if (normalizeEffort(effort) !== spec.effort) return false
  if (strategy === spec.strategy) return true
  return allowPreservedStrategy && PRESERVED_STRATEGIES.includes(strategy)
}

export function resolveDepth(settings = {}) {
  const crossReview = Boolean(settings?.routing?.crossReview)
  const strategy = settings?.routing?.strategy || 'balanced'
  const effort = normalizeEffort(settings?.effort)
  const stored = settings?.depth
  const values = {crossReview, strategy, effort}
  if (DEPTHS.includes(stored)) {
    return matchesPreset(stored, values, {allowPreservedStrategy: true}) ? stored : 'custom'
  }
  if (stored === 'custom') {
    return matchesPreset('standard', values, {allowPreservedStrategy: false}) ? 'standard' : 'custom'
  }
  // Existing preferences.json files without depth migrate to Standard if default, else Custom.
  return matchesPreset('standard', values, {allowPreservedStrategy: false}) ? 'standard' : 'custom'
}

export function applyDepthPreset(settings, preset) {
  if (!DEPTHS.includes(preset)) throw Error('작업 강도 설정 오류')
  const spec = DEPTH_PRESETS[preset]
  const currentStrategy = settings?.routing?.strategy || 'balanced'
  const strategy = PRESERVED_STRATEGIES.includes(currentStrategy) ? currentStrategy : spec.strategy
  return {
    depth: preset,
    effort: spec.effort,
    routing: {
      ...(settings?.routing || {}),
      crossReview: spec.crossReview,
      strategy
    }
  }
}

export function depthAfterAdvanced(prevSettings, nextRouting, nextEffort) {
  const prevDepth = resolveDepth(prevSettings)
  const prevStrategy = prevSettings?.routing?.strategy || 'balanced'
  const values = {
    crossReview: Boolean(nextRouting?.crossReview),
    strategy: nextRouting?.strategy || 'balanced',
    effort: normalizeEffort(nextEffort ?? prevSettings?.effort)
  }
  if (DEPTHS.includes(prevDepth)) {
    const strategyKept = PRESERVED_STRATEGIES.includes(prevStrategy) && values.strategy === prevStrategy
    if (matchesPreset(prevDepth, values, {allowPreservedStrategy: strategyKept})) return prevDepth
  }
  if (matchesPreset('standard', values, {allowPreservedStrategy: false})) return 'standard'
  return 'custom'
}

export function depthBehavior(depth) {
  const spec = DEPTH_PRESETS[depth] || DEPTH_PRESETS.standard
  return {
    depth: DEPTHS.includes(depth) ? depth : 'custom',
    crossReview: spec.crossReview,
    effort: spec.effort,
    strategy: spec.strategy,
    fixPasses: spec.fixPasses,
    discussMax: spec.discussMax
  }
}

export function maxFixPasses(depth, risky = false) {
  const spec = DEPTH_PRESETS[depth]
  if (!spec) return 1
  if (spec.fixPasses === 'risky') return risky ? 1 : 0
  return spec.fixPasses
}

export function resolveJobEffort(job, settings = {}) {
  const requested = normalizeEffort(job?.effort)
  if (requested !== 'auto') return requested
  const configured = normalizeEffort(settings?.effort)
  if (configured !== 'auto') return configured
  const manual = Boolean(job?.manual)
  if (!manual && job?.strategy === 'quality') return 'high'
  if (!manual && job?.strategy === 'economy') return 'low'
  return 'auto'
}
