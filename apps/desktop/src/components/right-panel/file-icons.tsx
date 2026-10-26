import { File, FileCode2, FileImage, FileJson, FileText, Folder, FolderOpen, Lock, Settings2, type LucideIcon } from 'lucide-react';

const CODE = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'rs', 'py', 'go', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'cs', 'rb', 'php', 'sh', 'sql', 'css', 'scss', 'html', 'vue', 'svelte']);
const IMAGES = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'icns']);
const TEXT = new Set(['md', 'txt', 'mdx', 'rst']);
const CONFIG = new Set(['toml', 'yaml', 'yml', 'ini', 'conf', 'config']);

export function fileIcon(name: string): { Icon: LucideIcon; tone: string } {
  const lower = name.toLowerCase();
  const ext = lower.includes('.') ? (lower.split('.').pop() ?? '') : '';
  if (lower.endsWith('.lock') || lower === 'pnpm-lock.yaml' || lower === 'package-lock.json') return { Icon: Lock, tone: 'muted' };
  if (ext === 'json' || ext === 'jsonc') return { Icon: FileJson, tone: 'yellow' };
  if (CODE.has(ext)) return { Icon: FileCode2, tone: 'blue' };
  if (IMAGES.has(ext)) return { Icon: FileImage, tone: 'purple' };
  if (TEXT.has(ext)) return { Icon: FileText, tone: 'muted' };
  if (CONFIG.has(ext) || lower.startsWith('.') || lower.endsWith('rc')) return { Icon: Settings2, tone: 'muted' };
  return { Icon: File, tone: 'muted' };
}

export const folderIcon = (open: boolean): LucideIcon => (open ? FolderOpen : Folder);
