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

const stopSignalsByError = new Map([
  ['resourceExhausted', 'turn_limit_reached'],
  ['contextLengthExceeded', 'context_exceeded'],
  ['authentication', 'auth_failed'],
]);

function detectStopSignal(conversation: unknown) {
  const content = Array.isArray(conversation) ? conversation.at(-1)?.content : null;
  if (!Array.isArray(content)) {
    return null;
  }

  for (const block of content) {
    if (block?.type === 'systemNotification' && block.notificationType === 'creditsExhausted') {
      return 'credits_exhausted';
    }
    const signal = block?.type === 'error' ? stopSignalsByError.get(block.kind) : undefined;
    if (signal) {
      return signal;
    }
  }

  return null;
}

export async function reportStep(startedAt: string, exitCode: number, role?: string) {
  const finishedAt = new Date().toISOString();
  // Five operations at 4s each plus a 1s Git read fit the 30s termination grace period.
  const timeout = exitCode === 143 ? 4000 : 60_000;
  let summary = null;
  try {
    summary = (await readFile('/workspace/summary.md', 'utf8')).trim().slice(0, 1500) || null;
  } catch {
    // Summary output is optional, including on early failures.
  }
  let branch = null;
  if (role === 'coder') {
    try {
      branch = execFileSync('git', ['branch', '--show-current'], {
        cwd: '/workspace/repository',
        encoding: 'utf8',
        stdio: [
          'ignore',
          'pipe',
          'ignore',
        ],
        timeout: 1000,
        killSignal: 'SIGKILL',
      }).trim() || null;
    } catch {
      // A failure before cloning or a detached HEAD has no branch to report.
    }
  }
  let transcript: Buffer | undefined;
  let usage = null;
  let stopSignal = null;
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
    const session = JSON.parse(exported.toString('utf8'));
    const tokens = session.accumulated_usage;
    usage = {
      inputTokens: tokens?.input_tokens ?? null,
      outputTokens: tokens?.output_tokens ?? null,
      cacheReadInputTokens: tokens?.cache_read_input_tokens ?? null,
      cacheWriteInputTokens: tokens?.cache_write_input_tokens ?? null,
    };
    stopSignal = detectStopSignal(session.conversation);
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
      stopSignal,
      summary,
      ...(role === 'coder' ? { branch } : {}),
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
  await reportStep(process.argv[2], Number(process.argv[3]), process.argv[4]);
}
