import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export function fixturePlanService() {
  const plan = Buffer.from('Fixture plan\n');
  return {
    baseUrl: 'http://platform.test',
    readToken: async () => 'fixture',
    fetch: async (url) => {
      switch (url) {
        case 'http://platform.test/api/artifacts':
          return Response.json({
            artifacts: [
              {
                id: 'plan',
                name: 'plan',
                state: 'uploaded',
                sizeBytes: plan.length,
                sha256: createHash('sha256').update(plan).digest('hex'),
              },
            ],
          });
        case 'http://platform.test/api/artifacts/plan/sas':
          return Response.json({ url: 'https://storage.test/plan' });
        case 'https://storage.test/plan':
          return new Response(plan);
        default:
          assert.fail('Unexpected plan request');
      }
    },
  };
}
