import http from "@/lib/http";

export type ProductPromoInput = {
  title: string;
  subtitle: string;
  ending: string;
  operationPath: string;
  resultPath: string;
};

export type ProductPromoAction = "get" | "save" | "preview" | "export";

export type ProductPromoState = {
  input?: ProductPromoInput;
  source?: string;
  preview?: string;
  output?: string;
  status?: "idle" | "rendering";
  activeMode?: "preview" | "export";
};

export const emptyProductPromoInput: ProductPromoInput = {
  title: "", subtitle: "", ending: "", operationPath: "", resultPath: "",
};

export function requestProductPromo(directory: string, action: ProductPromoAction, signal?: AbortSignal, input?: ProductPromoInput) {
  return http<ProductPromoState>({
    method: "POST",
    url: `/api/productPromo/${action}`,
    data: { directory, input },
    signal,
    timeout: action === "preview" || action === "export" ? 0 : 25_000,
  });
}
