import cors from 'cors'
import express from 'express'
import http from 'node:http'
import {
  activeChatProvider,
  activeLlmModelName,
  config,
  hasDeepSeekKey,
  hasIFlytek,
  hasOpenAIKey,
  hasVisionModel,
  hasZhipu,
  hasZhipuKey,
  resolveSpeechProvider,
  resolveVisionConfig,
} from './config.js'
import { apiRouter } from './routes/api.js'
import { attachIFlytekIatProxy } from './speech/iflytekProxy.js'
import { repository } from './store/dataverseStore.js'

const app = express()
app.use(cors())
// Base64 image attachments need headroom beyond the default 1mb.
app.use(express.json({ limit: '16mb' }))
app.use('/api', apiRouter)
app.use('/api', (req, res) => {
  res.status(404).json({
    error: 'API route not found',
    method: req.method,
    path: req.path,
  })
})

const server = http.createServer(app)
attachIFlytekIatProxy(server)

server.listen(config.port, config.host, () => {
  console.log(`[SalesCompanion API] http://${config.host}:${config.port}`)
  console.log(`  AI provider (env): ${config.aiProvider}`)
  const active = activeChatProvider()
  console.log(
    `  Active chat: ${active ? `${active} (${activeLlmModelName()})` : 'OFF → heuristic fallback'}`,
  )
  console.log(
    `  Keys: DeepSeek=${hasDeepSeekKey() ? 'yes' : 'no'} OpenAI=${hasOpenAIKey() ? 'yes' : 'no'} Zhipu=${hasZhipuKey() ? 'yes' : 'no'}`,
  )
  if (hasZhipu()) {
    console.log(`  Zhipu endpoint: ${config.zhipuBaseUrl}/chat/completions`)
  }
  const vision = resolveVisionConfig()
  console.log(
    `  Vision: ${hasVisionModel() && vision ? `ON (${vision.model} @ ${vision.baseUrl})` : 'OFF → image attachments text-only notice'}`,
  )
  console.log(
    `  Speech: ${resolveSpeechProvider()}${hasIFlytek() ? ' (讯飞已配置 + WSS 代理)' : ' (未配置讯飞 → Web Speech / 启发式)'}`,
  )
  console.log(`  Data repository: dataverse-webapi (${config.dataverseUrl})`)
})
