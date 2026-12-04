/// <reference lib="dom" />

import { z } from "zod";

export const lyricStorySceneSchema = z.strictObject({
  setting: z.enum(["city", "forest", "shore", "room", "station", "mountains"]),
  shot: z.enum(["wide", "medium", "close"]),
  action: z.enum(["walk", "run", "reach", "release", "wait", "turn"]),
  prop: z.enum(["lantern", "letter", "umbrella", "flower", "bird"]).optional(),
  mood: z.enum(["dawn", "day", "dusk", "night"]).optional(),
  direction: z.enum(["left", "right"]).optional(),
});

export type LyricStoryScene = z.infer<typeof lyricStorySceneSchema>;

// 画风取自已归档的风格库（assets/video-styles）。这里只保留 Canvas 能复现的部分：
// 主色、纹理、线条和字幕样式，因此同一套故事可以换媒介而不改剧情。
export const storyMedia = {
  pixel: { label: "像素叙事", coat: "#559f86", scarf: "#ffd764", ink: "#162135", texture: "scanline", pixelate: true, caption: ["#0d1520e6", "#fff8ea"] },
  paper: { label: "纸偶剧场", coat: "#b85139", scarf: "#f9c971", ink: "#39282c", texture: "grain", pixelate: false, caption: ["#f6e7cfee", "#3a2119"] },
  editorial: { label: "杂志排印", coat: "#e7bb6d", scarf: "#ef7657", ink: "#232d38", texture: "grain", pixelate: false, caption: ["#f7f4eeea", "#15181c"] },
  neon: { label: "霓虹光轨", coat: "#5853ba", scarf: "#79e7d5", ink: "#242346", texture: "glow", pixelate: false, caption: ["#070b18dd", "#d9fbff"] },
  "swiss-editorial": { label: "瑞士编辑", coat: "#e0552f", scarf: "#f2efe8", ink: "#141821", texture: "grid", pixelate: false, caption: ["#f7f4eeea", "#141821"] },
  "risograph-print": { label: "孔版印刷", coat: "#e85f52", scarf: "#2f6fb2", ink: "#221f2b", texture: "halftone", pixelate: false, caption: ["#f2e8d8ee", "#2a2530"] },
  "editorial-collage": { label: "杂志拼贴", coat: "#c46a4a", scarf: "#e6c98a", ink: "#2b2723", texture: "grain", pixelate: false, caption: ["#efe6d6ee", "#2b2723"] },
  "one-line": { label: "一笔线描", coat: "#4a5a6a", scarf: "#a8bcc9", ink: "#1b232b", texture: "none", pixelate: false, caption: ["#ffffffef", "#1b232b"] },
  "comic-pop": { label: "漫画分格", coat: "#d24b4b", scarf: "#f4c542", ink: "#141414", texture: "halftone", pixelate: false, caption: ["#fffdf5ee", "#141414"] },
  "crayon-storybook": { label: "蜡笔绘本", coat: "#7d9b6a", scarf: "#f0c7a1", ink: "#4a3b34", texture: "grain", pixelate: false, caption: ["#fbf3e6ee", "#4a3b34"] },
  "cinematic-title": { label: "电影片头", coat: "#8a6a4f", scarf: "#d9b98f", ink: "#12100e", texture: "grain", pixelate: false, caption: ["#000000cc", "#f3e9d8"] },
  blueprint: { label: "蓝图", coat: "#6fa8d6", scarf: "#cfe6f5", ink: "#0d2138", texture: "grid", pixelate: false, caption: ["#0b2138ee", "#dceaf7"] },
} as const;
export type StoryStyle = keyof typeof storyMedia;
export const storyStyleIds = Object.keys(storyMedia) as StoryStyle[];

// 在 Chromium 内运行。镜头时间完全由帧位指定，不读取系统时钟或上一次人物姿势。
function installStoryRenderer(style: StoryStyle, skin: (typeof storyMedia)[StoryStyle]) {
  const picture = document.querySelector<HTMLCanvasElement>("#picture")!;
  const captions = document.querySelector<HTMLElement>("#captions")!;
  const context = picture.getContext("2d", { alpha: false })!;
  const landscape = document.createElement("canvas");
  landscape.width = 1200;
  landscape.height = 675;
  const scenery = landscape.getContext("2d", { alpha: false })!;
  let pen = context;
  let painted = "";
  const palettes = {
    dawn: ["#6b758e", "#f4bb9a", "#657c89", "#334e60", "#253c43", "#ffe0a6"],
    day: ["#3f8292", "#d1e2ad", "#669c8e", "#386d67", "#244d4a", "#fff0ba"],
    dusk: ["#292e54", "#d08278", "#66556e", "#403952", "#27263d", "#ffd093"],
    night: ["#111931", "#435474", "#384b6b", "#2b3b57", "#1c273d", "#d3e7e8"],
  };
  const [coat, scarf, ink] = [skin.coat, skin.scarf, skin.ink];
  const floor = 502;
  const unit = 1200;
  const compass = 2 * Math.PI;

  function box(x: number, y: number, w: number, h: number, color: string) {
    pen.fillStyle = color;
    pen.fillRect(x, y, w, h);
  }

  function oval(x: number, y: number, w: number, h: number, color: string) {
    pen.beginPath();
    pen.ellipse(x, y, w, h, 0, 0, compass);
    pen.fillStyle = color;
    pen.fill();
  }

  function shape(color: string, points: number[]) {
    pen.beginPath();
    pen.moveTo(points[0], points[1]);
    for (let index = 2; index < points.length; index += 2) pen.lineTo(points[index], points[index + 1]);
    pen.closePath();
    pen.fillStyle = color;
    pen.fill();
  }

  function line(color: string, width: number, points: number[]) {
    pen.beginPath();
    pen.moveTo(points[0], points[1]);
    for (let index = 2; index < points.length; index += 2) pen.lineTo(points[index], points[index + 1]);
    pen.lineWidth = width;
    pen.lineCap = "round";
    pen.lineJoin = "round";
    pen.strokeStyle = color;
    pen.stroke();
  }

  // 程序图形的伪随机分布固定，沿用同一环境时可跨镜头保持美术连续性。
  function noise(index: number) {
    const value = Math.sin(index * 127.1 + 18.31) * 43758.5453;
    return value - Math.floor(value);
  }

  function tree(x: number, y: number, size: number, color: string) {
    shape(color, [x - size * .05, y, x + size * .05, y, x + 3, y - size * .75]);
    for (let layer = 0; layer < 3; layer++) {
      const height = size * (.67 + .16 * layer);
      const spread = size * (.27 - .047 * layer);
      shape(color, [x - spread, y - height * .5, x, y - height, x + spread, y - height * .48]);
    }
  }

  function paintSetting(setting: LyricStoryScene["setting"], mood: NonNullable<LyricStoryScene["mood"]>) {
    pen = scenery;
    const [sky, horizon, far, near, ground, light] = palettes[mood];
    const gradient = pen.createLinearGradient(0, 0, 0, 470);
    gradient.addColorStop(0, sky);
    gradient.addColorStop(1, horizon);
    pen.fillStyle = gradient;
    pen.fillRect(0, 0, unit, 675);
    if (mood === "night") {
      for (let index = 0; index < 45; index++) {
        oval(noise(index) * unit, 18 + noise(index + 60) * 240, 1.4, 1.4, "#bfceda");
      }
    } else {
      for (let index = 0; index < 10; index++) {
        const x = noise(index + 22) * unit;
        const y = 30 + noise(index + 32) * 155;
        oval(x, y, 40 + noise(index + 42) * 110, 3 + noise(index + 52) * 6, "#ffe2c249");
      }
    }
    oval(846, mood === "dusk" ? 240 : 142, 63, 63, `${light}24`);
    oval(846, mood === "dusk" ? 240 : 142, 45, 45, light);
    if (setting === "city" || setting === "station") {
      for (let index = 0; index < 24; index++) {
        const x = index * 52;
        const y = 240 + noise(index + 88) * 134;
        box(x, y, 32 + noise(index + 56) * 28, 490 - y, index % 3 ? far : near);
        if (index % 4 === 0) line(near, 2, [x + 16, y, x + 16, y - 17]);
        for (let row = 0; row < (403 - y) / 13; row++) {
          for (let column = 0; column < 2; column++) {
            if (noise(index * 21 + row * 2 + column) > .45) box(x + 8 + column * 13, y + 9 + row * 13, 5, 7, `${light}90`);
          }
        }
      }
    } else if (setting !== "room") {
      shape(far, [0, 365, 109, 302, 223, 341, 392, 222, 515, 329, 675, 261, 789, 329, 972, 197, 1200, 316, 1200, 508, 0, 508]);
      if (setting === "mountains") {
        shape(light, [318, 274, 392, 222, 454, 278, 418, 267, 390, 278, 374, 249]);
        shape(light, [893, 256, 972, 197, 1040, 233, 998, 236, 987, 222, 954, 236]);
      }
      shape(near, [0, 427, 185, 348, 330, 402, 489, 365, 674, 416, 819, 353, 980, 375, 1200, 347, 1200, 513, 0, 513]);
    }

    if (setting === "shore") {
      box(0, 395, unit, 140, far);
      for (let index = 0; index < 58; index++) {
        const y = 397 + noise(index + 15) * 121;
        box(noise(index + 28) * unit, y, 15 + noise(index + 3) * 102, 1 + (y - 397) / 64, `${light}77`);
      }
      shape(ground, [0, 472, 160, 494, 318, 477, 481, 501, 681, 481, 867, 473, 1029, 489, 1200, 468, 1200, 675, 0, 675]);
      line(`${light}bb`, 3, [0, 468, 160, 490, 318, 473, 481, 497, 681, 477, 867, 469, 1029, 485, 1200, 464]);
    } else {
      box(0, 470, unit, 205, ground);
    }

    if (setting === "forest" || setting === "mountains") {
      for (let index = 0; index < (setting === "forest" ? 24 : 10); index++) {
        const x = noise(index + 300) * unit;
        const y = 418 + noise(index + 250) * 70;
        const size = 80 + noise(index + 350) * (setting === "forest" ? 210 : 62);
        tree(x, y, size, index % 3 ? near : ground);
      }
    } else if (setting === "city") {
      for (const x of [120, 455, 1040]) {
        line(ground, 9, [x, 474, x, 338, x + 19, 325, x + 39, 325]);
        oval(x + 39, 330, 32, 25, `${light}35`);
        oval(x + 39, 328, 11, 4, light);
      }
      line(horizon, 2, [0, 473, 1200, 473]);
    } else if (setting === "station") {
      box(0, 292, unit, 144, far);
      box(0, 363, unit, 11, horizon);
      for (let index = 0; index < 9; index++) box(25 + index * 152, 307, 113, 41, near);
      shape(ground, [0, 201, 1200, 247, 1200, 271, 0, 236]);
      for (const x of [113, 545, 1089]) box(x, 231, 11, 252, ground);
      line(light, 3, [0, 470, 1200, 470]);
      line(far, 6, [0, 521, 1200, 521]);
      line(far, 6, [0, 551, 1200, 551]);
    } else if (setting === "room") {
      box(0, 0, 640, 473, near);
      box(1035, 0, 165, 473, near);
      box(640, 0, 395, 61, near);
      box(640, 361, 395, 118, near);
      for (const x of [630, 832, 1030]) box(x, 60, 10, 312, ground);
      for (const y of [58, 190, 358]) box(630, y, 415, 10, ground);
      shape(`${light}32`, [641, 460, 1043, 460, 1175, 675, 753, 675]);
      box(114, 352, 193, 18, far);
      box(130, 367, 12, 117, far);
      box(278, 367, 12, 117, far);
      shape(light, [177, 351, 226, 351, 216, 325, 187, 325]);
      for (let index = 0; index < 5; index++) {
        line(ground, 3, [201, 331, 176 + index * 12, 290 - noise(index + 10) * 38]);
        oval(176 + index * 12, 290 - noise(index + 10) * 38, 6, 5, horizon);
      }
    }
    for (let index = 0; index < 160; index++) {
      box(noise(index + 460) * unit, 480 + noise(index + 225) * 195, 1 + noise(index + 69) * 17, 1.4, `${light}38`);
    }
    if (skin.texture === "grain") {
      for (let index = 0; index < 2600; index++) {
        box(noise(index + 1000) * unit, noise(index + 4000) * 675, 1.1, 1.1, "#fff6d33e");
      }
    }
    pen = context;
  }

  function drawProp(prop: LyricStoryScene["prop"], phase: number, opened: boolean) {
    switch (prop) {
      case "lantern": {
        const glow = pen.createRadialGradient(0, 12, 2, 0, 12, 60);
        glow.addColorStop(0, "#ffc454a6");
        glow.addColorStop(1, "#ffc45400");
        pen.fillStyle = glow;
        pen.fillRect(-60, -48, 120, 120);
        line(ink, 2.5, [-7, 9, -5, -2, 5, -2, 7, 9]);
        box(-11, 8, 22, 28, ink);
        box(-8, 12, 16, 20, "#ffca71");
        box(-2, 12, 3, 20, "#955d37");
        break;
      }
      case "letter":
        shape("#fff2d4", [-15, -6, 15, -6, 15, 14, -15, 14]);
        line("#aa7861", 1.2, [-15, -6, 0, 4, 15, -6]);
        if (opened) shape("#f9d9a5", [-14, -5, 0, -24, 14, -5]);
        oval(0, 5, 3.3, 3.3, "#b95142");
        break;
      case "umbrella":
        line(ink, 4, [0, 5, 0, -65]);
        pen.beginPath();
        pen.moveTo(-46, -63);
        pen.quadraticCurveTo(-25, -102, 0, -96);
        pen.quadraticCurveTo(26, -102, 46, -63);
        pen.quadraticCurveTo(22, -68, 0, -61);
        pen.quadraticCurveTo(-22, -68, -46, -63);
        pen.fillStyle = scarf;
        pen.fill();
        line(ink, 1.6, [0, -96, -14, -77, -17, -64]);
        line(ink, 1.6, [0, -96, 14, -77, 17, -64]);
        break;
      case "flower":
        line("#639d7a", 3.5, [0, 11, 3, -15, 12, -28]);
        shape("#73ab82", [3, -11, -12, -22, -2, -22, 4, -16]);
        for (let petal = 0; petal < 5; petal++) {
          const angle = petal / 5 * compass;
          oval(12 + Math.cos(angle) * 7, -29 + Math.sin(angle) * 7, 5, 5, "#ee907a");
        }
        oval(12, -29, 4.5, 4.5, "#ffdb88");
        break;
      case "bird": {
        const lift = Math.sin(phase * 12 * compass) * 12;
        oval(0, -5, 14, 7, "#f8e4bd");
        oval(10, -9, 6.5, 6.5, "#f8e4bd");
        shape(scarf, [15, -11, 22, -8, 15, -6]);
        shape("#cbab93", [-5, -5, -18, -20 - lift, 1, -14 - lift, 6, -7]);
        oval(12, -10, 1.6, 1.6, ink);
        break;
      }
    }
  }

  function paintActor(scene: LyricStoryScene, phase: number, seconds: number, x: number, face: number) {
    const { action, prop } = scene;
    const running = action === "run";
    const moving = action === "walk" || running;
    const gait = moving ? Math.sin(seconds * compass * (running ? 1.85 : 1.16)) : 0;
    const bob = (moving ? Math.abs(gait) * (running ? 17 : 6) : Math.sin(seconds * compass * .43) * 2);
    const handUp = action === "reach" ? Math.sin(phase * Math.PI * .84) : action === "release" ? Math.min(1, phase * 3) : 0;
    const released = action === "release" ? Math.max(0, (phase - 1 / 3) * 1.5) : 0;
    // 偶合点使用同一姿势坐标，道具脱手后改为独立轨迹。
    const handX = 27 + (moving ? gait * 15 : handUp * 31);
    const handY = -96 - handUp * 79;
    const skin = "#db9b76";
    oval(x, floor + 4, 47 + bob * .35, 8, "#142c36a0");
    pen.save();
    pen.translate(x, floor - bob);
    pen.scale(face, 1);
    const stride = gait * (running ? 43 : 23);
    for (const side of [-1, 1]) {
      const footX = side * (9 + stride);
      const footY = Math.min(0, gait * side * (running ? 33 : 15));
      const pant = side === -1 ? "#424759" : ink;
      line(pant, 16, [-7 * side, -77, (footX + 12) * .58, -36 + footY * .3, footX, -6 + footY]);
      line(ink, 9, [footX, -4 + footY, footX + 15, -4 + footY]);
    }
    line(ink, 16, [-13, -131, -21, -113, -27 - gait * 12, -96]);
    shape(coat, [-24, -132, -13, -145, 11, -143, 24, -126, 27, -96, 19, -72, -28, -72, -25, -109]);
    line(`${ink}70`, 2, [10, -131, 15, -104, 14, -77]);
    line(`${ink}70`, 2, [-16, -94, -5, -95]);
    box(10, -119, 3, 3, scarf);
    box(12, -103, 3, 3, scarf);
    oval(0, -161, 23, 26, ink);
    oval(7, -154, 17, 21, skin);
    shape(ink, [-22, -163, -20, -175, -8, -186, 9, -186, 22, -178, 24, -165, 12, -171, 4, -164, -3, -165, -4, -149, -17, -143]);
    shape(skin, [19, -156, 27, -149, 18, -147]);
    oval(14, -158, 2.3, 2.5, ink);
    line(scarf, 11, [-15, -140, 17, -137]);
    const trail = Math.sin(seconds * 5) * 3 + gait * 6;
    shape(scarf, [-13, -140, -34, -136 + trail, -54, -146 + trail * 2, -43, -129 + trail * 2, -25, -125 + trail, -11, -131]);
    line(coat, 15, [12, -126, 23 + handUp * 12, -107 - handUp * 14, handX, handY]);
    oval(handX, handY, 6.5, 6, skin);

    if (prop) {
      pen.save();
      const ascending = prop === "lantern" || prop === "bird" || prop === "umbrella";
      const lift = ascending ? -120 * released : 85 * released ** 2 - 44 * released;
      pen.translate(handX + 125 * released, handY + lift);
      pen.rotate(prop === "umbrella" && !released ? -.12 : released * .55 + gait * .13);
      drawProp(prop, released || seconds * .14, handUp > .5);
      pen.restore();
    }
    pen.restore();
  }

  // 媒介纹理：同一故事换画风时，靠这里的纹理、线条和字幕换掉质感。
  // 纹理只随画风和时段变化，因此按 (画风, 时段) 预渲染一次再整层贴回，避免逐帧重画。
  const textureLayers = new Map<string, HTMLCanvasElement>();
  function textureLayer(mood: NonNullable<LyricStoryScene["mood"]>) {
    const key = `${style}|${mood}`;
    const cached = textureLayers.get(key);
    if (cached) return cached;
    const layer = document.createElement("canvas");
    layer.width = unit;
    layer.height = 675;
    const previous = pen;
    pen = layer.getContext("2d")!;
    const light = palettes[mood][5];
    if (skin.texture === "scanline") {
      for (let y = 0; y < 675; y += 3) box(0, y, unit, 1, "#00000024");
    } else if (skin.texture === "halftone") {
      for (let y = 0; y < 675; y += 7) {
        for (let x = (y / 7) % 2 ? 3.5 : 0; x < unit; x += 7) box(x, y, 1.4, 1.4, `${ink}1f`);
      }
    } else if (skin.texture === "grid") {
      for (let x = 0; x <= unit; x += 60) box(x, 0, .8, 675, `${ink}26`);
      for (let y = 0; y <= 675; y += 60) box(0, y, unit, .8, `${ink}26`);
    } else if (skin.texture === "glow") {
      const glow = pen.createRadialGradient(600, 300, 40, 600, 300, 760);
      glow.addColorStop(0, `${light}00`);
      glow.addColorStop(1, `${light}2e`);
      pen.fillStyle = glow;
      pen.fillRect(0, 0, unit, 675);
    }
    pen = previous;
    textureLayers.set(key, layer);
    return layer;
  }

  function renderStory(scene: LyricStoryScene, phase: number, seconds: number, text: string) {
    const mood = scene.mood ?? "dusk";
    const key = `${scene.setting}:${mood}`;
    if (key !== painted) {
      paintSetting(scene.setting, mood);
      painted = key;
    }
    const direction = scene.direction === "left" ? -1 : 1;
    const travel = scene.action === "run" ? 580 : scene.action === "walk" ? 368 : 0;
    const side = scene.action === "release" && scene.prop ? -direction * 80 : -direction * 34;
    const actorX = 600 + side + direction * (phase - .5) * travel;
    const face = scene.action === "turn" ? direction * Math.cos(phase * Math.PI) : direction;
    const zoom = { wide: 1, medium: 1.64, close: 2.75 }[scene.shot] + phase * .055;
    const centerX = Math.min(1200 - 600 / zoom, Math.max(600 / zoom, 600 + (actorX - 600) * .87));
    const lift = scene.action === "release" && (scene.prop === "bird" || scene.prop === "lantern" || scene.prop === "umbrella")
      ? Math.max(0, (phase - 1 / 3) * 1.5) : 0;
    const centerY = scene.shot === "close" ? 362 - lift * 90 : scene.shot === "medium" ? 393 - lift * 42 : 337.5;
    pen.save();
    pen.setTransform(picture.width / unit, 0, 0, picture.height / 675, 0, 0);
    pen.imageSmoothingEnabled = !skin.pixelate;
    box(0, 0, unit, 675, palettes[mood][4]);
    pen.translate(600, 337.5);
    pen.scale(zoom, zoom);
    pen.translate(-centerX, -centerY);
    pen.drawImage(landscape, 0, 0);
    paintActor(scene, phase, seconds, actorX, Math.abs(face) < .10 ? .10 * direction : face);
    if (scene.setting === "forest" || scene.setting === "mountains") {
      tree(54, 622, 310, palettes[mood][4]);
      tree(1165, 629, 282, palettes[mood][4]);
    }
    pen.drawImage(textureLayer(scene.mood ?? "day"), 0, 0);
    pen.restore();
    if (captions.textContent !== text) captions.textContent = text;
  }

  Object.assign(window, { renderStory });
}

export function storyMarkup(width: number, height: number, style: StoryStyle) {
  const skin = storyMedia[style] ?? storyMedia.pixel;
  const scale = skin.pixelate ? 3 : 1;
  const [captionBackground, captionColor] = skin.caption;
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #151d28; }
    #picture { display: block; width: 100%; height: 100%; image-rendering: ${skin.pixelate ? "pixelated" : "auto"}; }
    #captions { position: absolute; bottom: 5.5%; left: 50%; transform: translateX(-50%); max-width: 82%;
      box-sizing: border-box; width: max-content; padding: .27em .65em; max-height: 24%; overflow: hidden; border-radius: .26em;
      background: ${captionBackground}; color: ${captionColor}; font: 550 clamp(16px, 3.7vh, 48px)/1.32 system-ui, sans-serif;
      text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; }
    #captions:empty { display: none; }
    </style></head><body><canvas id="picture" width="${Math.max(1, Math.round(width / scale))}" height="${Math.max(1, Math.round(height / scale))}"></canvas><div id="captions"></div>
    <script>(${installStoryRenderer.toString()})(${JSON.stringify(style)}, ${JSON.stringify(skin)});</script></body></html>`;
}
