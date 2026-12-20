import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export type BlockExportKind = 'scl' | 'db' | 'sd' | 'xml';

export interface ManifestEntry {
  name: string;
  groupPath: string[];
  /** 导出格式：scl/db 源文本、sd 源文档（.s7dcl + .s7res）或 SimaticML xml */
  kind: BlockExportKind;
  /** 块语言（SCL / LAD / DB / FBD / STL / GRAPH…），旧清单可能缺省 */
  language?: string;
  /** 最近一次同步时本地块内容（SD 含 .s7res）的 SHA-256 */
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

export function normalizeLanguage(language: string | undefined | null): string | undefined {
  const value = (language ?? '').trim();
  return value ? value.toUpperCase() : undefined;
}

export function blockFileExtension(kind: BlockExportKind): string {
  switch (kind) {
    case 'scl':
      return 'scl';
    case 'db':
      return 'db';
    case 'sd':
      return 's7dcl';
    default:
      return 'xml';
  }
}

export function blockRelPath(groupPath: string[], name: string, kind: string): string {
  const format: BlockExportKind =
    kind === 'scl' || kind === 'db' || kind === 'sd' ? kind : 'xml';
  const segments = [
    'blocks',
    ...groupPath.map(sanitizeSegment),
    sanitizeSegment(name) + '.' + blockFileExtension(format),
  ];
  return segments.join('/');
}

export function blockCompanionRelPath(rel: string): string | undefined {
  return rel.toLowerCase().endsWith('.s7dcl') ? rel.slice(0, -'.s7dcl'.length) + '.s7res' : undefined;
}

/** Predicts the file format used for a block based on its language and concrete block type. */
export function kindForBlock(language: string | undefined, blockType?: string): BlockExportKind {
  const lang = normalizeLanguage(language);
  if (!lang) {
    return 'xml';
  }
  if (lang === 'SCL') {
    return 'scl';
  }
  if (lang === 'DB' || lang.endsWith('DB')) {
    return blockType === 'GlobalDB' ? 'db' : 'xml';
  }
  if (lang === 'LAD' || lang === 'FBD' || lang === 'STL') {
    return 'sd';
  }
  return 'xml';
}

export function hashBlockContent(kind: BlockExportKind, content: string, resourceContent?: string): string {
  const hash = crypto.createHash('sha256').update(content, 'utf8');
  if (kind === 'sd') {
    hash.update(Buffer.from([0]));
    hash.update(resourceContent ?? '', 'utf8');
  }
  return hash.digest('hex');
}

export function hashBlockFiles(root: string, rel: string): string | undefined {
  const abs = path.join(root, ...rel.split('/'));
  if (!fs.existsSync(abs)) {
    return undefined;
  }
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(abs));
  if (rel.toLowerCase().endsWith('.s7dcl')) {
    const companionRel = blockCompanionRelPath(rel);
    if (!companionRel) {
      return undefined;
    }
    const companionAbs = path.join(root, ...companionRel.split('/'));
    if (!fs.existsSync(companionAbs)) {
      return undefined;
    }
    hash.update(Buffer.from([0]));
    hash.update(fs.readFileSync(companionAbs));
  }
  return hash.digest('hex');
}

export interface ParsedBlockFileName {
  name: string;
  kind: BlockExportKind;
  /** 识别到的后缀：scl / db / s7dcl / xml，或旧版双后缀 lad.xml、db.xml 等 */
  suffix: string;
  /** 旧版语言限定 XML 后缀（如 Foo.lad.xml），需要迁移为 Foo.xml */
  legacy?: boolean;
}

const LEGACY_XML_LANGUAGES = ['lad', 'db', 'fbd', 'stl', 'graph', 'scl'];

export function parseBlockFileName(fileName: string): ParsedBlockFileName | undefined {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.s7res')) {
    return undefined;
  }
  if (lower.endsWith('.s7dcl') && fileName.length > 6) {
    return { name: fileName.slice(0, -6), kind: 'sd', suffix: 's7dcl' };
  }
  if (lower.endsWith('.scl') && fileName.length > 4) {
    return { name: fileName.slice(0, -4), kind: 'scl', suffix: 'scl' };
  }
  if (lower.endsWith('.db') && fileName.length > 3) {
    return { name: fileName.slice(0, -3), kind: 'db', suffix: 'db' };
  }
  if (lower.endsWith('.xml') && fileName.length > 4) {
    for (const language of LEGACY_XML_LANGUAGES) {
      const marker = `.${language}.xml`;
      if (lower.endsWith(marker) && fileName.length > marker.length) {
        return { name: fileName.slice(0, -marker.length), kind: 'xml', suffix: `${language}.xml`, legacy: true };
      }
    }
    return { name: fileName.slice(0, -4), kind: 'xml', suffix: 'xml' };
  }
  return undefined;
}

export function languageFromLegacySuffix(suffix: string): string | undefined {
  switch (suffix.toLowerCase()) {
    case 'lad.xml':
      return 'LAD';
    case 'db.xml':
      return 'DB';
    case 'fbd.xml':
      return 'FBD';
    case 'stl.xml':
      return 'STL';
    case 'graph.xml':
      return 'GRAPH';
    case 'scl.xml':
      return 'SCL';
    default:
      return undefined;
  }
}

export function blockKey(groupPath: string[], name: string): string {
  return groupPath.join('/') + '|' + name;
}
