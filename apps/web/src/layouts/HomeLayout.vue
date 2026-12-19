<template>
  <div class="workspace-shell">
    <GlobalHeader />
    <main class="home-content">
      <RouterView />
      <AppFooter />
    </main>
  </div>
</template>

<script setup lang="ts">
import GlobalHeader from "../components/layout/GlobalHeader.vue";
import AppFooter from "../components/AppFooter.vue";
</script>
