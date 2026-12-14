import { mkdir, writeAtomic } from "@lumo/file";
import { dirname, resolve } from "node:path";

// ACT(task-91 M2)：用 Bun 内置 zstd + 极简 tar 解析解包资源归档（不依赖系统 tar/zstd，跨平台一致）。
export async function extractTarZst(archivePath: string, targetDirectory: string): Promise<number> {
  const compressed = new Uint8Array(await Bun.file(archivePath).arrayBuffer());
  const tar = Bun.zstdDecompressSync(compressed);
  let offset = 0;
  let files = 0;
  while (offset + 512 <= tar.byteLength) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = new TextDecoder().decode(header.subarray(0, 100)).replace(/\0.*$/, "");
    const sizeField = new TextDecoder().decode(header.subarray(124, 136)).replace(/\0.*$/, "").trim();
    const size = sizeField ? parseInt(sizeField, 8) : 0;
    const typeFlag = String.fromCharCode(header[156] || 0x30);
    offset += 512;
    if (!name) break;
    const safe = name.replace(/\\/g, "/").replace(/^\.\//, "");
    if (safe.includes("..") || safe.startsWith("/")) throw new Error(`归档包含不安全路径：${name}`);
    const target = resolve(targetDirectory, safe);
    if (typeFlag === "5") {
      await mkdir(target, { recursive: true });
    } else if (typeFlag === "0" || typeFlag === "\0") {
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeAtomic(target, tar.subarray(offset, offset + size));
      files += 1;
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}
