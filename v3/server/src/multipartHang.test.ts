import { afterEach, describe, it, expect } from 'vitest';
import { getDefaultHighWaterMark } from 'node:stream';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';

// Regression test for CVE-2026-135275 / GHSA-5mv5-vr5f-hmvr: @fastify/busboy
// < 3.2.7 never finished a multipart request whose last part was skipped
// (missing Content-Disposition) while a stream buffer was held, so a handful of
// such requests tied up the server for good. The server itself takes photo
// uploads as JSON, but @fastify/multipart is a dependency of the package and
// ships in the image, so this pins the parser behaviour to a fixed version.

const BOUNDARY = '----nagellacke-busboy-regression';
const HANG_LIMIT_MS = 5000;

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function buildMultipartApp(): Promise<FastifyInstance> {
  const instance = Fastify();
  await instance.register(multipart);
  instance.post('/upload', async (req, reply) => {
    let parts = 0;
    for await (const part of req.parts()) {
      parts += 1;
      if (part.type === 'file') await part.toBuffer();
    }
    return reply.send({ parts });
  });
  await instance.ready();
  return instance;
}

/** Fails instead of hanging: resolves with the response status or rejects after the limit. */
async function postMultipart(instance: FastifyInstance, body: string): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  const hang = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`multipart request still pending after ${HANG_LIMIT_MS} ms`)), HANG_LIMIT_MS);
  });
  try {
    const res = await Promise.race([
      instance.inject({
        method: 'POST',
        url: '/upload',
        headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
        payload: body,
      }),
      hang,
    ]);
    return res.statusCode;
  } finally {
    clearTimeout(timer);
  }
}

// A skipped part holding about one stream buffer is what left the parser waiting
// for a drain that never came, so probe just below, at and just above the limit.
const HWM = getDefaultHighWaterMark(false);

function bodyWithSkippedLastPart(partHeader: string, size: number): string {
  return [
    `--${BOUNDARY}`,
    'Content-Disposition: form-data; name="note"',
    '',
    'ok',
    `--${BOUNDARY}`,
    partHeader,
    '',
    'a'.repeat(size),
    `--${BOUNDARY}--`,
    '',
  ].join('\r\n');
}

describe('multipart parsing does not hang on a skipped last part', () => {
  const headers: Array<[string, string]> = [
    ['missing Content-Disposition', 'Content-Type: text/plain'],
    ['invalid Content-Disposition', 'Content-Disposition: attachment'],
  ];

  for (const [label, header] of headers) {
    for (const size of [HWM - 1, HWM, HWM + 1]) {
      it(`ends with a response: ${label}, ${size} byte part`, async () => {
        app = await buildMultipartApp();
        const status = await postMultipart(app, bodyWithSkippedLastPart(header, size));
        expect(status).toBeGreaterThanOrEqual(200);
        expect(status).toBeLessThan(600);
      }, HANG_LIMIT_MS + 2000);
    }
  }
});
