<script lang="ts">
  import type { AppData } from '@nagellacke/core';
  import StatsPage from '../../pages/StatsPage.svelte';
  import { demoData } from '../demoData';

  let { demo }: { demo: boolean } = $props();

  const KEY = 'nagellacke_v3_data';
  const empty: AppData = { polishes: [], customCats: [], manicures: [], stickers: [] };

  /** Only reads: the running app next to this page stays the owner of the data. */
  function load(): AppData {
    if (demo) return demoData;
    try {
      return { ...empty, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AppData>) };
    } catch {
      return empty;
    }
  }

  let data = $state.raw(load());
</script>

<!-- Fires when the app in another tab saves, so both can be compared side by side. -->
<svelte:window onstorage={(e) => { if (e.key === KEY) data = load(); }} />

<StatsPage {data} />
