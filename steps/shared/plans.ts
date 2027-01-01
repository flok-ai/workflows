import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

const maxPlanBytes = 1_000_000;
const contentType = 'text/markdown';
const requestTimeout = 60_000;

type PlanService = {
  baseUrl: string;
  readToken: () => Promise<string>;
  fetch?: typeof fetch;
};

type Artifact = {
  name?: unknown;
  state?: unknown;
  id?: unknown;
  sizeBytes?: unknown;
  sha256?: unknown;
};

export class PlanError extends Error {}

async function request(
  service: PlanService,
  url: string,
  init: RequestInit,
  operation: string,
) {
  let response: Response;
  try {
    response = await (service.fetch ?? fetch)(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeout),
    });
  } catch {
    throw new PlanError(operation + ' failed');
  }
  if (!response.ok) {
    throw new PlanError(operation + ' returned HTTP ' + response.status);
  }
  return response;
}

async function artifactRequest(
  service: PlanService,
  path: string,
  operation: string,
  method = 'GET',
  body?: object,
) {
  let token: string;
  try {
    token = (await service.readToken()).trim();
  } catch {
    throw new PlanError('Platform-services token unavailable');
  }
  if (!token) {
    throw new PlanError('Platform-services token is empty');
  }
  const response = await request(
    service, new URL('/api/artifacts' + path, service.baseUrl).href, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, operation,
  );
  try {
    return await response.json();
  } catch {
    throw new PlanError(operation + ' returned invalid JSON');
  }
}

function signedUrl(value: unknown) {
  // The URL contains the credential for the blob request. Keep it out of errors.
  if (typeof value !== 'string' || !URL.canParse(value) || new URL(value).protocol !== 'https:') {
    throw new PlanError('Invalid plan transfer URL');
  }
  return value;
}

function sha256(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function uploadPlan(service: PlanService, path: string) {
  // Read at most one extra byte to detect oversized files. Hash the bytes sent.
  const chunks: Buffer[] = [];
  for await (const chunk of createReadStream(path, { end: maxPlanBytes })) {
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length === 0 || bytes.length > maxPlanBytes) {
    throw new PlanError('Plan size must be between 1 and 1000000 bytes');
  }
  const registered = await artifactRequest(
    service, '', 'Plan registration', 'POST', {
      name: 'plan',
      contentType,
    },
  );
  if (typeof registered?.id !== 'string' || !registered.id) {
    throw new PlanError('Plan registration returned no artifact ID');
  }

  await request(
    service, signedUrl(registered.upload?.url), {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'x-ms-blob-type': 'BlockBlob',
      },
      body: bytes,
    }, 'Plan upload',
  );

  const completed = await artifactRequest(
    service, '/' + encodeURIComponent(registered.id), 'Plan confirmation', 'PUT', {
      state: 'uploaded',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
    },
  );
  if (completed?.state !== 'uploaded') {
    throw new PlanError('Plan confirmation did not mark the artifact uploaded');
  }
}

export async function downloadPlan(service: PlanService, path: string) {
  const listed = await artifactRequest(
    service, '', 'Plan lookup',
  );
  if (!Array.isArray(listed?.artifacts)) {
    throw new PlanError('Plan lookup returned no artifacts');
  }
  const artifacts: (Artifact | null)[] = listed.artifacts;
  const plans = artifacts.filter((artifact): artifact is Artifact =>
    artifact?.name === 'plan' && artifact.state === 'uploaded');
  if (plans.length !== 1) {
    throw new PlanError('Expected one uploaded plan');
  }
  const {
    id, sizeBytes, sha256: expectedHash,
  } = plans[0];
  if (typeof id !== 'string' || !id || typeof expectedHash !== 'string' || !SHA256_HEX_REGEX.test(expectedHash)) {
    throw new PlanError('Invalid plan artifact metadata');
  }
  if (typeof sizeBytes !== 'number' || !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxPlanBytes) {
    throw new PlanError('Invalid plan artifact metadata');
  }

  const sas = await artifactRequest(
    service, '/' + encodeURIComponent(id) + '/sas', 'Plan download authorization',
  );
  const response = await request(
    service, signedUrl(sas?.url), { method: 'GET' }, 'Plan download',
  );
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (response.body) {
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > sizeBytes) {
          throw new PlanError('Plan integrity check failed');
        }
        chunks.push(chunk);
      }
    }
  } catch (error) {
    if (error instanceof PlanError) {
      throw error;
    }
    throw new PlanError('Plan download failed');
  }
  const bytes = Buffer.concat(chunks, size);
  if (size !== sizeBytes || sha256(bytes) !== expectedHash) {
    throw new PlanError('Plan integrity check failed');
  }
  await writeFile(path, bytes);
}
