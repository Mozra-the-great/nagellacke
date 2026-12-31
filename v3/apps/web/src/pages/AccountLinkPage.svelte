<script lang="ts">
  import { Link } from '@mozra-the-great/kern';
  import ConfirmOnOpen from '../components/ConfirmOnOpen.svelte';
  import ResetPasswordForm from '../components/ResetPasswordForm.svelte';
  import UnsubscribeForm from '../components/UnsubscribeForm.svelte';
  import { verifyEmail } from '../utils/account';
  import type { AccountRoute } from '../utils/account';
  import { confirmReportRecipient } from '../utils/reportRecipient';
  import { serverBase } from '../utils/serverBase';

  let { route, onDone }: { route: AccountRoute; onDone: () => void } = $props();
</script>

{#snippet back()}
  <p><Link href="#" onclick={(e) => { e.preventDefault(); onDone(); }}>← Zur App</Link></p>
{/snippet}

<!--
  Where the links in mails land: #/passwort-neu asks for a new password, #/email-bestaetigen (#324)
  and #/bericht-bestaetigen (#449) confirm on opening, #/bericht-abbestellen (#457) asks first.
  Keyed: a second link opened in the same tab starts over with its own token.
-->
{#key `${route.kind} ${route.token}`}
  {#if route.kind === 'reset'}
    <ResetPasswordForm token={route.token} {onDone} before={back} />
  {:else if route.kind === 'unsubscribe'}
    <UnsubscribeForm token={route.token} before={back} />
  {:else if route.kind === 'recipient'}
    <ConfirmOnOpen
      title="Berichte an diese Adresse"
      done="Bestätigt. Diese Adresse bekommt jetzt die Berichte, die das Konto eingerichtet hat. Wer sie nicht mehr erhalten möchte, nutzt den Abmeldelink am Ende jeder Berichtsmail."
      confirm={() => confirmReportRecipient(route.token, serverBase())}
      before={back}
    />
  {:else}
    <ConfirmOnOpen
      title="E-Mail-Adresse bestätigen"
      done="Adresse bestätigt. Über sie lässt sich jetzt ein vergessenes Passwort zurücksetzen."
      confirm={() => verifyEmail(route.token)}
      before={back}
    />
  {/if}
{/key}

<style>
  p {
    margin: 0;
  }
</style>
