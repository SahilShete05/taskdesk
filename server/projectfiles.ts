// Small text references shared by the chats in a single person's project.
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { readJson, writeJson } from './channels.ts';
import { DATA_DIR } from './store.ts';

type ProjectFile = { id: string; name: string; text: string };
export const PROJECT_FILE_BYTES = 24_000;
const FILE_LIMIT = 10;

const fileOf = (owner: string | null, projectId: string) => {
  const key = createHash('sha256').update(JSON.stringify([owner, projectId])).digest('hex');
  return path.join(DATA_DIR, 'project-files', key + '.json');
};

export const projectFiles = (owner: string | null, projectId: string) =>
  readJson<ProjectFile[]>(fileOf(owner, projectId), []);

export const projectFileList = (owner: string | null, projectId: string) =>
  projectFiles(owner, projectId).map(({ id, name }) => ({ id, name }));

export function addProjectFile(owner: string | null, projectId: string, name: string, text: string): 'ok' | 'duplicate' | 'limit' {
  const files = projectFiles(owner, projectId);
  if (files.some((f) => f.name.toLowerCase() === name.toLowerCase())) return 'duplicate';
  if (files.length >= FILE_LIMIT) return 'limit';
  writeJson(fileOf(owner, projectId), [...files, { id: randomUUID(), name, text }]);
  return 'ok';
}

export function removeProjectFile(owner: string | null, projectId: string, id: string) {
  const files = projectFiles(owner, projectId);
  if (files.some((f) => f.id === id)) writeJson(fileOf(owner, projectId), files.filter((f) => f.id !== id));
}
