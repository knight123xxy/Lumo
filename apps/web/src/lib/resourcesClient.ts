import axios from "axios";

// ACT(task-87 D2)：外部资源（按需下载的模型/二进制）前端 API。
export type ResourceListEntry = {
  id: string;
  name: string;
  kind: "model" | "binary" | "archive" | "data";
  version: string;
  size: number;
  license: string;
  licenseNote?: string;
  installSize?: number;
  homepage: string;
  description: string;
  optional: boolean;
  sourceHost: string;
  installed: boolean;
  installedVersion?: string;
  active: boolean;
  partial?: { receivedBytes: number; totalBytes: number; updatedAt?: string };
  versions: { version: string; installedAt: string; size: number }[];
};

export type ResourceDownloadStatus = {
  taskId: string;
  id: string;
  version: string;
  state: "downloading" | "verifying" | "installing" | "installed" | "failed" | "cancelled";
  receivedBytes: number;
  totalBytes: number;
  speedBps: number;
  resumed: boolean;
  attemptedUrls: string[];
  error?: string;
  phase?: string;
  sourceUrl?: string;
};

export async function fetchResources(): Promise<ResourceListEntry[]> {
  const { data } = await axios.get<{ data: ResourceListEntry[] }>("/api/resources/list");
  return data.data;
}
export async function startResourceDownload(id: string, version?: string): Promise<ResourceDownloadStatus> {
  const { data } = await axios.post<{ data: ResourceDownloadStatus }>("/api/resources/download", { id, version });
  return data.data;
}
export async function fetchResourceStatus(taskId: string): Promise<ResourceDownloadStatus> {
  const { data } = await axios.get<{ data: ResourceDownloadStatus }>("/api/resources/status", { params: { taskId } });
  return data.data;
}
export async function cancelResourceDownload(taskId: string): Promise<boolean> {
  const { data } = await axios.post<{ data: { cancelled: boolean } }>("/api/resources/cancel", { taskId });
  return data.data.cancelled;
}
export async function activateResource(id: string, version: string): Promise<unknown> {
  const { data } = await axios.post("/api/resources/activate", { id, version });
  return data.data;
}
export async function removeResource(id: string, version: string, force = false): Promise<void> {
  await axios.post("/api/resources/remove", { id, version, force });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
  return `${formatBytes(bytesPerSecond)}/s`;
}
