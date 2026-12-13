<template>
  <el-dialog
    v-model="visible"
    class="updateBox"
    width="min(620px, calc(100vw - 32px))"
    alignCenter
    appendToBody
    destroyOnClose
    :showClose="false"
    :closeOnClickModal="false"
    @opened="emit('opened')"
    @close="emit('close')">
    <template #header="{ titleId, close }">
      <div class="updateHeader">
        <div class="versionInfo">
          <h2 :id="titleId" class="updateTitle">Lumo <span class="versionNumber">v{{ version }}</span></h2>
          <div class="buildInfo"><span class="buildLabel">构建代码</span><code>{{ buildCode }}</code>
            <span v-if="releaseDateText" class="buildLabel releaseDate">发布日期 {{ releaseDateText }}</span>
          </div>
        </div>
        <button class="closeButton" type="button" aria-label="关闭更新说明" @click="close">
          <icon-x :size="20" aria-hidden="true" />
        </button>
      </div>
    </template>

    <div class="updateBody">
      <div class="artworkSection">
        <!-- task-66：封面改为「抽象光感」——深色底 + 品牌橙的柔和光晕与一束光带（纯 SVG，无位图）。 -->
        <svg class="buildArtwork" viewBox="0 0 600 200" role="img" :aria-label="`Lumo 更新封面，构建 ${buildCode}`">
          <defs>
            <linearGradient id="coverBase" x1="0" y1="0" x2="1" y2="1">
              <stop class="coverBaseFrom" offset="0" />
              <stop class="coverBaseTo" offset="1" />
            </linearGradient>
            <radialGradient id="coverGlow" :cx="coverDesign.glowX" cy="78" r="235" gradientUnits="userSpaceOnUse">
              <stop class="coverGlowCore" offset="0" />
              <stop class="coverGlowMid" offset="0.52" />
              <stop class="coverGlowEdge" offset="1" />
            </radialGradient>
            <radialGradient id="coverGlowSoft" cx="150" cy="150" r="180" gradientUnits="userSpaceOnUse">
              <stop class="coverGlowMid" offset="0" />
              <stop class="coverGlowEdge" offset="1" />
            </radialGradient>
            <linearGradient id="coverBeam" x1="0" y1="0" x2="1" y2="0">
              <stop class="coverBeamEdge" offset="0" />
              <stop class="coverBeamCore" offset="0.5" />
              <stop class="coverBeamEdge" offset="1" />
            </linearGradient>
            <radialGradient id="coverVignette" cx="0.52" cy="0.46" r="0.72">
              <stop class="coverVignetteInner" offset="0" />
              <stop class="coverVignetteOuter" offset="1" />
            </radialGradient>
            <filter id="coverBlur" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="26" />
            </filter>
            <filter id="coverBeamBlur" x="-30%" y="-60%" width="160%" height="220%">
              <feGaussianBlur stdDeviation="11" />
            </filter>
            <filter id="coverGrain" x="0" y="0" width="100%" height="100%">
              <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" result="noise" />
              <feColorMatrix in="noise" type="saturate" values="0" />
              <feComponentTransfer><feFuncA type="linear" slope="0.16" /></feComponentTransfer>
            </filter>
          </defs>
          <rect width="600" height="200" fill="url(#coverBase)" />
          <rect width="600" height="200" fill="url(#coverGlowSoft)" />
          <!-- 主光晕：位置按 buildCode 轻微偏移，构图稳定 -->
          <ellipse :cx="coverDesign.glowX" cy="82" rx="250" ry="150" fill="url(#coverGlow)" filter="url(#coverBlur)" />
          <!-- 一束斜向光带，角度按 buildCode 在 -9°~-3° 间微调 -->
          <g :transform="`rotate(${coverDesign.beamAngle} 300 100)`">
            <rect x="-80" y="84" width="760" height="30" rx="15" fill="url(#coverBeam)" filter="url(#coverBeamBlur)" />
          </g>
          <circle class="coverSpark" :cx="coverDesign.glowX + 64" cy="60" r="2.8" />
          <circle class="coverSparkDim" :cx="coverDesign.glowX - 92" cy="116" r="1.5" />
          <rect width="600" height="200" fill="url(#coverVignette)" />
          <rect class="coverGrain" width="600" height="200" filter="url(#coverGrain)" />
        </svg>
      </div>

      <section class="releaseSection" aria-label="更新内容">
        <h3 class="releaseTitle">更新内容</h3>
        <div class="releaseContent" tabindex="0" role="region" aria-label="Markdown 更新说明">
          <messageMarkdown v-if="markdown.trim()" :content="markdown" />
        </div>
      </section>
    </div>

    <template #footer>
      <el-button class="confirmButton" type="primary" @click="visible = false">开始使用<icon-arrow-right :size="16" aria-hidden="true" /></el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import updateNotes from "./updateBox.md?raw";

const visible = defineModel<boolean>({ default: false });
const emit = defineEmits<{ opened: []; close: [] }>();
const { version, buildCode, markdown = updateNotes, releaseDate } = defineProps<{ version: string; buildCode: string; markdown?: string; releaseDate?: string }>();
// ACT(task-65)：构建日期由构建脚本注入（import.meta.env.buildDate），本地开发没有则为空、不显示。
const releaseDateText = computed(() => {
  const raw = (releaseDate ?? (import.meta.env as { buildDate?: string }).buildDate ?? "").trim();
  if (!raw) return "";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
});
const messageMarkdown = defineAsyncComponent(() => import("./messageMarkdown.vue"));

// task-66：封面「抽象光感」。构建码只驱动两个极轻微参数（光晕水平位置、光带角度），
// 同一构建稳定、不同构建略有差异，但不改变构图（ACT: 不作为完整性校验）。
const coverDesign = computed(() => {
  let seed = 2166136261;
  for (const character of buildCode) seed = Math.imul(seed ^ character.codePointAt(0)!, 16777619) >>> 0;
  const phase = (seed % 1000) / 1000;
  return {
    glowX: Math.round(210 + phase * 180),
    beamAngle: Math.round(-9 + ((seed >>> 13) % 7)),
  };
});
</script>

<style lang="scss">
.el-dialog.updateBox {
  --el-dialog-padding-primary: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--ui-radius-large);
  background: var(--el-bg-color-overlay);
  box-shadow: 0 24px 80px #0003;

  .el-dialog__header {
    margin: 0;
    padding: 24px 26px 22px;

    .updateHeader {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;

      .versionInfo {
        min-width: 0;

        .updateTitle {
          display: flex;
          align-items: baseline;
          flex-wrap: wrap;
          gap: 10px;
          margin: 0;
          color: var(--el-text-color-primary);
          font-size: var(--fs-title);
          line-height: 1.4;
          font-weight: 600;
          letter-spacing: -0.4px;

          .versionNumber { color: var(--el-text-color-regular); font-weight: 400; overflow-wrap: anywhere; }
        }

        .buildInfo {
          display: flex;
          align-items: baseline;
          flex-wrap: wrap;
          gap: 6px 10px;
          margin-top: 7px;
          font-size: var(--fs-caption-2);
          line-height: 1.6;

          .buildLabel { color: var(--el-text-color-secondary); }
          code { color: var(--el-text-color-secondary); font-family: ui-monospace, "Cascadia Code", Consolas, monospace; overflow-wrap: anywhere; }
        }
      }

      .closeButton {
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: 30px;
        height: 30px;
        padding: 0;
        border: 0;
        border-radius: var(--ui-radius-small);
        color: var(--el-text-color-secondary);
        background: transparent;
        cursor: pointer;

        &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      }
    }
  }

  .el-dialog__body {
    padding: 0;

    .updateBody {
      max-height: 60vh;
      overflow: auto;
      overscroll-behavior: contain;

      .artworkSection {
        padding: 0 26px;

        .buildArtwork {
          display: block;
          width: 100%;
          height: auto;
          overflow: hidden;
          // 与弹窗外框同一套圆角（需求：圆角与弹窗一致）
          border-radius: var(--ui-radius-large);
          // 浅色主题里作为一块「深色艺术画」与白色弹窗形成对比，细边框收边。
          border: 1px solid color-mix(in srgb, var(--el-border-color) 65%, transparent);
          background: #1b1510;

          .coverBaseFrom { stop-color: #241a12; }
          .coverBaseTo { stop-color: #4a2c11; }
          .coverGlowCore { stop-color: #ffa630; stop-opacity: .46; }
          .coverGlowMid { stop-color: #e88a0d; stop-opacity: .17; }
          .coverGlowEdge { stop-color: #ffa630; stop-opacity: 0; }
          .coverBeamEdge { stop-color: #ffa630; stop-opacity: 0; }
          .coverBeamCore { stop-color: #ffe0b0; stop-opacity: .4; }
          .coverSpark { fill: #fff4e2; opacity: .9; }
          .coverSparkDim { fill: #ffd39a; opacity: .65; }
          .coverVignetteInner { stop-color: #120e0a; stop-opacity: 0; }
          .coverVignetteOuter { stop-color: #120e0a; stop-opacity: .5; }
          .coverGrain { opacity: .3; }

          // 深色主题：底更深、光更亮，避免在深色弹窗里糊成一块。
          html.dark & {
            background: #0d0b09;
            border-color: color-mix(in srgb, var(--el-border-color) 90%, transparent);

            .coverBaseFrom { stop-color: #0c0a08; }
            .coverBaseTo { stop-color: #2a1a0c; }
            .coverGlowCore { stop-color: #ffa630; stop-opacity: .6; }
            .coverGlowMid { stop-color: #e88a0d; stop-opacity: .24; }
            .coverBeamCore { stop-color: #ffdca6; stop-opacity: .46; }
            .coverVignetteOuter { stop-color: #070605; stop-opacity: .62; }
            .coverGrain { opacity: .42; }
          }
        }
      }

      .releaseSection {
        .releaseTitle {
          margin: 0;
          padding: 26px 26px 12px;
          color: var(--el-text-color-primary);
          font-size: var(--fs-body);
          font-weight: 600;
        }

        .releaseContent {
          min-height: 130px;
          padding: 0 26px 16px;
          color: var(--el-text-color-regular);
          font-size: var(--fs-body-sm);
          line-height: 1.8;

          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }

          .messageMarkdown {
            h1, h2, h3, h4 { font-size: var(--fs-body); line-height: 1.7; }
            p, ul, ol { margin-top: 8px; margin-bottom: 8px; }
            ul, ol {
              li {
                padding: 3px 0 3px 2px;

                p { margin: 0; }
              }
            }
            a { overflow-wrap: anywhere; }
            img { max-width: 100%; }
          }
        }
      }
    }
  }

  .el-dialog__footer {
    padding: 18px 26px 24px;

    .confirmButton {
      height: 36px;
      padding: 0 18px;
      font-weight: 500;

      svg { margin-left: 12px; }
    }
  }

  @media (max-width: 480px) {
    .el-dialog__header { padding: 20px 20px 18px; }
    .el-dialog__body .updateBody {
      .artworkSection { padding: 0 20px; }
      .releaseSection {
        .releaseTitle { padding: 20px 20px 10px; }
        .releaseContent { padding: 0 20px 12px; }
      }
    }
    .el-dialog__footer { padding: 16px 20px 20px; }
  }
}
</style>
