import {efforts,workLevel} from './planner.js'

export const DEPTHS = Object.freeze(['lean', 'standard', 'thorough'])
export const PRESERVED_STRATEGIES = Object.freeze(['quota', 'custom'])

export const DEPTH_PRESETS = Object.freeze({
  lean: Object.freeze({
    crossReview: false,
    effort: 'low',
    strategy: 'economy',
    fixPasses: 'risky',
    discussMax: 2,
    talkRounds: 3
  }),
  standard: Object.freeze({
    crossReview: false,
    effort: 'auto',
    strategy: 'balanced',
    fixPasses: 1,
    discussMax: 4,
    talkRounds: 5
  }),
  thorough: Object.freeze({
    crossReview: true,
    effort: 'high',
    strategy: 'quality',
    fixPasses: 2,
    discussMax: 4,
    talkRounds: 5
  })
})

// The same words as the buttons under Settings → How AI works.
export const DEPTH_LABELS = Object.freeze({
  lean: Object.freeze({
    ko: '빠르게',
    en: 'Fast',
    descKo: '모델과 추론 강도를 한 단계 낮추고 위험한 작업만 검토합니다. 토의는 최대 3라운드입니다.',
    descEn: 'Lowers the model tier and effort by one step and reviews only risky tasks. Talk runs for up to 3 rounds.'
  }),
  standard: Object.freeze({
    ko: '보통',
    en: 'Medium',
    descKo: '난이도에 맞춰 배정하고 위험한 작업과 여러 파일에 걸친 어려운 작업을 검토합니다. 토의는 최대 5라운드입니다.',
    descEn: 'Matches the model and effort to difficulty and reviews risky tasks and hard tasks spanning multiple files. Talk runs for up to 5 rounds.'
  }),
  thorough: Object.freeze({
    ko: '꼼꼼하게',
    en: 'Careful',
    descKo: '최상위 모델에 맡기고 쉬운 작업 외에는 모두 검토합니다. 토의는 최대 5라운드입니다.',
    descEn: 'Uses the top model tier and reviews everything except easy work. Talk runs for up to 5 rounds.'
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

export function difficultyLabel(job, en = false) {
  const level = job.routing?.level || workLevel(job)
  return en ? 'Difficulty · ' + (level === 'simple' ? 'easy' : level)
    : '난이도 · ' + ({simple:'쉬움',normal:'보통',hard:'어려움'})[level]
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
    discussMax: spec.discussMax,
    talkRounds: spec.talkRounds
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
  // Presets store their old defaults for settings compatibility. Leave auto
  // intact so plan() can account for difficulty and later failures on each call.
  if (DEPTHS.includes(job?.depth ?? settings?.depth)) return 'auto'
  const configured = normalizeEffort(settings?.effort)
  if (configured !== 'auto') return configured
  const manual = Boolean(job?.manual)
  if (!manual && job?.strategy === 'quality') return 'high'
  if (!manual && job?.strategy === 'economy') return 'low'
  return 'auto'
}
