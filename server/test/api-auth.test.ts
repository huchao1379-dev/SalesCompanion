import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { createApiAuthMiddleware } from '../src/middleware/apiAuth.js'

async function withServer(
  accessToken: string,
  run: (baseUrl: string) => Promise<void>,
) {
  const app = express()
  app.use('/api', createApiAuthMiddleware(accessToken))
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true })
  })
  app.get('/api/drafts', (_req, res) => {
    res.json({ drafts: [] })
  })
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    await run(`http://127.0.0.1:${port}/api`)
  } finally {
    server.close()
    await once(server, 'close')
  }
}

test('auth disabled when token empty', async () => {
  await withServer('', async (base) => {
    const res = await fetch(`${base}/drafts`)
    assert.equal(res.status, 200)
  })
})

test('health stays public when token set', async () => {
  await withServer('secret-token', async (base) => {
    const res = await fetch(`${base}/health`)
    assert.equal(res.status, 200)
  })
})

test('protected route rejects missing credentials', async () => {
  await withServer('secret-token', async (base) => {
    const res = await fetch(`${base}/drafts`)
    assert.equal(res.status, 401)
    const body = (await res.json()) as { code?: string }
    assert.equal(body.code, 'api_auth_required')
  })
})

test('protected route accepts Bearer or X-Api-Key', async () => {
  await withServer('secret-token', async (base) => {
    const bearer = await fetch(`${base}/drafts`, {
      headers: { Authorization: 'Bearer secret-token' },
    })
    assert.equal(bearer.status, 200)

    const apiKey = await fetch(`${base}/drafts`, {
      headers: { 'X-Api-Key': 'secret-token' },
    })
    assert.equal(apiKey.status, 200)
  })
})

test('GET accepts access_token query (EventSource)', async () => {
  await withServer('secret-token', async (base) => {
    const res = await fetch(`${base}/drafts?access_token=secret-token`)
    assert.equal(res.status, 200)
  })
})
