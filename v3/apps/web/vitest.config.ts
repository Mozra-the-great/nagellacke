import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

const BEHAVIOUR = 'src/behaviour/**/*.test.ts';

export default mergeConfig(viteConfig, defineConfig({
  test: {
    projects: [
      { extends: true, test: { name: 'web' } },
      {
        // The behaviour tests once more, with every page that already exists in Svelte in
        // place of its React version (#468). Goes away together with React.
        extends: true,
        resolve: { conditions: ['browser'] },
        test: {
          name: 'ported pages',
          include: [BEHAVIOUR],
          exclude: configDefaults.exclude,
          setupFiles: ['src/behaviour/portedPages.ts'],
        },
      },
    ],
  },
}));
