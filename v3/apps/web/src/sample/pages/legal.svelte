<script lang="ts">
  import { Link } from '@mozra-the-great/kern';
  import LegalPage from '../../pages/LegalPage.svelte';
  import { fetchLegalPages, legalPageForHash, LEGAL_ROUTES } from '../../utils/legal';
  import type { LegalPages } from '../../utils/legal';

  let { demo }: { demo: boolean } = $props();

  const demoPages: LegalPages = {
    impressum: {
      title: 'Impressum',
      body: `Beispiel e. V.
Musterstraße 1
12345 Musterstadt

Kontakt: post@example.org, https://example.org/kontakt.

<b>Markup</b> bleibt Text, auch <img src=x>.`,
      updatedAt: Date.UTC(2026, 4, 3, 12),
    },
    datenschutz: null,
  };

  let hash = $state(location.hash);
  const key = $derived(legalPageForHash(hash));
</script>

<svelte:window onhashchange={() => { hash = location.hash; }} />

<!-- Demo data for the Impressum only, so #/datenschutz shows a page nobody has filled in. -->
{#await demo ? demoPages : fetchLegalPages() then pages}
  {#if key}
    <LegalPage page={pages?.[key] ?? null} onBack={() => { location.hash = ''; }} />
  {:else}
    <ul>
      {#each Object.entries(LEGAL_ROUTES) as [name, href] (name)}<li><Link {href}>{name}</Link></li>{/each}
    </ul>
  {/if}
{/await}
