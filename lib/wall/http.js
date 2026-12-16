export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function expect(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {status, headers: {
    'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', ...extraHeaders,
  }});
}

export async function readBytes(request, limit, tooLarge = 'This file or mark is too large.') {
  const lengthHeader=request.headers.get('content-length');
  const declared=lengthHeader===null ? null : Number(lengthHeader);
  expect(declared===null || (Number.isSafeInteger(declared) && declared>=0),400,'Invalid content length.');
  expect(declared===null || declared <= limit,413,tooLarge);
  const reader = request.body?.getReader();
  expect(reader, 400, 'A request body is required.');
  let length = 0;
  const buffer=declared===null ? null : new Uint8Array(declared);
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      throw new HttpError(413, tooLarge);
    }
    if (buffer) {
      if (length > buffer.length) {
        await reader.cancel();
        throw new HttpError(400,'The uploaded length changed. Try again.');
      }
      buffer.set(value,length-value.length);
    } else chunks.push(value);
  }
  if (buffer) {
    expect(length===buffer.length,400,'The transfer was incomplete. Try again.');
    return buffer;
  }
  if (chunks.length===1) return chunks[0];
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

export async function readJson(request, limit, tooLarge) {
  expect(request.headers.get('content-type')?.split(';')[0].trim() === 'application/json', 415, 'Send a JSON request.');
  const bytes = await readBytes(request, limit, tooLarge);
  try {
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch {}
  throw new HttpError(400, 'This request could not be read.');
}

export function string(value, max, label) {
  expect(typeof value === 'string' && value.length > 0 && value.length <= max, 400, label);
  return value;
}
