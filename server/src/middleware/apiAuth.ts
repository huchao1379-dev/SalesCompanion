import type { NextFunction, Request, Response } from 'express'

/** Paths that stay public even when API_ACCESS_TOKEN is set (load balancers / probes). */
const PUBLIC_PATHS = new Set(['/health'])

function readProvidedToken(req: Request): string {
  const header = req.get('authorization') || ''
  const bearer = header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  if (bearer) return bearer
  const apiKey = (req.get('x-api-key') || '').trim()
  if (apiKey) return apiKey
  // EventSource cannot set headers — allow query for GET (e.g. speech SSE).
  if (req.method === 'GET') {
    const q = req.query?.access_token ?? req.query?.api_key
    if (typeof q === 'string') return q.trim()
  }
  return ''
}

export function createApiAuthMiddleware(accessToken: string) {
  const expected = accessToken.trim()
  if (!expected) {
    return (_req: Request, _res: Response, next: NextFunction) => next()
  }

  return (req: Request, res: Response, next: NextFunction) => {
    if (PUBLIC_PATHS.has(req.path)) {
      next()
      return
    }

    const provided = readProvidedToken(req)
    if (!provided || provided !== expected) {
      res.status(401).json({ error: 'Unauthorized', code: 'api_auth_required' })
      return
    }
    next()
  }
}
