// 提示词分片汇总：prompt.ts 只做基础规则 + 拼接，新功能在此登记自己的分片。
import { canvasKnowledgePrompt } from "./canvasKnowledge";
import { lemoStylePrompt } from "./lemoStyle";
import { visualReviewPrompt } from "./visualReview";

export const systemPromptFragments = [canvasKnowledgePrompt, lemoStylePrompt, visualReviewPrompt];
