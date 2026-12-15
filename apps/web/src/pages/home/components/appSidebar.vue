<template>
  <aside id="workspaceSidebar" class="appSidebar" aria-label="工作区侧栏">
    <div class="sidebarHeader">
      <div class="sidebarBrand">
        <lumoLogo class="sidebarLogo" alt="Lumo" />
      </div>
      <!-- tfoadm47：收起按钮与 logo 同一行，靠该行最右侧；透明底，hover 才显示底色，24px。 -->
      <button class="sidebarCollapse" type="button" :aria-label="translate('收起侧栏')" :title="translate('收起侧栏')"
        aria-controls="workspaceSidebar" :aria-expanded="true" @click="emit('toggle')">
        <icon-layout-sidebar-left-collapse :size="16" aria-hidden="true" />
      </button>
    </div>
    <el-button class="sidebarCreate" type="primary" :aria-label="translate('新建项目')" :title="translate('新建项目')" :disabled="disabled" @click="emit('create')">
      <icon-plus :size="18" aria-hidden="true" />
      <span class="sidebarCreateLabel">{{ translate('新建项目') }}</span>
    </el-button>
    <nav class="sidebarNav" aria-label="主导航" :inert="disabled">
      <button class="sidebarItem" :class="{ active: activeSection === 'skills' }" type="button" :aria-current="activeSection === 'skills' ? 'page' : undefined" :aria-label="translate('应用市场')" :title="translate('应用市场')" @click="emit('section', 'skills')">
        <icon-apps :size="18" aria-hidden="true" />
        <span class="sidebarText">{{ translate('应用市场') }}</span>
      </button>
      <button class="sidebarItem" :class="{ active: activeSection === 'styles' }" type="button" :aria-current="activeSection === 'styles' ? 'page' : undefined" :aria-label="translate('动效风格')" :title="translate('动效风格')" @click="emit('section', 'styles')">
        <icon-sparkles :size="18" aria-hidden="true" />
        <span class="sidebarText">{{ translate('动效风格') }}</span>
      </button>
      <button v-if="currentUser?.role !== 'user'" class="sidebarItem" :class="{ active: activeSection === 'assets' }" type="button" :aria-current="activeSection === 'assets' ? 'page' : undefined" :aria-label="translate('资产')" :title="translate('资产')" @click="emit('section', 'assets')">
        <icon-library-photo :size="18" aria-hidden="true" />
        <span class="sidebarText">{{ translate('资产') }}</span>
      </button>
    </nav>
    <workspaceTree class="sidebarTree" :disabled="disabled" @openProject="project => emit('openProject', project)" @openChat="(project, file, mode) => emit('openChat', project, file, mode)" @createProject="emit('createProject')" @createChat="project => emit('createChat', project)" />
    <div class="sidebarFooter">
      <homeAccount :collapsed="false" @openSettings="(panelId?: string) => emit('settings', panelId)" @openAccount="emit('account')" @openUpdate="emit('update')" />
    </div>
  </aside>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";
import { IconApps, IconLayoutSidebarLeftCollapse, IconLibraryPhoto, IconPlus, IconSparkles } from "@tabler/icons-vue";
import lumoLogo from "@/components/lumoLogo.vue";
import { currentUser } from "@/stores/multiTenant";
import type { Project, ProjectMode } from "@/stores/workspace";
import workspaceTree from "./workspaceTree.vue";
import homeAccount from "../homeAccount.vue";

const { disabled = false, activeSection } = defineProps<{ disabled?: boolean; activeSection?: string }>();
const emit = defineEmits<{
  create: [];
  toggle: [];
  section: [value: string];
  openProject: [project: Project];
  openChat: [project: Project, file: string, mode?: ProjectMode];
  createProject: [];
  createChat: [project: Project];
  settings: [panelId?: string];
  account: [];
  update: [];
}>();
</script>

<style scoped lang="scss">
.appSidebar {
  position: relative;
  display: flex;
  flex: 0 0 var(--sidebarWidth);
  flex-direction: column;
  width: var(--sidebarWidth);
  min-width: 0;
  height: 100dvh;
  // task-75：侧栏顶行与工作区标题行同一基线（红绿灯行之后），背景仍从 y=0 铺满。
  padding: var(--workspaceHeaderOffset, 0px) 12px 16px;
  // task-48：整栏不滚（原来 overflow-y:auto 会把底部账号块顶出视口）；
  // 顶部/底部固定，只有中间工作区列表滚动。
  overflow: hidden;
  background: color-mix(in srgb, var(--el-fill-color) 55%, var(--el-bg-color));
  border-inline-end: 1px solid var(--el-border-color-lighter);

  .sidebarHeader {
    position: relative;
    display: flex;
    flex-shrink: 0;
    gap: 8px;
    align-items: center;
    height: 32px;
    margin-bottom: 20px;
    // ACT(task-95)：顶行与工作区标题同一行（y=0），左侧必须让开 macOS 红绿灯（12→78 + 4）。
    padding: 0 8px;
    padding-inline-start: max(8px, var(--trafficLightInset, 0px));

    .sidebarBrand {
      display: flex;
      flex: 1;
      gap: 9px;
      align-items: center;
      min-width: 0;
      overflow: hidden;
      transition: gap .18s ease;

      // ACT: logo.svg 是 2.65:1 的横版字标，按原比例给框，避免被压成方形。
      .sidebarLogo {
        flex-shrink: 0;
        width: 80px;
        height: 30px;
        transition: opacity .18s ease;
      }
    }

    .sidebarCollapse {
      display: grid;
      flex-shrink: 0;
      place-items: center;
      width: 24px;
      height: 24px;
      padding: 0;
      color: var(--el-text-color-secondary);
      background: transparent;
      border: 0;
      border-radius: var(--radius-md);
      cursor: pointer;

      &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
    }
  }

  .sidebarCreate {
    flex-shrink: 0;
    width: 100%;
    min-height: 38px;
    margin-bottom: 18px;
    border-radius: var(--radius-lg);

    .sidebarCreateLabel { margin-inline-start: 6px; }
  }

  .sidebarNav {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    gap: 2px;
  }

  .sidebarItem {
    display: flex;
    gap: 11px;
    align-items: center;
    width: 100%;
    padding: 8px 10px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: var(--ui-font-body);
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius);
    cursor: pointer;
    transition: background-color .15s ease, color .15s ease;

    &:hover { background: var(--el-fill-color-light); color: var(--el-text-color-primary); }
    &.active { background: var(--el-fill-color); color: var(--el-text-color-primary); font-weight: 550; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }

    .sidebarText {
      overflow: hidden;
      white-space: nowrap;
      transition: max-width .18s ease, opacity .18s ease;
    }
  }

  // 中间唯一滚动区：flex 子项必须 min-height:0，否则按内容高度撑开、滚动失效。
  .sidebarTree {
    flex: 1 1 auto;
    min-height: 0;
    margin-top: 16px;
    padding-bottom: 8px;
    // bug1：滚动交给 workspaceTree 内部的列表；侧栏本身和「工作区」标题固定。
    overflow: hidden;
  }

  // 底部账号信息永远钉底，不参与收缩。
  .sidebarFooter {
    flex-shrink: 0;
    margin-top: auto;
    padding-top: 16px;
  }
}
</style>
