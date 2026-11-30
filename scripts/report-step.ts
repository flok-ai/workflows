import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const transcriptPath = '/workspace/transcript.json';
const contentType = 'application/json';

async function platformRequest(path: string, method: string, body: object, timeout: number) {
  const token = (await readFile('/var/run/secrets/platform-services/token', 'utf8')).trim();
  return fetch('http://platform-services.platform.svc.cluster.local/api' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': contentType,
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
}

async function uploadTranscript(transcript: Buffer, timeout: number) {
  const registered = await platformRequest('/artifacts', 'POST', {
    name: 'transcript',
    contentType,
  }, timeout);
  if (!registered.ok) {
    throw new Error('Artifact registration failed');
  }
  const { id, upload } = await registered.json();
  const uploaded = await fetch(upload.url, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'x-ms-blob-type': 'BlockBlob',
    },
    body: transcript,
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!uploaded.ok) {
    throw new Error('Blob upload failed');
  }
  const confirmed = await platformRequest('/artifacts/' + encodeURIComponent(id), 'PUT', {
    state: 'uploaded',
    sizeBytes: transcript.byteLength,
    sha256: createHash('sha256').update(transcript).digest('hex'),
  }, timeout);
  if (!confirmed.ok) {
    throw new Error('Artifact confirmation failed');
  }
}

export async function reportStep(startedAt: string, exitCode: number) {
  const finishedAt = new Date().toISOString();
  // Five operations at 4s each fit Argo's default 30s termination grace period.
  const timeout = exitCode === 143 ? 4000 : 60_000;
  let transcript: Buffer | undefined;
  let usage = null;
  try {
    execFileSync('goose', [
      'session',
      'export',
      '--name',
      'step',
      '--format',
      'json',
      '-o',
      transcriptPath,
    ], {
      stdio: 'ignore',
      timeout,
      killSignal: 'SIGKILL',
    });
    const exported = await readFile(transcriptPath);
    const tokens = JSON.parse(exported.toString('utf8')).accumulated_usage;
    usage = {
      inputTokens: tokens?.input_tokens ?? null,
      outputTokens: tokens?.output_tokens ?? null,
      cacheReadInputTokens: tokens?.cache_read_input_tokens ?? null,
      cacheWriteInputTokens: tokens?.cache_write_input_tokens ?? null,
    };
    transcript = exported;
  } catch {
    console.log('Transcript export failed');
  }

  if (transcript) {
    try {
      await uploadTranscript(transcript, timeout);
      console.log('Transcript uploaded');
    } catch {
      console.log('Transcript upload failed');
    }
  }

  try {
    const response = await platformRequest('/steps/report', 'POST', {
      startedAt,
      finishedAt,
      exitCode,
      usage,
    }, timeout);
    if (response.status === 200 || response.status === 409) {
      console.log('Step report recorded');
    } else {
      console.log('Step report returned HTTP ' + response.status);
    }
  } catch {
    console.log('Step report failed');
  }
}

if (import.meta.main) {
  await reportStep(process.argv[2], Number(process.argv[3]));
}
