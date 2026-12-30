<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    /** `page` for a whole section of the app, `content` for text and short forms. */
    width?: 'page' | 'content';
    /** Above the title, e.g. the way back. */
    before?: Snippet;
    children: Snippet;
  }
  let { title, width = 'page', before, children }: Props = $props();
</script>

<!-- The frame every section shares: width, spacing and the heading below the app's <h1>. -->
<div class="page {width}">
  {@render before?.()}
  <h2>{title}</h2>
  {@render children()}
</div>

<style>
  .page {
    display: grid;
    gap: var(--k-space-5);
    max-width: var(--k-width-page);
    margin-inline: auto;
    padding: var(--k-space-6) var(--k-space-4) var(--k-space-8);
  }
  .content {
    max-width: var(--k-width-content);
  }
  /* A grid item is as wide as its longest word unless told otherwise. */
  .page > :global(*) {
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: var(--k-text-xl);
    font-weight: var(--k-weight-display);
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
</style>
