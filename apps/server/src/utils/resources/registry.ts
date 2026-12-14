import { mkdir, readFile, rm, writeAtomic } from "@lumo/file";
import { dirname, resolve } from "node:path";
import conf from "@/utils/conf";
import { builtinResources, findResource, type ResourceManifest } from "./manifest";

// ACT(task-87)：资源安装登记（版本化目录 + active 指针），支持多版本并存与回滚。
// 目录：data/resources/<id>@<version>/payload/<fileName> + install.json；registry.json 原子写。

export type InstalledResource = {
  id: string;
  version: string;
  fileName: string;
  payloadPath: string;
  size: number;
  sha256: string;
  installedAt: string;
  sourceUrl: string;
  license: string;
};

type RegistryFile = {
  version: 1;
  installed: Record<string, Record<string, InstalledResource>>;
  active: Record<string, string>;
};

export const resourcesRoot = resolve(dirname(conf.path), "resources");
export const resourcesRegistryPath = resolve(resourcesRoot, "registry.json");
export const resourcesTempDirectory = resolve(resourcesRoot, ".tmp");

export function resourceVersionDirectory(id: string, version: string) {
  return resolve(resourcesRoot, `${id}@${version}`);
}
export function resourcePayloadPath(manifest: Pick<ResourceManifest, "id" | "version" | "fileName" | "kind">) {
  // 归档资源解包到 payload/ 目录；普通文件直接是 payload/<fileName>
  if (manifest.kind === "archive") return resolve(resourceVersionDirectory(manifest.id, manifest.version), "payload");
  return resolve(resourceVersionDirectory(manifest.id, manifest.version), "payload", manifest.fileName);
}
export function resourcePartPath(id: string, version: string) {
  return resolve(resourcesTempDirectory, `${id}@${version}.part`);
}
export function resourcePartMetaPath(id: string, version: string) {
  return resolve(resourcesTempDirectory, `${id}@${version}.part.json`);
}

const emptyRegistry = (): RegistryFile => ({ version: 1, installed: {}, active: {} });

export async function readRegistry(): Promise<RegistryFile> {
  const raw = await readFile(resourcesRegistryPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!raw) return emptyRegistry();
  try {
    const parsed = JSON.parse(raw) as RegistryFile;
    if (!parsed || parsed.version !== 1 || typeof parsed.installed !== "object" || typeof parsed.active !== "object") return emptyRegistry();
    return parsed;
  } catch { return emptyRegistry(); }
}

export async function writeRegistry(next: RegistryFile): Promise<void> {
  await mkdir(resourcesRoot, { recursive: true, mode: 0o700 });
  await writeAtomic(resourcesRegistryPath, JSON.stringify(next, null, 2));
}

export type ResourceListEntry = {
  id: string;
  name: string;
  kind: ResourceManifest["kind"];
  version: string;
  size: number;
  license: string;
  licenseNote?: string;
  installSize?: number;
  homepage: string;
  description: string;
  optional: boolean;
  /** 首个下载地址的域名（确认框展示「来源」用） */
  sourceHost: string;
  installed: boolean;
  installedVersion?: string;
  active: boolean;
  /** 有未完成下载（.part 存在）时给出进度，便于 UI 显示「继续下载」 */
  partial?: { receivedBytes: number; totalBytes: number; updatedAt?: string };
  versions: { version: string; installedAt: string; size: number }[];
};

export async function listResourceStates(): Promise<ResourceListEntry[]> {
  const registry = await readRegistry();
  const entries: ResourceListEntry[] = [];
  for (const manifest of builtinResources) {
    const versions = registry.installed[manifest.id] ?? {};
    const installedVersion = registry.active[manifest.id] && versions[registry.active[manifest.id]!] ? registry.active[manifest.id] : undefined;
    const partialMeta = await readFile(resourcePartMetaPath(manifest.id, manifest.version), "utf8").catch(() => null);
    let partial: ResourceListEntry["partial"];
    if (partialMeta) {
      try {
        const parsed = JSON.parse(partialMeta) as { receivedBytes?: number; totalBytes?: number; updatedAt?: string };
        if (typeof parsed.receivedBytes === "number" && parsed.receivedBytes > 0) {
          partial = { receivedBytes: parsed.receivedBytes, totalBytes: parsed.totalBytes ?? manifest.size, updatedAt: parsed.updatedAt };
        }
      } catch { /* 忽略损坏的断点元数据 */ }
    }
    entries.push({
      id: manifest.id,
      name: manifest.name,
      kind: manifest.kind,
      version: manifest.version,
      size: manifest.size,
      license: manifest.license,
      ...(manifest.licenseNote ? { licenseNote: manifest.licenseNote } : {}),
      ...(manifest.installSize ? { installSize: manifest.installSize } : {}),
      homepage: manifest.homepage,
      description: manifest.description,
      optional: manifest.optional === true,
      sourceHost: (() => { try { return new URL(manifest.urls[0]).host; } catch { return ""; } })(),
      installed: Object.keys(versions).length > 0,
      installedVersion,
      active: !!installedVersion,
      ...(partial && !installedVersion ? { partial } : {}),
      versions: Object.values(versions).map(item => ({ version: item.version, installedAt: item.installedAt, size: item.size })).sort((a, b) => a.version.localeCompare(b.version)),
    });
  }
  return entries;
}

export async function registerInstalled(manifest: ResourceManifest, sourceUrl: string, size: number): Promise<InstalledResource> {
  const payloadPath = resourcePayloadPath(manifest);
  const record: InstalledResource = {
    id: manifest.id, version: manifest.version, fileName: manifest.fileName, payloadPath,
    size, sha256: manifest.sha256, installedAt: new Date().toISOString(), sourceUrl, license: manifest.license,
  };
  const directory = resourceVersionDirectory(manifest.id, manifest.version);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeAtomic(resolve(directory, "install.json"), JSON.stringify(record, null, 2));
  const registry = await readRegistry();
  registry.installed[manifest.id] = { ...(registry.installed[manifest.id] ?? {}), [manifest.version]: record };
  registry.active[manifest.id] = manifest.version;
  await writeRegistry(registry);
  return record;
}

export async function activateResource(id: string, version: string): Promise<InstalledResource> {
  const registry = await readRegistry();
  const record = registry.installed[id]?.[version];
  if (!record) throw Object.assign(new Error("该版本尚未安装"), { status: 404 });
  registry.active[id] = version;
  await writeRegistry(registry);
  return record;
}

export async function removeResource(id: string, version: string, force = false): Promise<void> {
  const registry = await readRegistry();
  const record = registry.installed[id]?.[version];
  if (!record) throw Object.assign(new Error("该版本尚未安装"), { status: 404 });
  if (registry.active[id] === version && !force) {
    throw Object.assign(new Error("这是当前启用的版本；请先切换到其它版本，或确认「删除后该能力不可用」"), { status: 409 });
  }
  const directory = resourceVersionDirectory(id, version);
  await rm(directory, { recursive: true, force: true });
  delete registry.installed[id]![version];
  if (Object.keys(registry.installed[id] ?? {}).length === 0) delete registry.installed[id];
  if (registry.active[id] === version) delete registry.active[id];
  await writeRegistry(registry);
}

/** 工具/能力侧使用：返回已安装且 active 的资源记录；未安装返回 undefined（调用方给可操作错误）。 */
export async function activeResource(id: string, version?: string): Promise<InstalledResource | undefined> {
  const manifest = findResource(id, version);
  const registry = await readRegistry();
  const targetVersion = registry.active[id];
  if (!targetVersion) return undefined;
  const record = registry.installed[id]?.[targetVersion];
  if (!record) return undefined;
  if (manifest && manifest.version !== targetVersion) return record;
  return record;
}
