<script lang="ts">
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { Alert, Button, Card } from '@mozra-the-great/kern';
  import { errorText } from '../utils/errorText';
  import { unsubscribeFromReports } from '../utils/reportRecipient';
  import { serverBase } from '../utils/serverBase';
  import Page from './Page.svelte';

  let { token, before }: { token: string; before: Snippet } = $props();

  let status = $state<'idle' | 'loading' | 'done'>('idle');
  let error = $state('');
  let email = $state('');
  let actions = $state<HTMLElement>();

  // Needs a press instead of acting on load (#457): a mail scanner that renders the link would
  // otherwise cancel the reports. Mail clients with RFC 8058 skip this page.
  async function unsubscribe(): Promise<void> {
    if (status === 'loading') return;
    status = 'loading';
    error = '';
    try {
      email = await unsubscribeFromReports(token, serverBase());
      status = 'done';
    } catch (e) {
      error = errorText(e);
      status = 'idle';
      // The button was disabled while waiting, which drops the keyboard focus.
      await tick();
      actions?.querySelector('button')?.focus();
    }
  }
</script>

<Page title="Berichte abbestellen" width="content" {before}>
  <Card as="div">
    <div class="result">
      <!-- There from the start, so that screen readers announce what appears in it. -->
      <div role="status">
        {#if status === 'done'}
          <!-- The answer names the address, so the reader sees which one was stopped. -->
          <Alert tone="ok">
            Abbestellt{email ? `: ${email} bekommt` : ': Diese Adresse bekommt'} keine Berichte mehr von diesem Konto.
          </Alert>
        {/if}
      </div>
      {#if status !== 'done'}
        <div class="stack">
          <p>
            Mit dem Knopf unten bekommt die Adresse, an die diese Berichtsmail ging, keine Berichte mehr von diesem Konto.
            Der Kontoinhaber sieht das in seinen Einstellungen; ohne neue Bestätigung von dir wird nichts mehr gesendet.
          </p>
          {#if !token}
            <Alert tone="danger">Der Link ist unvollständig. Bitte öffne ihn direkt aus der Mail.</Alert>
          {:else if error}
            <Alert tone="danger">{error}</Alert>
          {/if}
          <div bind:this={actions}>
            <Button disabled={!token} loading={status === 'loading'} onclick={unsubscribe}>
              {status === 'loading' ? 'Bestelle ab…' : 'Berichte abbestellen'}
            </Button>
          </div>
        </div>
      {/if}
    </div>
  </Card>
</Page>

<style>
  p {
    margin: 0;
  }
  .result {
    overflow-wrap: anywhere;
  }
  .stack {
    display: grid;
    gap: var(--k-space-5);
  }
</style>
