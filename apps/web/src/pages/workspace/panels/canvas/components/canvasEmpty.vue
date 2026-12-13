<template>
  <!-- task-59：产品要求改回「新建节点」提示，去掉「从一条成片开始」的三张成片卡。
       空态本身不接收指针事件（pointer-events:none），双击空白画布仍会落到画布 pane 上添加节点。 -->
  <div class="canvasEmpty">
    <div class="emptyHint" role="status">
      <span class="emptyIcon" aria-hidden="true"><icon-plus :size="20" /></span>
      <h2 class="emptyTitle">{{ translate('新建节点') }}</h2>
      <p class="emptyText">{{ translate('双击画布空白处添加节点；也可以从 Agent 栏菜单选择「添加节点」。') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";

// 父级 canvas/index.vue 仍会传入 directory：这里保留声明只是为了不让它落到根元素属性上，
// 空态本身不发起任何动作，添加节点的功能仍在画布双击/节点菜单里。
defineProps<{ directory?: string }>();
</script>

<style scoped lang="scss">
.canvasEmpty {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  // 关键：空态不吃指针事件，双击仍然打到下方画布 pane。
  pointer-events: none;
  user-select: none;
}

.emptyHint {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 360px;
  text-align: center;
}

.emptyIcon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-bottom: 2px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color);
  border-radius: 50%;
}

.emptyTitle {
  margin: 0;
  color: var(--el-text-color-primary);
  font-size: var(--fs-title-sm);
  font-weight: 600;
  line-height: 24px;
}

.emptyText {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: var(--fs-body-sm);
  line-height: 20px;
}
</style>
