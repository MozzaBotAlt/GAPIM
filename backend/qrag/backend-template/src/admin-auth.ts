import { timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { config } from './config.js'

export function requireAdmin(request: Request, response: Response, next: NextFunction) {
  const provided = request.get('x-admin-token')
  if (!provided) {
    response.status(401).json({ error: 'Admin authorization is required.' })
    return
  }

  const providedBuffer = Buffer.from(provided)
  const expectedBuffer = Buffer.from(config.adminApiToken)
  if (providedBuffer.length !== expectedBuffer.length || !timingSafeEqual(providedBuffer, expectedBuffer)) {
    response.status(401).json({ error: 'Admin authorization is required.' })
    return
  }

  next()
}
