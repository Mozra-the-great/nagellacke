<script lang="ts">
  import { onMount } from 'svelte';
  import type { Snippet } from 'svelte';
  import { Alert, Card, Spinner } from '@mozra-the-great/kern';
  import { errorText } from '../utils/errorText';
  import Page from './Page.svelte';

  interface Props {
    title: string;
    /** Shown once `confirm` went through. */
    done: string;
    confirm: () => Promise<unknown>;
    before: Snippet;
  }
  let { title, done, confirm, before }: Props = $props();

  let status = $state<'loading' | 'done' | 'error'>('loading');
  let error = $state('');

  // Opening the link is the confirmation. The token is single-use: the request goes out once
  // per mount, a second one would report the link as spent right after it worked.
  onMount(async () => {
    try {
      await confirm();
      status = 'done';
    } catch (e) {
      error = errorText(e);
      status = 'error';
    }
  });
</script>

<Page {title} width="content" {before}>
  <Card as="div">
    <div>
      {#if status === 'error'}<Alert tone="danger">{error}</Alert>{/if}
      <!-- There from the start, so that screen readers announce what appears in it. -->
      <div role="status">
        {#if status === 'loading'}
          <p><Spinner size={20} label="" /> Prüfe den Link…</p>
        {:else if status === 'done'}
          <Alert tone="ok">{done}</Alert>
        {/if}
      </div>
    </div>
  </Card>
</Page>

<style>
  p {
    display: flex;
    align-items: center;
    gap: var(--k-space-3);
    margin: 0;
  }
</style>
