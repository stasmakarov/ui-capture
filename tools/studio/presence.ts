import type http from 'node:http'
import { STUDIO_API_VERSION } from './apiVersion.ts'

export function studioVersionOf(options: { studioVersion?: string }): string {
  return options.studioVersion ?? process.env.UITRAINER_STUDIO_VERSION ?? '0.7.0'
}

export function sendJson(response: http.ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  })
  response.end(payload)
}

export function localCorsHeaders(request: http.IncomingMessage): http.OutgoingHttpHeaders {
  const origin = request.headers.origin
  const headers: http.OutgoingHttpHeaders = {
    Vary: 'Origin',
    'Access-Control-Allow-Private-Network': 'true',
  }
  if (typeof origin === 'string' && origin.length > 0) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

function handleLocalPreflight(request: http.IncomingMessage, response: http.ServerResponse): boolean {
  if (request.method !== 'OPTIONS') return false
  response.writeHead(204, {
    ...localCorsHeaders(request),
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': request.headers['access-control-request-headers'] ?? 'Content-Type',
    'Access-Control-Max-Age': '600',
  })
  response.end()
  return true
}

function sendLocalJson(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  status: number,
  body: unknown,
) {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...localCorsHeaders(request),
  })
  response.end(payload)
}

/** CORS только здесь. Возвращает false, если метод не GET/OPTIONS. */
export function handlePresence(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  studioVersion: string,
): boolean {
  if (handleLocalPreflight(request, response)) return true
  if (request.method !== 'GET') return false
  sendLocalJson(request, response, 200, {
    app: 'uitrainer-studio',
    studioVersion,
    studioApiVersion: STUDIO_API_VERSION,
  })
  return true
}

/** Живость студии для платформы: CORS/PNA и версия, без внутренних путей. */
export function handleHealth(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  studioVersion: string,
): boolean {
  if (handleLocalPreflight(request, response)) return true
  if (request.method !== 'GET') return false
  sendLocalJson(request, response, 200, {
    ok: true,
    app: 'uitrainer-studio',
    studioVersion,
  })
  return true
}
