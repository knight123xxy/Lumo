import { componentLibrary } from "./components";
import { transitionBlockIds, transitionBlockOf } from "./blocks";
import { stylePackIds } from "./stylePacks";
import { evaTemplateIds, evaTemplateOf } from "./evaStyle";
import { shot, type SceneLayer, type SceneTrack, type Shot, type StyleSheet, type WorkflowDocument } from "./model";
import { stylePresets, styleToSheet } from "./styles";

export const componentsAvailable = [...Object.keys(componentLibrary), "rect", "circle", "path", "polyline", "grid", "gradient", "strokeProgress"];
/** 归档转场块按 `transition:<块名>` 单独登记，不混入通用组件集。 */
export const transitionBlocksAvailable = transitionBlockIds.map(id => `transition:${id}`);
/** eva 动效模板按 `eva:<模板>` 登记，规则与转场块一致：版本固定 1。 */
export const evaTemplatesAvailable = evaTemplateIds.map(id => `eva:${id}`);
export const componentsMissing = ["地图底图", "纸纤维材质", "层间柔阴影", "沿路径移动对象"];

const languages = [
  { id: "blueprint", title: "蓝图路线对照", subject: "两条示意航线", action: "从同一视野依次描出两条路线" },
  { id: "paper-cut", title: "纸片切口", subject: "两块陆地剪影与水道", action: "两块剪影向两侧退开，显出水道" },
];

export function assertSceneCapabilities(shots: Shot[], style: StyleSheet) {
  for (const { id, startMs, endMs, sceneSpec } of shots) {
    if (!sceneSpec) continue;
    const component = sceneSpec.componentId as keyof typeof componentLibrary;
    // 归档转场块自带完整动效页，用 transition:<块名> 引用，版本固定为 1。
    const block = transitionBlockOf(sceneSpec.componentId);
    const eva = evaTemplateOf(sceneSpec.componentId);
    if (block || eva) {
      if (sceneSpec.componentVersion !== 1) throw new Error(`镜头 ${id} 的整页动效版本不可用，请使用版本 1`);
    } else if (!Object.hasOwn(componentLibrary, component) || componentLibrary[component] !== sceneSpec.componentVersion) {
      throw new Error(`镜头 ${id} 的组件或版本不可用，请声明能力缺口并选用可运行的替代组件`);
    }
    if (sceneSpec.sceneId !== id || sceneSpec.startMs !== startMs || sceneSpec.endMs !== endMs) {
      throw new Error(`镜头 ${id} 的场景编号或时间区间与分镜不一致`);
    }
    if (sceneSpec.styleAnchorId !== undefined && sceneSpec.styleAnchorId !== style.id) {
      throw new Error(`镜头 ${id} 的视觉锚点与当前风格不一致`);
    }
  }
}

export function visualOptions(document: WorkflowDocument) {
  if (!document.plan || !document.script.length || !document.contentPlan?.selectedDirectionId) {
    const missing = [!document.contentPlan?.selectedDirectionId ? "选定的讲法" : "", !document.script.length ? "逐句脚本" : ""].filter(Boolean);
    throw Object.assign(new Error(`还不能做视觉方案：缺少${missing.join("、") || "前置内容"}。先在内容导演里选定讲法并保存逐句脚本，再回来读取视觉方案。`), { status: 409 });
  }
  if (!/苏伊士/.test(`${document.brief?.topic ?? ""} ${document.plan.title}`)) {
    throw Object.assign(new Error("当前视觉方案适用于苏伊士航线示意项目"), { status: 422 });
  }
  // 风格卡的可渲染实现与归档块一样，随视觉候选一起下发，工作台与 Agent 都能看到可选范围。
  return { directions: languages, componentsAvailable, componentsMissing, stylePacks: stylePackIds, transitionBlocks: transitionBlockIds.map(id => `transition:${id}`), evaTemplates: evaTemplatesAvailable };
}

export function compileVisualDirection(document: WorkflowDocument, directionId: string) {
  const { directions } = visualOptions(document);
  const direction = directions.find(item => item.id === directionId);
  const preset = stylePresets.find(item => item.id === directionId);
  if (!direction || !preset) throw Object.assign(new Error("视觉方案不存在"), { status: 404 });
  const duration = document.plan!.durationMs;
  const style = styleToSheet(preset);
  const blueprint = directionId === "blueprint";
  const base = style.colors[0].value;
  const accent = blueprint ? "#7fd0e0" : "#b9584d";
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const positions = [[.10,.10,.8,.70], [.10,.12,.8,.68], [.16,.18,.68,.58], [.12,.12,.76,.64], [.18,.2,.64,.55], [.10,.13,.8,.62]] as const;
  const shots = positions.map((position, index) => {
    const id = `s${index + 1}`;
    const boundaries = duration === 30000 ? [0,3750,7500,12500,18750,25000,30000] : positions.map((_, i) => Math.round(duration * i / positions.length)).concat(duration);
    const startMs = boundaries[index], endMs = boundaries[index + 1];
    const line = document.script[Math.min(document.script.length - 1, Math.floor(index * document.script.length / positions.length))];
    const fromLine = Math.floor(index * document.script.length / positions.length);
    const toLine = Math.max(fromLine + 1, Math.floor((index + 1) * document.script.length / positions.length));
    const hitMs = index === 2 && duration === 30000 ? 1875 : Math.round((endMs - startMs) / 3);
    const layers: SceneLayer[] = [{id:"backdrop",kind:"background",content:"",box:box(0,0,1,1),graphic:{type:"rect",fill:base,texture:blueprint?"grid":"dots"}}];
    const tracks: SceneTrack[] = [];
    if (blueprint) {
      for (const [route, bend, color] of [["cape", .85, "#dbe9f5"], ["canal", .46, accent]] as const) {
        layers.push({id:route,kind:"subject",content:"",box:box(position[0], position[1], position[2], position[3]),graphic:{type:"polyline",stroke:color,strokeWidth:14,points:[{x:.08,y:.22},{x:.38,y:bend},{x:.68,y:bend},{x:.92,y:.22}]}});
        tracks.push({layerId:route,keyframes:[{atMs:route==="cape"?0:hitMs,props:{strokeProgress:0}},{atMs:route==="cape"?hitMs:Math.min(endMs-startMs-1,hitMs+900),props:{strokeProgress:1}}]});
      }
    } else {
      layers.push({id:"cut",kind:"subject",content:"",box:box(.42,.17,.16,.57),graphic:{type:"rect",fill:accent}});
      for (const [side, x, shift] of [["left", .18, -95], ["right", .49, 95]] as const) {
        layers.push({id:side,kind:"subject",content:"",box:box(x,position[1],.33,.57),graphic:{type:"path",fill:"#251f34",points:[{x:.05,y:.1},{x:.95,y:.05},{x:.88,y:.58},{x:.96,y:.9},{x:.12,y:.96}]}});
        tracks.push({layerId:side,keyframes:[{atMs:0,props:{x:0}},{atMs:hitMs,props:{x:0}},{atMs:Math.min(endMs-startMs-1,hitMs+650),props:{x:shift}}]});
      }
    }
    layers.push({id:"caption",kind:"annotation",content:line.onScreen || line.narration,box:box(.1,.79,.8,.15)});
    return shot.parse({id,lineIds:document.script.slice(fromLine,toLine).map(item=>item.id),startMs,endMs,visual:`${direction.subject} · ${direction.action}`,recipe:"diagram-trace",data:{},
      sceneSpec:{sceneId:id,componentId:"titleCard",componentVersion:componentLibrary.titleCard,startMs,endMs,styleAnchorId:style.id,
        capabilityGap:{wanted:blueprint?"真实地图与船只沿路线推进":"纸材质与柔阴影",available:blueprint?"折线描边与网格":"平面多边形与点纹",fallback:blueprint?"使用非比例航线示意，省略船只运动":"用剪影分离表现水道，省略纸纤维与柔阴影"},
        layers,tracks,cues:[{type:"hit",atMs:hitMs,label:"切口对齐点", ...(index === 2 && duration === 30000 && document.plan?.bpm === 96 ? { snapTo: "beat" } : {})}]}});
  });
  return { direction, style, shots };
}
