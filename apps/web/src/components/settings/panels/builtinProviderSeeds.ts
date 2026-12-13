// task-18：服务端首次安装写入的「内置供应商」seed（apps/server/src/app.ts）。
// 它们只作预置与升级来源，不出现在设置页的供应商列表里，也不允许用户删除。
const builtinSeedProviderIds = {
  language: ["ideamineText"],
  // ACT(task-74)：ideamineText.ts 也是随包内置的 seed（写入 data/providers/ 供文本核心升级），
  // 之前漏在白名单里 → 图片/视频/音频 tab 把它当成用户供应商显示（与文本 tab 的 ideamineText 重复）。
  media: ["ideamine", "ideamineText", "doubaoAudio", "siliconflowAudio", "minimaxAudio"],
} as const;

export function isBuiltinSeedProvider(kind: "language" | "media", id: string) {
  return builtinSeedProviderIds[kind].some(item => item.toLowerCase() === id.toLowerCase());
}
