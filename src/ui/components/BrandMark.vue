<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg';
  }>(),
  { size: 'md' }
);
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border-card)] bg-[var(--surface-card)] shadow-inner"
    :class="
      size === 'sm'
        ? 'h-8 w-8'
        : size === 'lg'
          ? 'h-11 w-11'
          : 'h-9 w-9'
    "
  >
    <img
      src="/logo.svg"
      alt="KRISTA"
      :class="size === 'sm' ? 'h-5 w-5' : size === 'lg' ? 'h-7 w-7' : 'h-6 w-6'"
    />
  </span>
</template>
