<template>
  <span class="lumoLogo" :style="{ maskImage: `url(${logoUrl})`, WebkitMaskImage: `url(${logoUrl})` }"
    :role="alt ? 'img' : undefined" :aria-label="alt || undefined" :aria-hidden="alt ? undefined : 'true'" />
</template>

<script setup lang="ts">
import logoUrl from "@lumo/assets/logo.svg";

// tfoadm47：全站 logo 唯一渲染入口。用 mask 取字标的形状，颜色只取 --color-logo-ink，
// 不再出现「原色彩标 / 深色反色 / currentColor」三种颜色。尺寸由父级 width/height 决定。
defineProps<{ alt?: string }>();
</script>

<style scoped lang="scss">
.lumoLogo {
  display: block;
  background: var(--color-logo-ink);
  mask-position: center;
  mask-repeat: no-repeat;
  mask-size: contain;
}
</style>
