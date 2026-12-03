import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  detectDocumentKind,
  isLegacyOfficeAttachment,
  isTextLikeAttachment,
  mergeUtteranceWithAttachments,
  resolveAttachmentMime,
  understandAttachments,
} from '../src/agents/attachments.js'

describe('attachment mime / kind detection', () => {
  it('falls back to extension when browser MIME is empty or octet-stream', () => {
    assert.equal(resolveAttachmentMime('报价.pdf', ''), 'application/pdf')
    assert.equal(resolveAttachmentMime('纪要.DOCX', 'application/octet-stream'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    assert.equal(resolveAttachmentMime('shot.PNG', ''), 'image/png')
    assert.equal(resolveAttachmentMime('notes.txt', 'text/plain'), 'text/plain')
  })

  it('classifies text / document / legacy office correctly', () => {
    assert.equal(isTextLikeAttachment('text/plain', 'a.txt'), true)
    assert.equal(isTextLikeAttachment('application/octet-stream', 'a.csv'), true)
    assert.equal(detectDocumentKind('application/pdf', 'x.bin'), 'pdf')
    assert.equal(detectDocumentKind('application/octet-stream', 'deck.pptx'), 'pptx')
    assert.equal(detectDocumentKind('application/json', 'a.json'), null)
    assert.equal(isLegacyOfficeAttachment('application/msword', 'old.doc'), true)
    assert.equal(isLegacyOfficeAttachment('application/octet-stream', 'sheet.xls'), true)
    assert.equal(isLegacyOfficeAttachment('application/pdf', 'a.pdf'), false)
  })
})

describe('understandAttachments', () => {
  it('inlines text attachments and merges into utterance', async () => {
    const text = '客户：仁济医院\n产品：N17 x12'
    const understanding = await understandAttachments([
      {
        name: 'memo.txt',
        mimeType: 'application/octet-stream',
        dataBase64: Buffer.from(text, 'utf8').toString('base64'),
      },
    ])
    assert.match(understanding.contextBlock, /仁济医院/)
    assert.match(understanding.summaries[0] || '', /文本/)
    const merged = mergeUtteranceWithAttachments('帮我整理跟进要点', understanding)
    assert.match(merged, /【用户原话】/)
    assert.match(merged, /帮我整理跟进要点/)
  })

  it('extracts text from a minimal PDF', async () => {
    // Minimal PDF with a single text operator — enough for officeparser/pdf.js.
    const pdf = `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj
4 0 obj<< /Length 55 >>stream
BT /F1 18 Tf 40 100 Td (Renji Hospital Quote) Tj ET
endstream
endobj
5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000266 00000 n 
0000000371 00000 n 
trailer<< /Size 6 /Root 1 0 R >>
startxref
449
%%EOF`
    const understanding = await understandAttachments([
      {
        name: 'quote.pdf',
        mimeType: '',
        dataBase64: Buffer.from(pdf, 'utf8').toString('base64'),
      },
    ])
    assert.match(understanding.summaries[0] || '', /PDF/)
    assert.match(understanding.contextBlock, /Renji Hospital Quote|PDF/)
  })

  it('guides users to convert legacy .doc instead of silent ignore', async () => {
    const understanding = await understandAttachments([
      {
        name: 'old.doc',
        mimeType: 'application/msword',
        dataBase64: Buffer.from('not-a-real-doc').toString('base64'),
      },
    ])
    assert.match(understanding.summaries[0] || '', /旧版 Office/)
    assert.match(understanding.summaries[0] || '', /\.docx/)
  })
})
