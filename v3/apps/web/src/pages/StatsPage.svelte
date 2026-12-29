<script lang="ts">
  import { Card, EmptyState, Rating, Stat, VisuallyHidden } from '@mozra-the-great/kern';
  import type { AppData, Polish } from '@nagellacke/core';
  import BarList from '../components/BarList.svelte';
  import Swatch from '../components/Swatch.svelte';
  import { collectStats } from '../utils/stats';

  let { data }: { data: AppData } = $props();

  const fullName = (p: Polish) => [p.name, p.brand].filter(Boolean).join(' – ');
  const stats = $derived(collectStats(data));
  const charts = $derived([
    { title: 'Nach Finish', bars: stats.byFinish, total: stats.owned },
    { title: 'Nach Status', bars: stats.byStatus, total: stats.total },
    { title: 'Top-Marken', bars: stats.byBrand, total: stats.owned },
  ].filter((chart) => chart.bars.length > 0));
</script>

<div class="page">
  <h2>Statistik</h2>

  <div class="figures">
    <Stat class="figure" label="Lacke" value={stats.owned} />
    <Stat class="figure" label="Sticker" value={stats.stickers} />
    <Stat class="figure" label="Maniküren" value={stats.manicures} />
  </div>

  {#if stats.total === 0}
    <Card as="div">
      <EmptyState
        level={3}
        title="Noch keine Lacke"
        description="Sobald Lacke in der Sammlung sind, siehst du hier Farben, Finishes und Marken."
      />
    </Card>
  {:else}
    {#if stats.palette.length > 0}
      <Card as="section" level={3} title="Farbpalette">
        <ul class="palette">
          {#each stats.palette as polish (polish.id)}
            <li>
              <Swatch size="sm" color={polish.color} title={fullName(polish)} />
              <VisuallyHidden>{fullName(polish)}</VisuallyHidden>
            </li>
          {/each}
        </ul>
      </Card>
    {/if}

    <div class="columns">
      {#each charts as chart (chart.title)}
        <Card as="section" level={3} title={chart.title}>
          <BarList bars={chart.bars} total={chart.total} />
        </Card>
      {/each}

      {#if stats.topRated.length > 0}
        <Card as="section" level={3} title="Bestbewertet">
          <ol class="top">
            {#each stats.topRated as polish (polish.id)}
              <li>
                <Swatch color={polish.color} />
                <div class="name">
                  <strong>{polish.name}</strong>
                  {#if polish.brand}<span>{polish.brand}</span>{/if}
                </div>
                <Rating readonly value={polish.rating} />
              </li>
            {/each}
          </ol>
        </Card>
      {/if}
    </div>
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: var(--k-space-5);
    max-width: var(--k-width-page);
    margin-inline: auto;
    padding: var(--k-space-6) var(--k-space-4) var(--k-space-8);
  }
  h2 {
    margin: 0;
    font-size: var(--k-text-xl);
    font-weight: var(--k-weight-display);
    line-height: 1.2;
  }
  .figures {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--k-space-3);
  }
  .palette,
  .top {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .palette {
    display: flex;
    flex-wrap: wrap;
    gap: var(--k-space-2);
  }
  .columns {
    /* Columns instead of a grid: the cards differ a lot in height, a grid would leave holes. */
    columns: 2 26rem;
    column-gap: var(--k-space-5);
    margin-bottom: calc(var(--k-space-5) * -1);
  }
  .columns > :global(*) {
    break-inside: avoid;
    margin-bottom: var(--k-space-5);
  }
  .top {
    display: grid;
    gap: var(--k-space-4);
  }
  .top li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    column-gap: var(--k-space-3);
  }
  .name {
    display: grid;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .name span {
    color: var(--k-fg-muted);
    font-size: var(--k-text-sm);
  }
  @media (max-width: 480px) {
    .page :global(.figure) {
      padding: var(--k-space-4) var(--k-space-3);
    }
    .top li > :global(:last-child) {
      grid-column: 2;
      margin-inline-start: calc(var(--k-space-1) * -1);
    }
  }
</style>
