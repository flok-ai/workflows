// platform-services requests and artifact uploads, used by the reporter and the plan phases.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fetchOrFail, PhaseError } from './phase.ts';

const baseUrl = 'http://platform-services.platform.svc.cluster.local/api';
const tokenPath = '/var/run/secrets/platform-services/token';

// The token is read on every request: the kubelet refreshes it.
export async function platformRequest(path: string, method: string, body: object | undefined, timeout: number) {
  const token = (await readFile(tokenPath, 'utf8')).trim();
  return fetchOrFail('platform-services request failed', baseUrl + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
}

// Registers an artifact, uploads its bytes to the signed URL and confirms the upload.
// Returns the confirmed artifact's response.
export async function uploadArtifact({
  name, contentType, bytes, timeout,
}: {
  name: string;
  contentType: string;
  bytes: Buffer;
  timeout: number;
}) {
  const registered = await platformRequest('/artifacts', 'POST', {
    name,
    contentType,
  }, timeout);
  if (!registered.ok) {
    throw new PhaseError('Artifact registration failed');
  }
  const { id, upload } = await registered.json();
  const uploaded = await fetchOrFail('Blob upload failed', upload.url, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'x-ms-blob-type': 'BlockBlob',
    },
    body: bytes as Buffer<ArrayBuffer>,
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!uploaded.ok) {
    throw new PhaseError('Blob upload failed');
  }
  const confirmed = await platformRequest('/artifacts/' + encodeURIComponent(id), 'PUT', {
    state: 'uploaded',
    sizeBytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }, timeout);
  if (!confirmed.ok) {
    throw new PhaseError('Artifact confirmation failed');
  }
  return confirmed;
}
