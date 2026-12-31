<script lang="ts">
  import { Card, Link, Prose } from '@mozra-the-great/kern';
  import Page from '../components/Page.svelte';
  import type { LegalPage } from '../utils/legal';

  let { page, onBack }: { page: LegalPage | null; onBack: () => void } = $props();

  const updated = $derived(page && new Date(page.updatedAt)
    .toLocaleDateString('de-DE', { day: '2-digit', month: 'long', year: 'numeric' }));
</script>

<!-- #/impressum and #/datenschutz: shareable, and reachable without an account. -->
<Page title={page?.title ?? 'Seite nicht vorhanden'} width="content">
  {#snippet before()}
    <p><Link href="#" onclick={(e) => { e.preventDefault(); onBack(); }}>← Zurück zur App</Link></p>
  {/snippet}

  <Card as="div">
    {#if page}
      <!-- Plain text by design: Prose makes paragraphs and links of it and never reads it as HTML. -->
      <Prose text={page.body} />
      <p class="updated">
        Stand: {updated}
      </p>
    {:else}
      <p>Diese Seite ist auf diesem Server nicht hinterlegt.</p>
    {/if}
  </Card>
</Page>

<style>
  p {
    margin: 0;
  }
  .updated {
    margin-top: var(--k-space-5);
    color: var(--k-fg-muted);
    font-size: var(--k-text-sm);
  }
</style>
