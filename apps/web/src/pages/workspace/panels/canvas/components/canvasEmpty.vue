<template>
  <!-- ACT：产品要求空态只留一行提示——删掉圆框「+」图标与「新建节点」标题（图标看起来像可点按钮但点了没反应）。
       空态本身不接收指针事件（pointer-events:none），双击空白画布仍会落到画布 pane 上添加节点。 -->
  <div class="canvasEmpty">
    <div class="emptyHint" role="status">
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

.emptyText {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: var(--fs-body-sm);
  line-height: 20px;
}
</style>
