import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  clipDvText,
  compactHintsJson,
  compactSourcesJson,
  DV_SHORT_TEXT,
} from '../src/store/dataverseTextLimits.js'

describe('dataverse text limits', () => {
  it('clips plain text to MaxLength', () => {
    const long = `${'拜访摘要'.repeat(40)}补充说明`
    assert.ok(long.length > DV_SHORT_TEXT)
    const clipped = clipDvText(long, DV_SHORT_TEXT)
    assert.ok(clipped)
    assert.equal(clipped!.length, DV_SHORT_TEXT)
    assert.ok(clipped!.endsWith('…'))
  })

  it('compacts sourcesjson under 100 chars', () => {
    const sources = [
      {
        kind: 'dataverse',
        label: '上海仁济医院 · Account',
        ref: 'ACC-RENJI',
        entity: 'crmai_account',
        id: '11111111-2222-3333-4444-555555555555',
      },
      {
        kind: 'dataverse',
        label: '近 30 天拜访 ×3',
        entity: 'crmai_account',
        id: '11111111-2222-3333-4444-555555555555',
      },
    ]
    const raw = JSON.stringify(sources)
    assert.ok(raw.length > DV_SHORT_TEXT)
    const compact = compactSourcesJson(sources)
    assert.ok(compact.length <= DV_SHORT_TEXT)
    assert.ok(JSON.parse(compact))
  })

  it('compacts supervisor hints under 100 chars', () => {
    const hints = [
      '发现疑似重复商机，建议关联既有记录而不是新建，并核对客户预算与信用。',
      '数量从 8 台调整到 12 台，请与客户确认预算与交付窗口。',
      '信用等级 A，可推进到资格确认阶段，并安排下周三方案沟通。',
    ]
    assert.ok(JSON.stringify(hints).length > DV_SHORT_TEXT)
    const compact = compactHintsJson(hints)
    assert.ok(compact.length <= DV_SHORT_TEXT)
  })
})
