import { createApp, h } from 'vue';
import '../ui/styles/main.css';
import ExtensionApp from '../ui/ExtensionApp.vue';

createApp({
  render: () => h(ExtensionApp, { surface: 'sidepanel' })
}).mount('#app');
