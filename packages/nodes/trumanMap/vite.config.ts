import { createNodeConfig } from "@lumo/nodes-scaffold";
import { compressNode } from "./nodeCompression.ts";
import { compactAnimationData } from "./animationDataCompaction.ts";

const config = createNodeConfig({
  name: "trumanMap",
  displayName: "白模预演TrumanMap",
  author: "Lumo",
  github: "https://github.com/knight123xxy/Lumo",
}, import.meta.url);

export default { ...config, plugins: [compactAnimationData(), ...config.plugins ?? [], compressNode()] };
