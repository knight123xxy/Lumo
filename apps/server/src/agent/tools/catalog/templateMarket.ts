import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { caseThemes, templateCatalog } from "@/lib/templateCatalog";
import { renderTemplate, templateSlotsSchema } from "@/utils/showcase";

import type { ToolModule } from "../types";

export const toolModule: ToolModule = {
  id: "templateMarket",
  label: "模板与市场",
  create({ cwd, canvas: _canvas, question: _question }) {
    const tools: ToolDefinition[] = [];
  const caseQuerySchema = z.strictObject({ query: z.string().trim().min(1).max(80).optional() });
  tools.push({
    name: "listMarketCases", label: "查找应用市场案例",
    description: "按题材、风格或模板名查找应用市场案例。返回详情与成片路径、所需素材及可传给 renderProjectTemplate 的模板 ID。",
    parameters: z.toJSONSchema(caseQuerySchema),
    async execute(_id, input) {
      const { query } = caseQuerySchema.parse(input);
      const terms = query?.toLowerCase().split(/\s+/) ?? [];
      const result = templateCatalog.flatMap(({ cover: _cover, ...item }) => {
        const themes = item.id === "vertical-beat" ? caseThemes : [];
        const searchable = [...Object.values(item).flatMap(value => typeof value === "string" ? [value] : Object.values(value)),
          ...themes.flatMap(theme => [theme.id, theme.name])];
        if (!terms.every(term => searchable.some(value => value.toLowerCase().includes(term)))) return [];
        return [{ ...item, detail: `#/home/cases/${item.id}`, preview: `/cases/${item.id}.mp4`,
          themes: themes.map(theme => ({ ...theme, preview: `/cases/${theme.id}.mp4` })) }];
      });
      // 项目案例与产品宣传片案例已下线（348 D3 / 上架机制 A），不再内联返回；
      // 案例展示数据统一来自 market/cases.json，由服务端清单接口下发。
      const matches = result;
      return { content: [{ type: "text", text: JSON.stringify(matches) }], details: matches };
    },
  });
  const templateInput = templateSlotsSchema.extend({ title: z.string().trim().min(1).max(200) });
  tools.push({
    name: "renderProjectTemplate", label: "渲染项目整集模板",
    description: "在当前项目渲染已确认的竖屏模板，返回 MP4 相对路径和时长。模板有竖屏卡点、产品三段、知识问答和数据简报。素材参数仅使用项目内已核对的路径。",
    parameters: z.toJSONSchema(templateInput), executionMode: "sequential",
    async execute(_id, input, signal) {
      const slots = templateInput.parse(input);
      const result = await renderTemplate(cwd, `exports/模板成片-${crypto.randomUUID()}.mp4`, slots, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });

    return tools;
  },
};
