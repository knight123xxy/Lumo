// task-18：服务端首次安装写入的「内置供应商」seed（apps/server/src/app.ts）。
// 它们只作预置与升级来源，不出现在设置页的供应商列表里，也不允许用户删除。
const builtinSeedProviderIds = {
  language: ["ideamineText"],
  media: ["ideamine", "doubaoAudio", "siliconflowAudio", "minimaxAudio"],
} as const;

export function isBuiltinSeedProvider(kind: "language" | "media", id: string) {
  return builtinSeedProviderIds[kind].some(item => item.toLowerCase() === id.toLowerCase());
}
