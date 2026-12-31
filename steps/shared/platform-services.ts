import { readFile } from 'node:fs/promises';

export const platformServices = {
  baseUrl: 'http://platform-services.platform.svc.cluster.local',
  readToken: () => readFile('/var/run/secrets/platform-services/token', 'utf8'),
};
