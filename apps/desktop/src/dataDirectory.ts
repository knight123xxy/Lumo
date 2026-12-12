import { resolve } from "node:path";
import { PATHS, Utils } from "electrobun/main";

// ACT: 服务端模块（@lumo/server/*）里有静态依赖 conf 的链路，conf 在**导入时**就会确定
// dataDirectory 并 mkdir。桌面主进程原来是启动到一半才算 dataDirectory，于是打包版里
// conf 先按 import.meta.dirname 的回退路径落到了 /Applications/data（空目录），
// 导致服务端读不到 providers → 本地模型 0 个。
// 所以这里作为**第一个被导入的模块**，在 electrobun 可用后立刻按与主进程一致的目标路径
// 预置 LUMO_DATA_DIR；主进程后面仍会走 prepareDataDirectory 做迁移与校验（路径相同，不会冲突）。
if (!process.env.LUMO_DATA_DIR) {
  const installDirectory = resolve(PATHS.RESOURCES_FOLDER, process.platform === "darwin" ? "../../.." : "../..");
  process.env.LUMO_DATA_DIR = process.platform === "win32"
    ? resolve(installDirectory, "data")
    : resolve(Utils.paths.appData, "lumo/data");
}
