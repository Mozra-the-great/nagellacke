<script lang="ts">
  import type { Component } from 'svelte';
  import { Link } from '@mozra-the-great/kern';
  import { fetchInstanceConfig } from '../utils/instance';
  import { applyInstanceAccent } from '../theme/instanceAccent';

  const pages = import.meta.glob<Component<{ demo: boolean }>>('./pages/*.svelte', { eager: true, import: 'default' });
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo');
  const page = pages[`./pages/${params.get('page')}.svelte`];
  const names = Object.keys(pages).map((file) => file.slice('./pages/'.length, -'.svelte'.length));

  // The accent as the app gets it from its server; ?accent=0a7d5c tries one out.
  const accent = params.get('accent');
  if (accent) applyInstanceAccent(`#${accent}`);
  else if (!demo) void fetchInstanceConfig().then((config) => applyInstanceAccent(config?.branding.accentColor ?? null));
</script>

<main>
  {#if page}
    {@const Page = page}
    <Page {demo} />
  {:else}
    <ul>
      {#each names as name (name)}
        <li><Link href="?page={name}">{name}</Link> (<Link href="?page={name}&demo">{name}, demo</Link>)</li>
      {/each}
    </ul>
  {/if}
</main>
