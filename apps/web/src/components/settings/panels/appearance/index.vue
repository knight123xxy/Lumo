<template>
  <div class="appearancePanel">
    <ui />
  </div>
</template>

<script setup lang="ts">
// 341 §三：外观从通用设置拆为独立面板，控件仍复用同一份实现，避免两套外观逻辑。
import ui from "../general/ui.vue";
</script>

<style scoped lang="scss">
.appearancePanel {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
</style>
