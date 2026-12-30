<script lang="ts">
  import type { Component } from 'svelte';

  type Props = Record<string, unknown>;
  let { page: Page, initial }: { page: Component<Props>; initial: Props } = $props();
  // svelte-ignore state_referenced_locally
  let current = $state.raw(initial);

  /** Hands on what the React app renders the page with next. */
  export function update(next: Props): void {
    current = next;
  }
</script>

<Page {...current} />
