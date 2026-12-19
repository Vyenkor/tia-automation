import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export interface ManifestEntry {
  name: string;
  groupPath: string[];
  kind: 'scl' | 'xml';
  /** 最近一次同步时本地文件内容的 SHA-256 */
  hash: string;
  /** 最近一次同步时 TIA 中该块的 ModifiedDate（ISO 字符串） */
  modifiedDate: string;
}

export interface Manifest {
  projectPath: string;
  plc: string;
  blocks: Record<string, ManifestEntry>;
}

export const MANIFEST_RELATIVE_PATH = '.tia-automation/manifest.json';

export function manifestPath(root: string): string {
  return path.join(root, ...MANIFEST_RELATIVE_PATH.split('/'));
}

export function readManifest(root: string): Manifest {
  try {
    const text = fs.readFileSync(manifestPath(root), 'utf8');
    const parsed = JSON.parse(text) as Partial<Manifest>;
    return {
      projectPath: parsed.projectPath ?? '',
      plc: parsed.plc ?? '',
      blocks: parsed.blocks ?? {},
    };
  } catch {
    return { projectPath: '', plc: '', blocks: {} };
  }
}

export function writeManifest(root: string, manifest: Manifest): void {
  const file = manifestPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

export function sha256(content: Buffer | string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function sanitizeSegment(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
}

export function blockRelPath(groupPath: string[], name: string, kind: string): string {
  const segments = ['blocks', ...groupPath.map(sanitizeSegment), sanitizeSegment(name) + '.' + kind];
  return segments.join('/');
}

export function blockKey(groupPath: string[], name: string): string {
  return groupPath.join('/') + '|' + name;
}
