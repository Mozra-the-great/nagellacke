<script lang="ts">
  import type { StatsBar } from '../utils/stats';

  interface Props {
    bars: StatsBar[];
    /** The value a full bar stands for. */
    total: number;
  }
  let { bars, total }: Props = $props();
</script>

<!-- Plain text for assistive technology; the bar repeats the number and is hidden. -->
<ul>
  {#each bars as bar (bar.label)}
    <li>
      <span class="label">{#if bar.icon}<span class="icon" aria-hidden="true">{bar.icon}</span>{/if}{bar.label}</span>
      <span class="track" aria-hidden="true"><span class="fill" style:width="{(bar.value / total) * 100}%"></span></span>
      <span class="value">{bar.value}</span>
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    gap: var(--k-space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: minmax(7.5rem, 11rem) 1fr 2rem;
    align-items: center;
    gap: var(--k-space-3);
    font-size: var(--k-text-sm);
  }
  .label {
    overflow-wrap: anywhere;
  }
  .icon {
    display: inline-block;
    width: 1.75em;
    color: var(--k-fg-muted);
    /* One of the finish symbols is an emoji by default. */
    font-variant-emoji: text;
  }
  .track {
    height: 10px;
    overflow: hidden;
    border-radius: var(--k-radius-badge);
    background: var(--k-bg-sunken);
  }
  .fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--k-accent-mark);
  }
  .value {
    text-align: end;
    font-weight: var(--k-weight-label);
    font-variant-numeric: tabular-nums;
  }
  /* Too narrow for three columns: the bar gets a line of its own. */
  @media (max-width: 480px) {
    li {
      grid-template-columns: 1fr auto;
      gap: var(--k-space-1) var(--k-space-3);
    }
    .track {
      grid-area: 2 / 1 / auto / -1;
    }
  }
  @media (forced-colors: active) {
    .track {
      border: 1px solid CanvasText;
    }
    .fill {
      background: Highlight;
      forced-color-adjust: none;
    }
  }
</style>
