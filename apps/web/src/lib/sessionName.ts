import { translate } from "@lumo/i18n/vue";

// ACT: 服务端在「既没有手写名称、也没有首条消息」时返回占位「新对话」，
// 前端无法区分「真空对话」与「用户真把对话命名成新对话」，所以统一在这里做显示层格式化：
// 真名照原样；占位名 → 「未命名 · MM-DD HH:mm」（带创建/修改时间）。
const PLACEHOLDER = "新对话";

function formatStamp(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (input: number) => String(input).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function displaySessionName(name?: string, timestamp?: string) {
  const value = name?.trim();
  if (value && value !== PLACEHOLDER) return value;
  const stamp = formatStamp(timestamp);
  return stamp ? `${translate("未命名")} · ${stamp}` : translate("未命名对话");
}
