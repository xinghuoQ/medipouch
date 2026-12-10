import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.medipouch.app',
  appName: '家医袋',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
